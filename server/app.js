/**
 * app.js — Express REST API Server for UniAlign AI Examination Seating Management System
 * Serves the frontend as static files and exposes full REST API endpoints.
 */

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Load .env configuration if present
const envFiles = [
    path.join(__dirname, '..', '.env'),
    path.join(__dirname, '.env')
];
for (const envFile of envFiles) {
    if (fs.existsSync(envFile)) {
        try {
            const lines = fs.readFileSync(envFile, 'utf8').split('\n');
            for (const line of lines) {
                const trimmed = line.trim();
                if (trimmed && !trimmed.startsWith('#')) {
                    const eqIdx = trimmed.indexOf('=');
                    if (eqIdx !== -1) {
                        const key = trimmed.slice(0, eqIdx).trim();
                        const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
                        if (!process.env[key]) {
                            process.env[key] = val;
                        }
                    }
                }
            }
        } catch (e) {
            console.warn('⚠️ Could not parse .env file:', e.message);
        }
    }
}

const db = require('./database');
const { runAllocationOptimization } = require('./allocatorEngine');
const aiService = require('./aiService');

const app = express();

// ========================
// CORS & Preflight Handling
// ========================
app.use(cors({
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'Origin', 'X-Requested-With']
}));
app.options('*', cors());

// Explicit CORS headers fallback
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, Origin, X-Requested-With');
    res.header('Access-Control-Allow-Credentials', 'true');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const dbReady = db.initDB();

app.use('/api', async (req, res, next) => {
    try {
        await dbReady;
        next();
    } catch (err) {
        console.error('Database initialization failed:', err);
        res.status(500).json({ error: 'Database initialization failed' });
    }
});

// Serve frontend static files from parent directory
app.use(express.static(path.join(__dirname, '..')));

// ========================
// Session & RBAC Middleware
// ========================
const SESSION_SECRET = process.env.SESSION_SECRET || 'unialign_rbac_secret_key_2026';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const revokedTokens = new Set();

const FULL_ACCESS_ROLES = ['superadmin', 'pvc', 'dean'];
const EXAM_MGMT_ROLES = ['superadmin', 'pvc', 'dean', 'coe', 'exam_admin'];
const ALL_ROLES = ['superadmin', 'pvc', 'dean', 'coe', 'exam_admin', 'invigilator'];

function createSessionToken(user) {
    const payload = {
        id: user.id,
        username: user.username,
        role: user.role,
        name: user.name,
        iat: Date.now(),
        exp: Date.now() + SESSION_TTL_MS
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
    return `${payloadB64}.${sig}`;
}

function verifySessionToken(token) {
    if (!token || revokedTokens.has(token)) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
    if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
        return null;
    }
    try {
        const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        if (!payload.exp || Date.now() > payload.exp) return null;
        return payload;
    } catch (_) {
        return null;
    }
}

function extractToken(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
        return authHeader.slice(7).trim();
    }
    if (req.headers['x-auth-token']) {
        return String(req.headers['x-auth-token']).trim();
    }
    return null;
}

function requireAuth(req, res, next) {
    const token = extractToken(req);
    const decoded = verifySessionToken(token);
    if (!decoded) {
        return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    const dbUser = db.getUserById(decoded.id);
    if (!dbUser) {
        return res.status(401).json({ error: 'User session is no longer valid.' });
    }
    req.user = dbUser;
    req.token = token;
    next();
}

function requireRoles(...allowedRoles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: 'Authentication required.' });
        }
        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                error: `Access denied. Role "${req.user.role}" does not have permission for this action.`
            });
        }
        next();
    };
}

// ========================
// Authentication & Roles
// ========================
app.post('/api/auth/login', (req, res) => {
    try {
        const identifier = (req.body.username || req.body.email || '').trim();
        const { password } = req.body;
        if (!identifier || !password) {
            return res.status(400).json({ error: 'Username/Email and password are required' });
        }
        const result = db.verifyUserPassword(identifier, password);
        if (!result) {
            return res.status(401).json({ error: 'Invalid username or password. Please check your credentials.' });
        }
        if (result.pendingApproval) {
            return res.status(403).json({
                pendingApproval: true,
                error: 'Your account is awaiting Super Admin approval. An access request popup has been sent to Super Admin.'
            });
        }
        if (result.denied) {
            return res.status(403).json({
                denied: true,
                error: 'Access denied. Your account was denied by Super Admin.'
            });
        }
        const user = result;
        const token = createSessionToken(user);
        db.logAudit('USER_LOGIN', user.id, user.email, `User ${user.username} (${user.role}) logged in successfully`);
        res.json({
            success: true,
            user,
            token
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
    revokedTokens.add(req.token);
    db.logAudit('USER_LOGOUT', req.user.id, req.user.email, `User ${req.user.username} logged out`);
    res.json({ success: true, message: 'Logged out successfully' });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ success: true, user: req.user });
});

app.post('/api/auth/signup', (req, res) => {
    try {
        const { name, email, password, confirmPassword } = req.body;
        if (!name || !email || !password) {
            return res.status(400).json({ error: 'Full name, email, and password are required' });
        }
        if (password !== confirmPassword) {
            return res.status(400).json({ error: 'Passwords do not match' });
        }
        // Public signup always assigns restricted invigilator role
        const user = db.signupUser({ name, email, password, confirmPassword, role: 'invigilator' });
        res.json({ success: true, user });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.get('/api/auth/users', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const users = db.getUsers();
        res.json(users);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/auth/users', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const user = db.addUser(req.body);
        db.logAudit('CREATE_USER', req.user.id, req.user.email, `Created user ${user.username} (${user.role})`);
        res.json({ success: true, user });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/auth/access-requests', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const requests = db.getPendingAccessRequests();
        res.json(requests);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/auth/access-requests/:userId/decision', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const { decision, role } = req.body;
        const updated = db.resolveAccessRequest(req.params.userId, decision, role, req.user);
        res.json({ success: true, user: updated });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ========================
// System Health & Stats
// ========================
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', message: 'UniAlign Backend is running', timestamp: new Date().toISOString() });
});

app.get('/api/stats', requireAuth, (req, res) => {
    try {
        const examId = req.query.examId || null;
        const stats = db.getComprehensiveStats(examId);
        res.json(stats);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// Buildings API
// ========================
app.get('/api/buildings', requireAuth, (req, res) => {
    try {
        const buildings = db.getBuildings(req.query);
        res.json(buildings);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/buildings/:id', requireAuth, (req, res) => {
    try {
        const b = db.getBuildingById(req.params.id);
        if (!b) return res.status(404).json({ error: 'Building not found' });
        res.json(b);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/buildings', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const building = req.body;
        if (!building.code || !building.name) {
            return res.status(400).json({ error: 'Building code and name are required' });
        }
        const created = db.addBuilding(building);
        db.logAudit('CREATE_BUILDING', req.user.id, req.user.email, `Created building ${created.name} (${created.code})`);
        res.json({ success: true, building: created });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/buildings/:id', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const updated = db.updateBuilding(req.params.id, req.body);
        db.logAudit('UPDATE_BUILDING', req.user.id, req.user.email, `Updated building ${updated.name}`);
        res.json({ success: true, building: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/buildings/:id', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const force = FULL_ACCESS_ROLES.includes(req.user.role) || req.query.force === 'true';
        db.deleteBuilding(req.params.id, force);
        db.logAudit('DELETE_BUILDING', req.user.id, req.user.email, `Deleted building ${req.params.id}`);
        res.json({ success: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/infrastructure/reset-morning', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        db.setupMorningInfrastructure(true);
        res.json({ success: true, message: 'Morning infrastructure successfully configured: 4 buildings, 69 rooms, 3,612 seating capacity' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// Rooms & Seats API
// ========================
app.get('/api/rooms', requireAuth, (req, res) => {
    try {
        const rooms = db.getRooms(req.query);
        res.json(rooms);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/rooms/:id', requireAuth, (req, res) => {
    try {
        const room = db.getRoomById(req.params.id);
        if (!room) return res.status(404).json({ error: 'Room not found' });
        res.json(room);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/rooms', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const room = req.body;
        if (!room.name || !room.rows || !room.cols) {
            return res.status(400).json({ error: 'Room name, rows, and cols are required' });
        }
        const created = db.addRoom(room);
        db.logAudit('CREATE_ROOM', req.user.id, req.user.email, `Created room ${created.name} (Capacity: ${created.total_capacity})`);
        res.json({ success: true, room: created });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/rooms/:id', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const updated = db.updateRoom(req.params.id, req.body);
        db.logAudit('UPDATE_ROOM', req.user.id, req.user.email, `Updated room ${updated.name}`);
        res.json({ success: true, room: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/rooms/:id', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const force = FULL_ACCESS_ROLES.includes(req.user.role) || req.query.force === 'true';
        db.deleteRoom(req.params.id, force);
        db.logAudit('DELETE_ROOM', req.user.id, req.user.email, `Deleted room ${req.params.id}`);
        res.json({ success: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.patch('/api/seats/:id', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const seat = db.updateSeatProperties(req.params.id, req.body);
        res.json({ success: true, seat });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// Students API
// ========================
app.get('/api/students', requireAuth, (req, res) => {
    try {
        const students = db.getStudents(req.query);
        res.json(students);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/students/:id', requireAuth, (req, res) => {
    try {
        const s = db.getStudentById(req.params.id);
        if (!s) return res.status(404).json({ error: 'Student not found' });
        res.json(s);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/students', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const student = req.body;
        if (!student.id || !student.name) {
            return res.status(400).json({ error: 'Student id and name are required' });
        }
        const created = db.addStudent(student);
        res.json({ success: true, student: created });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/students/:id', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const updated = db.updateStudent(req.params.id, req.body);
        res.json({ success: true, student: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/students/bulk', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const { students, clearExisting } = req.body;
        if (!Array.isArray(students)) {
            return res.status(400).json({ error: 'students must be an array' });
        }
        if (clearExisting) db.clearStudents();
        db.bulkInsertStudents(students);
        db.logAudit('BULK_IMPORT_STUDENTS', req.user.id, req.user.email, `Bulk imported ${students.length} students`);
        res.json({ success: true, count: students.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/students/:id', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        db.deleteStudent(req.params.id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// Courses API
// ========================
app.get('/api/courses', requireAuth, (req, res) => {
    try {
        const courses = db.getCourses();
        res.json(courses);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/courses', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const course = req.body;
        if (!course.id || !course.name) {
            return res.status(400).json({ error: 'Course id and name are required' });
        }
        db.addCourse(course);
        res.json({ success: true, course });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/courses/bulk', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const { courses } = req.body;
        if (!Array.isArray(courses)) {
            return res.status(400).json({ error: 'courses must be an array' });
        }
        for (const c of courses) {
            db.addCourse(c);
        }
        res.json({ success: true, count: courses.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/courses/:id', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        db.deleteCourse(req.params.id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// Examinations API
// ========================
app.get('/api/examinations', requireAuth, (req, res) => {
    try {
        const exams = db.getExaminations(req.query);
        res.json(exams);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/examinations/:id', requireAuth, (req, res) => {
    try {
        const exam = db.getExaminationById(req.params.id);
        if (!exam) return res.status(404).json({ error: 'Examination not found' });
        res.json(exam);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/examinations', requireAuth, requireRoles(...EXAM_MGMT_ROLES), (req, res) => {
    try {
        const exam = req.body;
        if (!exam.name || !exam.examDate) {
            return res.status(400).json({ error: 'Exam name and date are required' });
        }
        const created = db.addExamination(exam);
        res.json({ success: true, examination: created });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/examinations/:id', requireAuth, requireRoles(...EXAM_MGMT_ROLES), (req, res) => {
    try {
        const updated = db.updateExamination(req.params.id, req.body);
        res.json({ success: true, examination: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/examinations/:id', requireAuth, requireRoles(...EXAM_MGMT_ROLES), (req, res) => {
    try {
        const force = FULL_ACCESS_ROLES.includes(req.user.role) || req.query.force === 'true';
        if (!force) {
            const risk = db.checkExaminationDeletionRisk(req.params.id);
            if (risk.hasAllocations || risk.hasAttendance || risk.isPublished) {
                return res.status(409).json({ error: 'Examination has associated data', risk });
            }
        }
        db.deleteExamination(req.params.id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// Attendance API
// ========================
app.get('/api/attendance/:examId', requireAuth, (req, res) => {
    try {
        const records = db.getAttendance(req.params.examId, req.query);
        res.json(records);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/attendance/:examId/summary', requireAuth, (req, res) => {
    try {
        const summary = db.getAttendanceSummary(req.params.examId, req.query.roomId || null);
        res.json(summary);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/attendance/:examId/init', requireAuth, requireRoles(...EXAM_MGMT_ROLES), (req, res) => {
    try {
        const result = db.initAttendanceForExam(req.params.examId);
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/attendance/:examId/mark', requireAuth, (req, res) => {
    try {
        const { studentId, roomId, seatCode, status, remarks, markedBy, markedByEmail } = req.body;
        if (!studentId || !status) return res.status(400).json({ error: 'studentId and status are required' });
        const record = db.markAttendance(req.params.examId, studentId, roomId, seatCode, status, remarks, markedBy || req.user.name, markedByEmail || req.user.email);
        db.logAudit('MARK_ATTENDANCE', req.user.id, req.user.email, `Marked ${studentId} as ${status} for exam ${req.params.examId}`);
        res.json({ success: true, record });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/attendance/:examId/bulk', requireAuth, requireRoles(...EXAM_MGMT_ROLES), (req, res) => {
    try {
        const { records, markedBy, markedByEmail } = req.body;
        if (!Array.isArray(records)) return res.status(400).json({ error: 'records must be an array' });
        const result = db.bulkMarkAttendance(req.params.examId, records, markedBy || req.user.name, markedByEmail || req.user.email);
        res.json(result);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/examinations/:id/conflicts', requireAuth, requireRoles(...EXAM_MGMT_ROLES), (req, res) => {
    try {
        const { examDate, session, roomIds } = req.body;
        const conflicts = db.checkRoomConflicts(req.params.id, examDate, session, roomIds || []);
        res.json({ hasConflicts: conflicts.length > 0, conflicts });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/examinations/:id/publish', requireAuth, requireRoles(...EXAM_MGMT_ROLES), (req, res) => {
    try {
        const exam = db.publishExamination(req.params.id);
        res.json({ success: true, examination: exam });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// QR Slip Verification API (Invigilator Scanner)
// ========================
app.get('/api/verify-slip', (req, res) => {
    try {
        const code = req.query.code || '';
        const result = db.verifySeatingSlip(code);
        res.json(result);
    } catch (err) {
        res.status(500).json({ verified: false, error: err.message });
    }
});

app.get('/scanner', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'scanner.html'));
});

// ========================
// Allocations API
// ========================
app.post('/api/allocations/run', requireAuth, requireRoles(...EXAM_MGMT_ROLES), async (req, res) => {
    try {
        const { examId, roomIds, studentIds, sortingPreference, lockedAssignments } = req.body;

        // Fetch selected rooms (or all active if none provided)
        let rooms = [];
        if (Array.isArray(roomIds) && roomIds.length > 0) {
            rooms = roomIds.map(rid => db.getRoomById(rid)).filter(Boolean);
        } else {
            rooms = db.getRooms({ isActive: true });
        }

        if (rooms.length === 0) {
            return res.status(400).json({ error: 'No rooms selected for allocation.' });
        }

        // Fetch selected students (or all eligible if none provided)
        let students = [];
        if (Array.isArray(studentIds) && studentIds.length > 0) {
            students = studentIds.map(sid => db.getStudentById(sid)).filter(Boolean);
        } else {
            students = db.getStudents({ isEligible: true });
        }

        if (students.length === 0) {
            return res.status(400).json({ error: 'No students selected for allocation.' });
        }

        // Run graph-based greedy allocation engine
        const allocationResult = runAllocationOptimization(students, rooms, {
            sortingPreference: sortingPreference || 'name_asc',
            lockedAssignments: lockedAssignments || []
        });

        // If examId is provided and validation is valid, persist allocation to DB
        let allocationId = null;
        if (examId && allocationResult.validation.isValid) {
            const allAssignments = [];
            for (const alloc of allocationResult.allocations) {
                for (const a of alloc.assignments) {
                    allAssignments.push(a);
                }
            }
            allocationId = db.saveExaminationAllocation(
                examId,
                allocationResult.totalPlaced,
                allocationResult.totalStudents,
                allocationResult.executionTimeMs,
                sortingPreference || 'name_asc',
                allAssignments
            );
        }

        res.json({
            success: true,
            allocationId,
            result: allocationResult
        });
    } catch (err) {
        console.error('Allocation run error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/allocations/latest', requireAuth, (req, res) => {
    try {
        const alloc = db.getLatestAllocation();
        res.json(alloc || { message: 'No allocations found' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/allocations/:examId', requireAuth, (req, res) => {
    try {
        const alloc = db.getExaminationAllocation(req.params.examId);
        if (!alloc) return res.status(404).json({ error: 'No allocation found for this examination.' });
        res.json(alloc);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/allocations/reassign', requireAuth, requireRoles(...EXAM_MGMT_ROLES), (req, res) => {
    try {
        const { assignmentId, targetRoomId, targetRow, targetCol, targetSeatIdx, targetSeatId } = req.body;
        if (!assignmentId || !targetRoomId || !targetRow || !targetCol) {
            return res.status(400).json({ error: 'Missing required assignment or target seat coordinates' });
        }

        const updated = db.updateAssignmentSeat(assignmentId, targetRoomId, targetRow, targetCol, targetSeatIdx || 1, targetSeatId || '');
        db.logAudit('REASSIGN_SEAT', req.user.id, req.user.email, `Reassigned assignment ${assignmentId} to Room ${targetRoomId} Seat ${targetSeatId}`);
        res.json({ success: true, assignment: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/allocations/lock', requireAuth, requireRoles(...EXAM_MGMT_ROLES), (req, res) => {
    try {
        const { assignmentId, isLocked } = req.body;
        const updated = db.lockAssignment(assignmentId, !!isLocked);
        res.json({ success: true, assignment: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// AI Assistant API
// ========================
app.post('/api/ai/explain', requireAuth, requireRoles(...EXAM_MGMT_ROLES), async (req, res) => {
    try {
        const explanation = await aiService.explainAllocation(req.body);
        res.json(explanation);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/ai/suggest', requireAuth, requireRoles(...EXAM_MGMT_ROLES), async (req, res) => {
    try {
        const { neededSeats } = req.body;
        const rooms = db.getRooms({ isActive: true });
        const suggestion = await aiService.suggestRoomSelection(neededSeats || 100, rooms);
        res.json(suggestion);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// Audit Logs API
// ========================
app.get('/api/audit-logs', requireAuth, requireRoles(...FULL_ACCESS_ROLES), (req, res) => {
    try {
        const logs = db.getAuditLogs(req.query.limit || 100);
        res.json(logs);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========================
// Catch-all: serve index.html for any non-API route
// ========================
if (!process.env.VERCEL) {
    app.get('*', (req, res) => {
        if (!req.path.startsWith('/api')) {
            res.sendFile(path.join(__dirname, '..', 'index.html'));
        }
    });
}

// ========================
// Start Server
// ========================
if (process.env.VERCEL) {
    module.exports = app;
} else {
    const PORT = process.env.PORT || 5000;
    dbReady.then(() => app.listen(PORT, () => {
        console.log('');
        console.log('╔═════════════════════════════════════════════════════════════════════╗');
        console.log('║  🎓 UNIALIGN AI — College Examination Seating Management System     ║');
        console.log('╠═════════════════════════════════════════════════════════════════════╣');
        console.log(`║  🌐 Frontend Portal:  http://localhost:${PORT}                           ║`);
        console.log(`║  🔌 REST API:         http://localhost:${PORT}/api                       ║`);
        console.log('║  💾 Database:         SQLite Persistent (server/unialign.db)        ║');
        console.log('║  🛡️ Security:         Salted Password Hashing & Role-based Access   ║');
        console.log('║  🤖 AI Engine:        Gemini-ready with Offline Expert Fallback     ║');
        console.log('╚═════════════════════════════════════════════════════════════════════╝');
        console.log('');
    })).catch((err) => {
        console.error('Failed to start server:', err);
        process.exit(1);
    });

    process.on('SIGINT', () => {
        console.log('\n🛑 Gracefully shutting down...');
        db.closeDB();
        process.exit(0);
    });

    process.on('SIGTERM', () => {
        db.closeDB();
        process.exit(0);
    });

    module.exports = app;
}
