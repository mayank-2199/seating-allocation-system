/**
 * database.js — SQLite Database Module for UniAlign AI Examination Seating Management System
 * Uses sql.js (pure JavaScript SQLite, no native dependencies).
 * Local: persists to disk at server/unialign.db
 * Vercel: runs in-memory (seeds fresh on each cold start)
 */

const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IS_VERCEL = !!process.env.VERCEL;
const DB_PATH = path.join(__dirname, 'unialign.db');
let db = null;

// ========================
// Password & Token Helpers
// ========================
function hashPassword(password, salt = 'unialign_salt_2026') {
    return crypto.createHash('sha256').update(password + salt).digest('hex');
}

function generateId(prefix = 'ID') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`.toUpperCase();
}

// ========================
// Safe Schema Migration Helpers
// ========================
function getTableColumns(tableName) {
    try {
        const res = db.exec(`PRAGMA table_info(${tableName})`);
        if (res.length > 0 && res[0].values) {
            return res[0].values.map(v => v[1]);
        }
    } catch (e) {
        // Table might not exist yet
    }
    return [];
}

function ensureColumn(tableName, colName, colDefinition) {
    const cols = getTableColumns(tableName);
    if (cols.length > 0 && !cols.includes(colName)) {
        try {
            db.run(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colDefinition}`);
            console.log(`➕ Added column ${colName} to table ${tableName}`);
        } catch (err) {
            console.warn(`Could not add column ${colName} to ${tableName}:`, err.message);
        }
    }
}

// ========================
// Initialize Database
// ========================
async function initDB() {
    if (db) return db;

    const SQL = await initSqlJs();

    if (IS_VERCEL) {
        db = new SQL.Database();
        console.log('☁️ Vercel detected — using in-memory SQLite');
    } else if (fs.existsSync(DB_PATH)) {
        const fileBuffer = fs.readFileSync(DB_PATH);
        db = new SQL.Database(fileBuffer);
        console.log(`📂 Loaded existing database from ${DB_PATH}`);
    } else {
        db = new SQL.Database();
        console.log('🆕 Created new database');
    }

    // Enable foreign keys
    try { db.run('PRAGMA foreign_keys = ON;'); } catch (e) {}

    // 1. Courses Table
    db.run(`
        CREATE TABLE IF NOT EXISTS courses (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            color_class TEXT DEFAULT '',
            department TEXT DEFAULT '',
            code TEXT DEFAULT '',
            count INTEGER DEFAULT 0
        )
    `);

    // 2. Students Table
    db.run(`
        CREATE TABLE IF NOT EXISTS students (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            roll_number TEXT DEFAULT '',
            erp_id TEXT DEFAULT '',
            exam_id TEXT DEFAULT '',
            department TEXT DEFAULT '',
            semester INTEGER DEFAULT 1,
            email TEXT DEFAULT ''
        )
    `);
    // Ensure new student columns exist
    ensureColumn('students', 'course_id', "TEXT DEFAULT ''");
    ensureColumn('students', 'branch', "TEXT DEFAULT ''");
    ensureColumn('students', 'year', 'INTEGER DEFAULT 1');
    ensureColumn('students', 'section', "TEXT DEFAULT 'A'");
    ensureColumn('students', 'is_eligible', 'INTEGER DEFAULT 1');
    ensureColumn('students', 'status', "TEXT DEFAULT 'active'");

    // 3. Buildings Table
    db.run(`
        CREATE TABLE IF NOT EXISTS buildings (
            id TEXT PRIMARY KEY,
            code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            location TEXT DEFAULT '',
            floors_count INTEGER DEFAULT 3,
            status TEXT DEFAULT 'active',
            created_at TEXT DEFAULT (datetime('now'))
        )
    `);

    // 4. Rooms Table
    db.run(`
        CREATE TABLE IF NOT EXISTS rooms (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            building TEXT DEFAULT '',
            floor INTEGER DEFAULT 0,
            rows INTEGER NOT NULL DEFAULT 5,
            cols INTEGER NOT NULL DEFAULT 5
        )
    `);
    // Ensure new room columns exist
    ensureColumn('rooms', 'room_code', "TEXT DEFAULT ''");
    ensureColumn('rooms', 'building_id', "TEXT DEFAULT ''");
    ensureColumn('rooms', 'room_type', "TEXT DEFAULT 'Classroom'");
    ensureColumn('rooms', 'bench_capacity', 'INTEGER DEFAULT 2');
    ensureColumn('rooms', 'aisle_after_col', 'INTEGER DEFAULT 0');
    ensureColumn('rooms', 'total_capacity', 'INTEGER DEFAULT 50');
    ensureColumn('rooms', 'is_active', 'INTEGER DEFAULT 1');
    ensureColumn('rooms', 'notes', "TEXT DEFAULT ''");

    // 5. Seats Table (Physical benches & individual student positions)
    db.run(`
        CREATE TABLE IF NOT EXISTS seats (
            id TEXT PRIMARY KEY,
            room_id TEXT NOT NULL,
            row_idx INTEGER NOT NULL,
            col_idx INTEGER NOT NULL,
            bench_idx INTEGER NOT NULL,
            seat_idx INTEGER NOT NULL,
            seat_code TEXT NOT NULL,
            is_blocked INTEGER DEFAULT 0,
            is_reserved INTEGER DEFAULT 0,
            status TEXT DEFAULT 'available'
        )
    `);

    // 6. Examinations Table
    db.run(`
        CREATE TABLE IF NOT EXISTS examinations (
            id TEXT PRIMARY KEY,
            code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            exam_date TEXT NOT NULL,
            session TEXT NOT NULL,
            start_time TEXT NOT NULL,
            end_time TEXT NOT NULL,
            courses_included TEXT DEFAULT '',
            status TEXT DEFAULT 'Draft',
            created_at TEXT DEFAULT (datetime('now')),
            published_at TEXT DEFAULT ''
        )
    `);
    // Add new exam fields if missing
    ensureColumn('examinations', 'exam_type', "TEXT DEFAULT 'Mid-Semester'");
    ensureColumn('examinations', 'academic_year', "TEXT DEFAULT '2025-2026'");
    ensureColumn('examinations', 'semester', "TEXT DEFAULT ''");
    ensureColumn('examinations', 'department', "TEXT DEFAULT ''");
    ensureColumn('examinations', 'description', "TEXT DEFAULT ''");
    ensureColumn('examinations', 'instructions', "TEXT DEFAULT ''");

    // 7. Examination Rooms Selection Table
    db.run(`
        CREATE TABLE IF NOT EXISTS examination_rooms (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            exam_id TEXT NOT NULL,
            room_id TEXT NOT NULL
        )
    `);

    // 8. Examination Students Selection Table
    db.run(`
        CREATE TABLE IF NOT EXISTS examination_students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            exam_id TEXT NOT NULL,
            student_id TEXT NOT NULL
        )
    `);

    // 9. Allocations Table
    db.run(`
        CREATE TABLE IF NOT EXISTS allocations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT DEFAULT (datetime('now')),
            total_placed INTEGER DEFAULT 0,
            total_students INTEGER DEFAULT 0
        )
    `);
    ensureColumn('allocations', 'exam_id', "TEXT DEFAULT ''");
    ensureColumn('allocations', 'status', "TEXT DEFAULT 'Generated'");
    ensureColumn('allocations', 'execution_time_ms', 'INTEGER DEFAULT 0');
    ensureColumn('allocations', 'sorting_preference', "TEXT DEFAULT 'default'");

    // 10. Allocation Assignments Table
    db.run(`
        CREATE TABLE IF NOT EXISTS allocation_assignments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            allocation_id INTEGER NOT NULL,
            student_id TEXT NOT NULL,
            room_id TEXT NOT NULL,
            seat_row INTEGER NOT NULL,
            seat_col INTEGER NOT NULL
        )
    `);
    ensureColumn('allocation_assignments', 'exam_id', "TEXT DEFAULT ''");
    ensureColumn('allocation_assignments', 'seat_id', "TEXT DEFAULT ''");
    ensureColumn('allocation_assignments', 'seat_idx', 'INTEGER DEFAULT 1');
    ensureColumn('allocation_assignments', 'is_locked', 'INTEGER DEFAULT 0');

    // 11. Users & Authentication Table
    db.run(`
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT UNIQUE NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'invigilator',
            name TEXT NOT NULL,
            created_at TEXT DEFAULT (datetime('now'))
        )
    `);
    ensureColumn('users', 'approval_status', "TEXT DEFAULT 'approved'");
    ensureColumn('users', 'requested_role', "TEXT DEFAULT 'invigilator'");
    ensureColumn('users', 'approved_by', "TEXT DEFAULT ''");
    ensureColumn('users', 'last_login_request_at', "TEXT DEFAULT ''");

    // 12. Audit Logs Table
    db.run(`
        CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            action TEXT NOT NULL,
            user_id TEXT DEFAULT '',
            user_email TEXT DEFAULT '',
            details TEXT DEFAULT '',
            timestamp TEXT DEFAULT (datetime('now'))
        )
    `);

    // 13. Attendance Table
    db.run(`
        CREATE TABLE IF NOT EXISTS attendance (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            exam_id TEXT NOT NULL,
            student_id TEXT NOT NULL,
            room_id TEXT DEFAULT '',
            seat_code TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'Not Marked',
            remarks TEXT DEFAULT '',
            marked_by TEXT DEFAULT '',
            marked_by_email TEXT DEFAULT '',
            updated_at TEXT DEFAULT (datetime('now')),
            UNIQUE(exam_id, student_id)
        )
    `);

    // Seed data if courses or buildings are missing
    const courseRes = db.exec('SELECT COUNT(*) as count FROM courses');
    const courseCount = courseRes.length > 0 ? courseRes[0].values[0][0] : 0;
    if (courseCount === 0) {
        seedData();
    } else {
        // Run migrations on existing data
        migrateExistingData();
    }

    saveToDisk();
    console.log(`✅ Database ready${IS_VERCEL ? ' (in-memory)' : ` (${DB_PATH})`}`);
    return db;
}

// ========================
// Persist to disk
// ========================
function saveToDisk() {
    if (!db || IS_VERCEL) return;
    try {
        const data = db.export();
        const buffer = Buffer.from(data);
        fs.writeFileSync(DB_PATH, buffer);
    } catch (err) {
        console.warn('⚠️ Could not save to disk:', err.message);
    }
}

// ========================
// Query Helpers
// ========================
function queryAll(sql, params = []) {
    const stmt = db.prepare(sql);
    if (params.length > 0) stmt.bind(params);
    const results = [];
    while (stmt.step()) {
        results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
}

function queryOne(sql, params = []) {
    const results = queryAll(sql, params);
    return results.length > 0 ? results[0] : null;
}

function runSql(sql, params = []) {
    db.run(sql, params);
    saveToDisk();
}

// ========================
// Morning Infrastructure Architecture (4 Buildings, 69 Rooms, 3,612 Capacity)
// ========================
function getMorningInfrastructureData() {
    const buildings = [
        ['bldg-1', 'BLD-1', 'Building 1', 'Administrative and central academic wing', 'North Campus', 3, 'active'],
        ['bldg-4', 'BLD-4', 'Building 4 (CB)', 'Central Block (CB)', 'West Campus', 4, 'active'],
        ['bldg-5', 'BLD-5', 'Building 5', 'Major Examination and Academic Complex', 'East Campus', 4, 'active'],
        ['bldg-10', 'BLD-10', 'Building 10 (DBMCPS)', 'DBMCPS Block', 'South Campus', 4, 'active']
    ];

    const rooms = [];

    // Building 1: 26 rooms, 1,428 seats
    // Ground Floor: 10 rooms (5 rows x 5 cols x 2 bench = 50 seats each) -> 500
    for (let i = 1; i <= 10; i++) {
        const num = String(i).padStart(2, '0');
        const code = `B1-GF-${num}`;
        rooms.push([code, code, `Building 1 — Ground Floor — Room ${code}`, 'Building 1', 'bldg-1', 0, 5, 5, 2, 50, 1]);
    }
    // First Floor: 8 rooms (7 rows x 4 cols x 2 bench = 56 seats each) -> 448
    for (let i = 1; i <= 8; i++) {
        const num = String(i).padStart(2, '0');
        const code = `B1-FF-${num}`;
        rooms.push([code, code, `Building 1 — First Floor — Room ${code}`, 'Building 1', 'bldg-1', 1, 7, 4, 2, 56, 1]);
    }
    // Second Floor: 8 rooms (6 rows x 5 cols x 2 bench = 60 seats each) -> 480
    for (let i = 1; i <= 8; i++) {
        const num = String(i).padStart(2, '0');
        const code = `B1-SF-${num}`;
        rooms.push([code, code, `Building 1 — Second Floor — Room ${code}`, 'Building 1', 'bldg-1', 2, 6, 5, 2, 60, 1]);
    }

    // Building 4 (CB): 5 rooms, 441 seats
    // First Floor: 2 rooms (7 rows x 6 cols x 2 bench = 84 seats each) -> 168
    for (let i = 1; i <= 2; i++) {
        const num = String(i).padStart(2, '0');
        const code = `CB-FF-${num}`;
        rooms.push([code, code, `Building 4 (CB) — First Floor — Room ${code}`, 'Building 4 (CB)', 'bldg-4', 1, 7, 6, 2, 84, 1]);
    }
    // Second Floor: 2 rooms (7 rows x 6 cols x 2 bench = 84 seats each) -> 168
    for (let i = 1; i <= 2; i++) {
        const num = String(i).padStart(2, '0');
        const code = `CB-SF-${num}`;
        rooms.push([code, code, `Building 4 (CB) — Second Floor — Room ${code}`, 'Building 4 (CB)', 'bldg-4', 2, 7, 6, 2, 84, 1]);
    }
    // Third Floor: 1 room (7 rows x 5 cols x 3 bench = 105 seats) -> 105
    {
        const code = 'CB-TF-01';
        rooms.push([code, code, `Building 4 (CB) — Third Floor — Exam Hall ${code}`, 'Building 4 (CB)', 'bldg-4', 3, 7, 5, 3, 105, 1]);
    }

    // Building 5: 36 rooms, 1,617 seats
    // Ground Floor: 11 rooms (7 rows x 3 cols x 2 bench = 42 seats each) -> 462
    for (let i = 1; i <= 11; i++) {
        const num = String(i).padStart(2, '0');
        const code = `B5-GF-${num}`;
        rooms.push([code, code, `Building 5 — Ground Floor — Room ${code}`, 'Building 5', 'bldg-5', 0, 7, 3, 2, 42, 1]);
    }
    // First Floor: 10 rooms (7 rows x 3 cols x 2 bench = 42 seats each) -> 420
    for (let i = 1; i <= 10; i++) {
        const num = String(i).padStart(2, '0');
        const code = `B5-FF-${num}`;
        rooms.push([code, code, `Building 5 — First Floor — Room ${code}`, 'Building 5', 'bldg-5', 1, 7, 3, 2, 42, 1]);
    }
    // Second Floor: 3 rooms (5 rows x 3 cols x 3 bench = 45 seats each) -> 135
    for (let i = 1; i <= 3; i++) {
        const num = String(i).padStart(2, '0');
        const code = `B5-SF-${num}`;
        rooms.push([code, code, `Building 5 — Second Floor — Room ${code}`, 'Building 5', 'bldg-5', 2, 5, 3, 3, 45, 1]);
    }
    // Third Floor: 12 rooms (5 rows x 5 cols x 2 bench = 50 seats each) -> 600
    for (let i = 1; i <= 12; i++) {
        const num = String(i).padStart(2, '0');
        const code = `B5-TF-${num}`;
        rooms.push([code, code, `Building 5 — Third Floor — Room ${code}`, 'Building 5', 'bldg-5', 3, 5, 5, 2, 50, 1]);
    }

    // Building 10 (DBMCPS): 2 rooms, 126 seats
    // Third Floor: 2 rooms (7 rows x 3 cols x 3 bench = 63 seats each) -> 126
    for (let i = 1; i <= 2; i++) {
        const num = String(i).padStart(2, '0');
        const code = `DB-TF-${num}`;
        rooms.push([code, code, `Building 10 (DBMCPS) — Third Floor — Room ${code}`, 'Building 10 (DBMCPS)', 'bldg-10', 3, 7, 3, 3, 63, 1]);
    }

    return { buildings, rooms };
}

function setupMorningInfrastructure(force = false) {
    const { buildings, rooms } = getMorningInfrastructureData();
    const existingBldgs = queryAll('SELECT id FROM buildings');
    const isOldArchitecture = existingBldgs.some(b => b.id === 'bldg-2' || b.id === 'bldg-3');
    const roomCount = queryOne('SELECT COUNT(*) as count FROM rooms');

    if (force || isOldArchitecture || existingBldgs.length === 0 || (roomCount && roomCount.count !== 69)) {
        console.log('🏛️ Resetting infrastructure to Morning Examination Specification (4 Buildings, 69 Rooms, 3,612 Seats)...');
        // Clear previous physical infrastructure and obsolete room allocations
        db.run('DELETE FROM allocation_assignments');
        db.run('DELETE FROM allocations');
        db.run('DELETE FROM examination_rooms');
        db.run('DELETE FROM seats');
        db.run('DELETE FROM rooms');
        db.run('DELETE FROM buildings');

        // Insert new buildings
        for (const b of buildings) {
            db.run('INSERT OR REPLACE INTO buildings (id, code, name, description, location, floors_count, status) VALUES (?, ?, ?, ?, ?, ?, ?)', b);
        }

        // Insert new rooms and seats
        for (const r of rooms) {
            db.run('INSERT OR REPLACE INTO rooms (id, room_code, name, building, building_id, floor, rows, cols, bench_capacity, total_capacity, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', r);
            generateRoomSeatsInternal(r[0], r[6], r[7], r[8]);
        }

        // Connect rooms to the default Morning examination
        const allRoomIds = rooms.map(r => r[0]);
        const exam = queryOne("SELECT id FROM examinations WHERE id = 'EXAM-2026-MID'");
        if (exam) {
            db.run("UPDATE examinations SET session = 'Morning', status = 'Draft' WHERE id = 'EXAM-2026-MID'");
            setExaminationRooms('EXAM-2026-MID', allRoomIds);
        }

        logAudit('INFRASTRUCTURE_RESET', 'usr-1', 'mayank23BTCSE@gmail.com',
            'Configured Morning Examination Infrastructure: 4 Buildings, 69 Rooms, 3,612 Seats Capacity');
        saveToDisk();
        console.log('✅ Morning examination infrastructure configured successfully.');
    }
}

// ========================
// Migration of Existing Data
// ========================
function migrateExistingData() {
    // 1. Ensure Morning examination architecture is applied
    setupMorningInfrastructure(false);

    // 2. Ensure default users exist
    seedDefaultUsers();

    // 3. Ensure default examination exists
    const examCheck = queryOne('SELECT COUNT(*) as count FROM examinations');
    if (!examCheck || examCheck.count === 0) {
        db.run(`
            INSERT OR IGNORE INTO examinations (id, code, name, exam_date, session, start_time, end_time, courses_included, status)
            VALUES ('EXAM-2026-MID', 'MID-SEM-2026', 'Spring 2026 Mid-Semester Examination', '2026-11-10', 'Morning', '09:30', '12:30', 'bba,bcom,bca,btech', 'Draft')
        `);
    }

    // 4. Ensure student course_id is aligned with exam_id
    db.run("UPDATE students SET course_id = exam_id WHERE (course_id IS NULL OR course_id = '') AND exam_id != ''");

    // 5. Upgrade to 3,500 course-wise students if below 3,500
    const stuCount = queryOne('SELECT COUNT(*) as count FROM students');
    if (!stuCount || stuCount.count < 3500) {
        seed3500StudentsCourseWise();
    }

    // 6. Ensure initial seating allocation exists on fresh startup (e.g. Render ephemeral disk)
    const allocCount = queryOne('SELECT COUNT(*) as count FROM allocations');
    if (!allocCount || allocCount.count === 0) {
        seedInitialAllocation();
    }
}

function seedInitialAllocation() {
    try {
        const { runAllocationOptimization } = require('./allocatorEngine');
        const rooms = getRooms({ isActive: true });
        const students = getStudents({ isEligible: true });
        if (rooms.length > 0 && students.length > 0) {
            const result = runAllocationOptimization(students, rooms, { sortingPreference: 'course' });
            if (result && result.validation && result.validation.isValid) {
                const allAssignments = [];
                for (const alloc of result.allocations) {
                    for (const a of alloc.assignments) {
                        allAssignments.push(a);
                    }
                }
                saveExaminationAllocation('EXAM-2026-MID', result.totalPlaced, result.totalStudents, result.executionTimeMs, 'course', allAssignments);
                console.log(`✅ Auto-generated initial seating allocation: ${result.totalPlaced}/${result.totalStudents} students placed.`);
            }
        }
    } catch (err) {
        console.warn('⚠️ Could not auto-generate initial allocation:', err.message);
    }
}

function getPredefinedUsersData() {
    return [
        ['usr-superadmin', 'admin', 'admin@university.edu', hashPassword('superadmin'), 'superadmin', 'Super Administrator'],
        ['usr-inv1', 'Inv1', 'inv1@university.edu', hashPassword('invg1'), 'invigilator', 'Invigilator 1'],
        ['usr-inv2', 'Inv2', 'inv2@university.edu', hashPassword('invg2'), 'invigilator', 'Invigilator 2'],
        ['usr-inv3', 'Inv3', 'inv3@university.edu', hashPassword('invg3'), 'invigilator', 'Invigilator 3'],
        ['usr-coe', 'coeuni', 'coe@university.edu', hashPassword('coeuniv'), 'coe', 'Controller of Examinations (COE)'],
        ['usr-pvc', 'pvcuni', 'pvc@university.edu', hashPassword('pvcuniv'), 'pvc', 'Pro-Vice Chancellor (PVC)'],
        ['usr-dean', 'deanuni', 'dean@university.edu', hashPassword('deanuniv'), 'dean', 'Dean of Examinations']
    ];
}

function resetToSevenPredefinedUsers() {
    console.log('👥 Clearing previous users and seeding the 7 predefined RBAC accounts...');
    db.run('DELETE FROM users');
    const users = getPredefinedUsersData();
    for (const u of users) {
        db.run("INSERT INTO users (id, username, email, password_hash, role, name, approval_status, requested_role, approved_by) VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, 'system')", [...u, u[4]]);
    }
    saveToDisk();
}

function seedDefaultUsers() {
    const existing = queryAll('SELECT id, username, role FROM users');
    const expectedIds = ['usr-superadmin', 'usr-inv1', 'usr-inv2', 'usr-inv3', 'usr-coe', 'usr-pvc', 'usr-dean'];
    const hasExactSeven = existing.length === 7 && expectedIds.every(id => existing.some(u => u.id === id));

    if (!hasExactSeven) {
        resetToSevenPredefinedUsers();
    }
}

// Generate seats for a room
function generateRoomSeatsInternal(roomId, rows, cols, benchCapacity = 2) {
    db.run('DELETE FROM seats WHERE room_id = ?', [roomId]);
    const insertSeat = db.prepare('INSERT INTO seats (id, room_id, row_idx, col_idx, bench_idx, seat_idx, seat_code, is_blocked, is_reserved, status) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)');

    for (let r = 1; r <= rows; r++) {
        for (let c = 1; c <= cols; c++) {
            const benchIdx = (r - 1) * cols + c;
            for (let s = 1; s <= benchCapacity; s++) {
                const seatCode = `R${r}-B${c}-S${s}`;
                const seatId = `${roomId}-${seatCode}`;
                insertSeat.bind([seatId, roomId, r, c, benchIdx, s, seatCode, 'available']);
                insertSeat.step();
                insertSeat.reset();
            }
        }
    }
    insertSeat.free();
}

// ========================
// Seed Default Data
// ========================
function seed3500StudentsCourseWise() {
    console.log('🎓 Seeding 3,500 students distributed course-wise...');

    const courseData = [
        { id: 'btech', name: 'B.Tech CSE', code: 'BTCSE', badge: 'course-3badge', department: 'Computer Science & Engineering', count: 700 },
        { id: 'bba', name: 'BBA', code: 'BBA', badge: 'course-0badge', department: 'Business Administration', count: 500 },
        { id: 'bcom', name: 'B.Com', code: 'BCOM', badge: 'course-1badge', department: 'Commerce', count: 500 },
        { id: 'bca', name: 'BCA', code: 'BCA', badge: 'course-2badge', department: 'Computer Applications', count: 500 },
        { id: 'bsc', name: 'B.Sc', code: 'BSC', badge: 'course-4badge', department: 'Applied Sciences', count: 450 },
        { id: 'mba', name: 'MBA', code: 'MBA', badge: 'course-5badge', department: 'Management Studies', count: 450 },
        { id: 'mca', name: 'MCA', code: 'MCA', badge: 'course-6badge', department: 'Computer Applications PG', count: 400 }
    ];

    // Clear old courses and students (and obsolete allocations/attendance) for clean 3,500 cohort
    db.run('DELETE FROM allocation_assignments');
    db.run('DELETE FROM allocations');
    db.run('DELETE FROM attendance');
    db.run('DELETE FROM examination_students');
    db.run('DELETE FROM students');
    db.run('DELETE FROM courses');

    for (const c of courseData) {
        db.run('INSERT OR REPLACE INTO courses (id, name, color_class, department, code, count) VALUES (?, ?, ?, ?, ?, ?)',
            [c.id, c.name, c.badge, c.department, c.code, c.count]);
    }

    const firstNames = [
        'Aarav','Vivaan','Aditya','Vihaan','Arjun','Sai','Reyansh','Ayaan',
        'Krishna','Ishaan','Ananya','Diya','Saanvi','Anika','Pooja','Riya',
        'Neha','Kavya','Meera','Ishita','Rahul','Rohan','Vikram','Amit',
        'Priya','Shreya','Tanvi','Nisha','Sakshi','Divya','Aryan','Dev',
        'Karan','Nikhil','Manish','Sneha','Pallavi','Anjali','Swati','Ritika',
        'Harsh','Pranav','Siddharth','Varun','Dhruv','Akash','Tushar','Gaurav',
        'Kritika','Simran','Jasmine','Zara','Fatima','Aisha','Omar','Ali',
        'Sara','Layla','Arham','Kabir','Rudra','Shaurya','Atharv','Advait',
        'Navya','Tara','Mira','Kiara','Aahana','Pari','Myra','Avni',
        'Mayank','Kunal','Gautam','Mohit','Sahil','Deepak','Rajat','Vishal',
        'Suresh','Ramesh','Pankaj','Rakesh','Vikas','Ashish','Ajay','Vijay',
        'Shivam','Ravi','Arun','Tarun','Ankit','Sumit','Yash','Lakshya',
        'Bhavya','Charu','Dipti','Ekta','Garima','Himani','Isha','Jaya',
        'Komal','Lavanya','Mansi','Nandini','Ojasvi','Payal','Riddhi','Suhani'
    ];

    const lastNames = [
        'Sharma','Patel','Singh','Kumar','Gupta','Verma','Reddy','Joshi',
        'Iyer','Nair','Malhotra','Kapoor','Mehta','Chopra','Bhat','Desai',
        'Khan','Roy','Das','Mishra','Chauhan','Yadav','Pandey','Saxena',
        'Agarwal','Banerjee','Mukherjee','Chatterjee','Sen','Ghosh',
        'Tiwari','Dubey','Srivastava','Thakur','Kulkarni','Patil',
        'Kashyap','Tackwal','Rawat','Bhatt'
    ];

    const semesters = [1, 2, 3, 4, 5, 6];
    const admissionYears = [22, 23, 24];
    let globalIdx = 0;

    const insertStmt = db.prepare('INSERT INTO students (id, name, roll_number, erp_id, exam_id, course_id, department, semester, email, is_eligible, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, "active")');

    for (const course of courseData) {
        for (let i = 0; i < course.count; i++) {
            const fn = firstNames[(globalIdx * 7 + i) % firstNames.length];
            const ln = lastNames[(globalIdx * 13 + i) % lastNames.length];
            const fullName = `${fn} ${ln}`;
            const admYear = admissionYears[i % admissionYears.length];
            const seqId = String(100 + i).padStart(4, '0');
            const erpId = `${admYear}${course.code}${seqId}`;
            const rollNumber = `${course.code}${admYear}${String(i + 1).padStart(3, '0')}`;
            const semester = semesters[i % semesters.length];
            const studentId = `STU${1000 + globalIdx}`;
            const email = `${fn.toLowerCase()}.${ln.toLowerCase()}${globalIdx}@university.edu`;

            insertStmt.bind([studentId, fullName, rollNumber, erpId, course.id, course.id, course.department, semester, email]);
            insertStmt.step();
            insertStmt.reset();
            globalIdx++;
        }
    }
    insertStmt.free();

    db.run("UPDATE examinations SET courses_included = 'btech,bba,bcom,bca,bsc,mba,mca', status = 'Draft' WHERE id = 'EXAM-2026-MID'");
    saveToDisk();
    console.log(`✅ Seeded ${globalIdx} students across ${courseData.length} courses.`);
}

function seedData() {
    console.log('🌱 Seeding fresh database with Morning Infrastructure & 3,500 Students...');

    // 1 & 2. Setup Morning Infrastructure (4 Buildings, 69 Rooms, 3,612 Capacity)
    setupMorningInfrastructure(true);

    // 3 & 4. Seed 7 Courses & 3,500 Course-wise Students
    seed3500StudentsCourseWise();

    // 5. Default Users
    seedDefaultUsers();

    // 6. Default Examination
    const defaultExamId = 'EXAM-2026-MID';
    db.run(`
        INSERT OR IGNORE INTO examinations (id, code, name, exam_date, session, start_time, end_time, courses_included, status)
        VALUES (?, 'MID-SEM-2026', 'Spring 2026 Mid-Semester Examination', '2026-11-10', 'Morning', '09:30', '12:30', 'btech,bba,bcom,bca,bsc,mba,mca', 'Draft')
    `, [defaultExamId]);

    // 7. Auto-generate initial allocation so scanner works immediately out of the box
    seedInitialAllocation();

    console.log('✅ Seed complete: 4 buildings, 69 rooms, 7 courses, 3,500 students, default exam.');
}

// ========================
// Public Data API: Buildings
// ========================
function getBuildings(filters = {}) {
    let sql = 'SELECT * FROM buildings';
    const conditions = [];
    const params = [];

    if (filters.search) {
        conditions.push('(name LIKE ? OR code LIKE ? OR location LIKE ?)');
        const q = `%${filters.search}%`;
        params.push(q, q, q);
    }
    if (filters.status) {
        conditions.push('status = ?');
        params.push(filters.status);
    }

    if (conditions.length > 0) sql += ' WHERE ' + conditions.join(' AND ');
    sql += ' ORDER BY code ASC';

    const buildings = queryAll(sql, params);
    // Attach statistics: room count, total capacity
    return buildings.map(b => {
        const roomStats = queryOne('SELECT COUNT(*) as roomCount, SUM(total_capacity) as totalCap FROM rooms WHERE building_id = ? OR building = ?', [b.id, b.name]);
        return {
            ...b,
            roomCount: roomStats ? (roomStats.roomCount || 0) : 0,
            totalCapacity: roomStats ? (roomStats.totalCap || 0) : 0
        };
    });
}

function getBuildingById(id) {
    return queryOne('SELECT * FROM buildings WHERE id = ? OR code = ?', [id, id]);
}

function addBuilding(bldg) {
    const id = bldg.id || generateId('BLD');
    runSql('INSERT OR REPLACE INTO buildings (id, code, name, description, location, floors_count, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, bldg.code, bldg.name, bldg.description || '', bldg.location || '', parseInt(bldg.floorsCount) || 3, bldg.status || 'active']);
    return getBuildingById(id);
}

function updateBuilding(id, bldg) {
    runSql('UPDATE buildings SET code = ?, name = ?, description = ?, location = ?, floors_count = ?, status = ? WHERE id = ?',
        [bldg.code, bldg.name, bldg.description || '', bldg.location || '', parseInt(bldg.floorsCount) || 3, bldg.status || 'active', id]);
    return getBuildingById(id);
}

function deleteBuilding(id, force = false) {
    // Check if building has active room allocations
    const activeAlloc = queryOne(`
        SELECT COUNT(*) as count FROM allocation_assignments aa
        JOIN rooms r ON aa.room_id = r.id
        WHERE r.building_id = ?
    `, [id]);
    if (!force && activeAlloc && activeAlloc.count > 0) {
        throw new Error('Cannot delete building: it contains rooms with active examination allocations.');
    }
    // Delete rooms, seats, and any linked allocations/exam_rooms
    const rooms = queryAll('SELECT id FROM rooms WHERE building_id = ?', [id]);
    for (const r of rooms) {
        db.run('DELETE FROM allocation_assignments WHERE room_id = ?', [r.id]);
        db.run('DELETE FROM examination_rooms WHERE room_id = ?', [r.id]);
        db.run('DELETE FROM seats WHERE room_id = ?', [r.id]);
    }
    db.run('DELETE FROM rooms WHERE building_id = ?', [id]);
    db.run('DELETE FROM buildings WHERE id = ?', [id]);
    saveToDisk();
    return { success: true };
}

// ========================
// Public Data API: Rooms & Seats
// ========================
function getRooms(filters = {}) {
    let sql = 'SELECT * FROM rooms';
    const conditions = [];
    const params = [];

    if (filters.buildingId) {
        conditions.push('(building_id = ? OR building = ?)');
        params.push(filters.buildingId, filters.buildingId);
    }
    if (filters.floor !== undefined && filters.floor !== null && filters.floor !== '') {
        conditions.push('floor = ?');
        params.push(parseInt(filters.floor));
    }
    if (filters.isActive !== undefined && filters.isActive !== null) {
        conditions.push('is_active = ?');
        params.push(filters.isActive ? 1 : 0);
    }
    if (filters.search) {
        conditions.push('(name LIKE ? OR room_code LIKE ? OR id LIKE ?)');
        const q = `%${filters.search}%`;
        params.push(q, q, q);
    }

    if (conditions.length > 0) sql += ' WHERE ' + conditions.join(' AND ');
    sql += ' ORDER BY building_id ASC, floor ASC, room_code ASC, name ASC';

    return queryAll(sql, params);
}

function getRoomById(id) {
    const room = queryOne('SELECT * FROM rooms WHERE id = ?', [id]);
    if (room) {
        room.seats = queryAll('SELECT * FROM seats WHERE room_id = ? ORDER BY row_idx ASC, col_idx ASC, seat_idx ASC', [id]);
    }
    return room;
}

function addRoom(room) {
    const id = room.id || room.roomCode || generateId('RM');
    const rows = parseInt(room.rows) || 5;
    const cols = parseInt(room.cols) || 5;
    const benchCap = parseInt(room.benchCapacity) || 2;
    const totalCap = rows * cols * benchCap;

    runSql('INSERT OR REPLACE INTO rooms (id, room_code, name, building, building_id, floor, rows, cols, bench_capacity, aisle_after_col, total_capacity, is_active, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, room.roomCode || id, room.name, room.building || '', room.buildingId || '', parseInt(room.floor) || 0, rows, cols, benchCap, parseInt(room.aisleAfterCol) || 0, totalCap, room.isActive !== undefined ? (room.isActive ? 1 : 0) : 1, room.notes || '']);

    generateRoomSeatsInternal(id, rows, cols, benchCap);
    saveToDisk();
    return getRoomById(id);
}

function updateRoom(id, room) {
    const rows = parseInt(room.rows) || 5;
    const cols = parseInt(room.cols) || 5;
    const benchCap = parseInt(room.benchCapacity) || 2;
    const totalCap = rows * cols * benchCap;

    runSql('UPDATE rooms SET room_code = ?, name = ?, building = ?, building_id = ?, floor = ?, rows = ?, cols = ?, bench_capacity = ?, aisle_after_col = ?, total_capacity = ?, is_active = ?, notes = ? WHERE id = ?',
        [room.roomCode || id, room.name, room.building || '', room.buildingId || '', parseInt(room.floor) || 0, rows, cols, benchCap, parseInt(room.aisleAfterCol) || 0, totalCap, room.isActive ? 1 : 0, room.notes || '', id]);

    // Regenerate seats if layout dimensions changed
    generateRoomSeatsInternal(id, rows, cols, benchCap);
    saveToDisk();
    return getRoomById(id);
}

function deleteRoom(id, force = false) {
    const activeAlloc = queryOne('SELECT COUNT(*) as count FROM allocation_assignments WHERE room_id = ?', [id]);
    if (!force && activeAlloc && activeAlloc.count > 0) {
        throw new Error('Cannot delete room: active examination allocations exist for this room.');
    }
    db.run('DELETE FROM allocation_assignments WHERE room_id = ?', [id]);
    db.run('DELETE FROM examination_rooms WHERE room_id = ?', [id]);
    runSql('DELETE FROM seats WHERE room_id = ?', [id]);
    runSql('DELETE FROM rooms WHERE id = ?', [id]);
    return { success: true };
}

function updateSeatProperties(seatId, updates = {}) {
    const seat = queryOne('SELECT * FROM seats WHERE id = ?', [seatId]);
    if (!seat) throw new Error(`Seat ${seatId} not found`);

    const isBlocked = updates.isBlocked !== undefined ? (updates.isBlocked ? 1 : 0) : seat.is_blocked;
    const isReserved = updates.isReserved !== undefined ? (updates.isReserved ? 1 : 0) : seat.is_reserved;
    let status = 'available';
    if (isBlocked) status = 'blocked';
    else if (isReserved) status = 'reserved';

    runSql('UPDATE seats SET is_blocked = ?, is_reserved = ?, status = ? WHERE id = ?',
        [isBlocked, isReserved, status, seatId]);
    return queryOne('SELECT * FROM seats WHERE id = ?', [seatId]);
}

// ========================
// Public Data API: Students
// ========================
function getStudents(filters = {}) {
    let sql = 'SELECT id, name, roll_number AS rollNumber, erp_id AS erpId, exam_id AS examId, course_id AS courseId, department, semester, year, section, email, is_eligible AS isEligible, status FROM students';
    const conditions = [];
    const params = [];

    if (filters.course) {
        conditions.push('(course_id = ? OR exam_id = ?)');
        params.push(filters.course, filters.course);
    }
    if (filters.semester) {
        conditions.push('semester = ?');
        params.push(parseInt(filters.semester));
    }
    if (filters.department) {
        conditions.push('department = ?');
        params.push(filters.department);
    }
    if (filters.isEligible !== undefined && filters.isEligible !== null && filters.isEligible !== '') {
        conditions.push('is_eligible = ?');
        params.push(filters.isEligible ? 1 : 0);
    }
    if (filters.search) {
        conditions.push('(name LIKE ? OR roll_number LIKE ? OR erp_id LIKE ? OR id LIKE ? OR email LIKE ?)');
        const q = `%${filters.search}%`;
        params.push(q, q, q, q, q);
    }

    if (conditions.length > 0) sql += ' WHERE ' + conditions.join(' AND ');

    // Order By
    if (filters.sortBy === 'erpId') {
        sql += filters.sortOrder === 'desc' ? ' ORDER BY erp_id DESC' : ' ORDER BY erp_id ASC';
    } else if (filters.sortBy === 'rollNumber') {
        sql += filters.sortOrder === 'desc' ? ' ORDER BY roll_number DESC' : ' ORDER BY roll_number ASC';
    } else if (filters.sortBy === 'course') {
        sql += filters.sortOrder === 'desc' ? ' ORDER BY course_id DESC, name ASC' : ' ORDER BY course_id ASC, name ASC';
    } else {
        sql += filters.sortOrder === 'desc' ? ' ORDER BY name DESC' : ' ORDER BY name ASC';
    }

    if (filters.limit) {
        sql += ` LIMIT ${parseInt(filters.limit)}`;
        if (filters.offset) sql += ` OFFSET ${parseInt(filters.offset)}`;
    }

    return queryAll(sql, params);
}

function getStudentById(id) {
    return queryOne('SELECT id, name, roll_number AS rollNumber, erp_id AS erpId, exam_id AS examId, course_id AS courseId, department, semester, year, section, email, is_eligible AS isEligible, status FROM students WHERE id = ?', [id]);
}

function addStudent(student) {
    const courseId = student.courseId || student.examId || 'general';
    runSql('INSERT OR REPLACE INTO students (id, name, roll_number, erp_id, exam_id, course_id, department, semester, year, section, email, is_eligible, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
            student.id,
            student.name,
            student.rollNumber || '',
            student.erpId || '',
            courseId,
            courseId,
            student.department || '',
            parseInt(student.semester) || 1,
            parseInt(student.year) || 1,
            student.section || 'A',
            student.email || '',
            student.isEligible !== undefined ? (student.isEligible ? 1 : 0) : 1,
            student.status || 'active'
        ]);
    return getStudentById(student.id);
}

function updateStudent(id, student) {
    const courseId = student.courseId || student.examId || 'general';
    runSql('UPDATE students SET name = ?, roll_number = ?, erp_id = ?, exam_id = ?, course_id = ?, department = ?, semester = ?, year = ?, section = ?, email = ?, is_eligible = ?, status = ? WHERE id = ?',
        [
            student.name,
            student.rollNumber || '',
            student.erpId || '',
            courseId,
            courseId,
            student.department || '',
            parseInt(student.semester) || 1,
            parseInt(student.year) || 1,
            student.section || 'A',
            student.email || '',
            student.isEligible !== undefined ? (student.isEligible ? 1 : 0) : 1,
            student.status || 'active',
            id
        ]);
    return getStudentById(id);
}

function deleteStudent(id) {
    runSql('DELETE FROM students WHERE id = ?', [id]);
    runSql('DELETE FROM allocation_assignments WHERE student_id = ?', [id]);
    return { success: true };
}

function bulkInsertStudents(students) {
    const stmt = db.prepare('INSERT OR REPLACE INTO students (id, name, roll_number, erp_id, exam_id, course_id, department, semester, year, section, email, is_eligible, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const s of students) {
        const courseId = s.courseId || s.examId || 'general';
        stmt.bind([
            s.id,
            s.name,
            s.rollNumber || '',
            s.erpId || '',
            courseId,
            courseId,
            s.department || '',
            parseInt(s.semester) || 1,
            parseInt(s.year) || 1,
            s.section || 'A',
            s.email || '',
            s.isEligible !== undefined ? (s.isEligible ? 1 : 0) : 1,
            s.status || 'active'
        ]);
        stmt.step();
        stmt.reset();
    }
    stmt.free();
    saveToDisk();
}

function clearStudents() {
    runSql('DELETE FROM students');
}

// ========================
// Public Data API: Courses
// ========================
function getCourses() {
    return queryAll('SELECT id, name, color_class AS colorClass, department, code, count FROM courses ORDER BY name');
}

function addCourse(course) {
    runSql('INSERT OR REPLACE INTO courses (id, name, color_class, department, code, count) VALUES (?, ?, ?, ?, ?, ?)',
        [course.id, course.name, course.colorClass || '', course.department || '', course.code || '', course.count || 0]);
}

function deleteCourse(id) {
    runSql('DELETE FROM courses WHERE id = ?', [id]);
}

// ========================
// Public Data API: Examinations
// ========================
function getExaminations(filters = {}) {
    let sql = 'SELECT * FROM examinations';
    const conditions = [];
    const params = [];

    if (filters.status) {
        conditions.push('status = ?');
        params.push(filters.status);
    }
    if (filters.search) {
        conditions.push('(name LIKE ? OR code LIKE ?)');
        const q = `%${filters.search}%`;
        params.push(q, q);
    }
    if (filters.semester) {
        conditions.push('semester = ?');
        params.push(filters.semester);
    }
    if (filters.department) {
        conditions.push('(department LIKE ? OR courses_included LIKE ?)');
        const q = `%${filters.department}%`;
        params.push(q, q);
    }
    if (filters.dateFrom) {
        conditions.push('exam_date >= ?');
        params.push(filters.dateFrom);
    }
    if (filters.dateTo) {
        conditions.push('exam_date <= ?');
        params.push(filters.dateTo);
    }

    if (conditions.length > 0) sql += ' WHERE ' + conditions.join(' AND ');

    // Sorting
    if (filters.sortBy === 'name') {
        sql += filters.sortOrder === 'desc' ? ' ORDER BY name DESC' : ' ORDER BY name ASC';
    } else {
        sql += ' ORDER BY exam_date DESC, session ASC';
    }

    const exams = queryAll(sql, params);
    return exams.map(e => {
        const roomCount = queryOne('SELECT COUNT(*) as count FROM examination_rooms WHERE exam_id = ?', [e.id]);
        const studentCount = queryOne('SELECT COUNT(*) as count FROM examination_students WHERE exam_id = ?', [e.id]);
        const alloc = queryOne('SELECT * FROM allocations WHERE exam_id = ? ORDER BY id DESC LIMIT 1', [e.id]);
        const attendanceCount = queryOne("SELECT COUNT(*) as count FROM attendance WHERE exam_id = ? AND status != 'Not Marked'", [e.id]);
        return {
            ...e,
            selectedRoomCount: roomCount ? roomCount.count : 0,
            selectedStudentCount: studentCount ? studentCount.count : 0,
            hasAllocation: !!alloc,
            totalPlaced: alloc ? alloc.total_placed : 0,
            attendanceMarked: attendanceCount ? attendanceCount.count : 0
        };
    });
}

function getExaminationById(id) {
    const exam = queryOne('SELECT * FROM examinations WHERE id = ?', [id]);
    if (!exam) return null;

    const selectedRooms = queryAll('SELECT room_id FROM examination_rooms WHERE exam_id = ?', [id]).map(r => r.room_id);
    const selectedStudents = queryAll('SELECT student_id FROM examination_students WHERE exam_id = ?', [id]).map(s => s.student_id);
    const latestAlloc = queryOne('SELECT * FROM allocations WHERE exam_id = ? ORDER BY id DESC LIMIT 1', [id]);

    return {
        ...exam,
        selectedRooms,
        selectedStudents,
        latestAllocation: latestAlloc || null
    };
}

function addExamination(exam) {
    const id = exam.id || generateId('EXAM');
    runSql('INSERT OR REPLACE INTO examinations (id, code, name, exam_date, session, start_time, end_time, courses_included, status, exam_type, academic_year, semester, department, description, instructions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, exam.code || id, exam.name, exam.examDate, exam.session, exam.startTime || '', exam.endTime || '', exam.coursesIncluded || '', exam.status || 'Draft',
         exam.examType || 'Mid-Semester', exam.academicYear || '', exam.semester || '', exam.department || '', exam.description || '', exam.instructions || '']);

    if (Array.isArray(exam.selectedRooms)) {
        setExaminationRooms(id, exam.selectedRooms);
    }
    if (Array.isArray(exam.selectedStudents)) {
        setExaminationStudents(id, exam.selectedStudents);
    }

    logAudit('CREATE_EXAMINATION', '', '', `Created examination ${exam.name} (${id})`);
    return getExaminationById(id);
}

function findUserByEmail(email) {
    return queryOne('SELECT id, username, email, password_hash, role, name, created_at FROM users WHERE email = ?', [email]);
}

function updateExamination(id, exam) {
    const existing = queryOne('SELECT * FROM examinations WHERE id = ?', [id]);
    if (!existing) throw new Error('Examination not found: ' + id);

    const code = exam.code !== undefined ? exam.code : existing.code;
    const name = exam.name !== undefined ? exam.name : existing.name;
    const examDate = (exam.examDate !== undefined ? exam.examDate : exam.exam_date) ?? existing.exam_date;
    const session = exam.session !== undefined ? exam.session : existing.session;
    const startTime = (exam.startTime !== undefined ? exam.startTime : exam.start_time) ?? existing.start_time;
    const endTime = (exam.endTime !== undefined ? exam.endTime : exam.end_time) ?? existing.end_time;
    const coursesIncluded = exam.coursesIncluded !== undefined ? exam.coursesIncluded : existing.courses_included;
    const status = exam.status !== undefined ? exam.status : existing.status;
    const examType = (exam.examType !== undefined ? exam.examType : exam.exam_type) ?? existing.exam_type;
    const academicYear = (exam.academicYear !== undefined ? exam.academicYear : exam.academic_year) ?? existing.academic_year;
    const semester = exam.semester !== undefined ? exam.semester : existing.semester;
    const department = exam.department !== undefined ? exam.department : existing.department;
    const description = exam.description !== undefined ? exam.description : existing.description;
    const instructions = exam.instructions !== undefined ? exam.instructions : existing.instructions;

    runSql('UPDATE examinations SET code = ?, name = ?, exam_date = ?, session = ?, start_time = ?, end_time = ?, courses_included = ?, status = ?, exam_type = ?, academic_year = ?, semester = ?, department = ?, description = ?, instructions = ? WHERE id = ?',
        [code, name, examDate, session, startTime || '', endTime || '', coursesIncluded || '', status || 'Draft',
         examType || 'Mid-Semester', academicYear || '', semester || '', department || '', description || '', instructions || '', id]);

    if (Array.isArray(exam.selectedRooms)) {
        setExaminationRooms(id, exam.selectedRooms);
    }
    if (Array.isArray(exam.selectedStudents)) {
        setExaminationStudents(id, exam.selectedStudents);
    }

    logAudit('UPDATE_EXAMINATION', '', '', `Updated examination ${name} (${id})`);
    return getExaminationById(id);
}

function deleteExamination(id) {
    runSql('DELETE FROM examination_rooms WHERE exam_id = ?', [id]);
    runSql('DELETE FROM examination_students WHERE exam_id = ?', [id]);
    runSql('DELETE FROM allocation_assignments WHERE exam_id = ?', [id]);
    runSql('DELETE FROM allocations WHERE exam_id = ?', [id]);
    runSql('DELETE FROM attendance WHERE exam_id = ?', [id]);
    runSql('DELETE FROM examinations WHERE id = ?', [id]);
    logAudit('DELETE_EXAMINATION', '', '', `Deleted examination ${id}`);
    return { success: true };
}

function checkExaminationDeletionRisk(id) {
    const allocCount = queryOne('SELECT COUNT(*) as count FROM allocations WHERE exam_id = ?', [id]);
    const attendCount = queryOne("SELECT COUNT(*) as count FROM attendance WHERE exam_id = ? AND status != 'Not Marked'", [id]);
    const exam = queryOne('SELECT status FROM examinations WHERE id = ?', [id]);
    return {
        hasAllocations: allocCount && allocCount.count > 0,
        hasAttendance: attendCount && attendCount.count > 0,
        isPublished: exam && exam.status === 'Published',
        allocCount: allocCount ? allocCount.count : 0,
        attendCount: attendCount ? attendCount.count : 0
    };
}

function setExaminationRooms(examId, roomIds) {
    db.run('DELETE FROM examination_rooms WHERE exam_id = ?', [examId]);
    const stmt = db.prepare('INSERT INTO examination_rooms (exam_id, room_id) VALUES (?, ?)');
    for (const rid of roomIds) {
        stmt.bind([examId, rid]);
        stmt.step();
        stmt.reset();
    }
    stmt.free();
    saveToDisk();
}

function setExaminationStudents(examId, studentIds) {
    db.run('DELETE FROM examination_students WHERE exam_id = ?', [examId]);
    const stmt = db.prepare('INSERT INTO examination_students (exam_id, student_id) VALUES (?, ?)');
    for (const sid of studentIds) {
        stmt.bind([examId, sid]);
        stmt.step();
        stmt.reset();
    }
    stmt.free();
    saveToDisk();
}

// Conflict Detection: check if any of roomIds are already allocated to another active exam at same date & session
function checkRoomConflicts(examId, examDate, session, roomIds = []) {
    if (!roomIds.length) return [];
    const placeholders = roomIds.map(() => '?').join(',');
    const sql = `
        SELECT e.id as conflictingExamId, e.name as conflictingExamName, e.code as conflictingExamCode, er.room_id as roomId, r.name as roomName
        FROM examinations e
        JOIN examination_rooms er ON e.id = er.exam_id
        JOIN rooms r ON er.room_id = r.id
        WHERE e.id != ?
          AND e.exam_date = ?
          AND e.session = ?
          AND e.status IN ('Generated', 'Published')
          AND er.room_id IN (${placeholders})
    `;
    const params = [examId || '', examDate, session, ...roomIds];
    return queryAll(sql, params);
}

// ========================
// Public Data API: Allocations & Assignments
// ========================
function saveExaminationAllocation(examId, totalPlaced, totalStudents, executionTimeMs, sortingPreference, assignments) {
    // Begin allocation save
    db.run('INSERT INTO allocations (exam_id, status, total_placed, total_students, execution_time_ms, sorting_preference) VALUES (?, ?, ?, ?, ?, ?)',
        [examId, 'Generated', totalPlaced, totalStudents, executionTimeMs, sortingPreference]);
    const allocIdResult = queryOne('SELECT last_insert_rowid() as id');
    const allocId = allocIdResult ? allocIdResult.id : 1;

    // Delete existing assignments for this exam
    db.run('DELETE FROM allocation_assignments WHERE exam_id = ?', [examId]);

    const stmt = db.prepare('INSERT INTO allocation_assignments (allocation_id, exam_id, student_id, room_id, seat_id, seat_row, seat_col, seat_idx, is_locked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const a of assignments) {
        stmt.bind([
            allocId,
            examId,
            a.studentId,
            a.roomId,
            a.seatId || '',
            a.seatRow !== undefined ? a.seatRow : a.row,
            a.seatCol !== undefined ? a.seatCol : a.col,
            a.seatIdx || 1,
            a.isLocked ? 1 : 0
        ]);
        stmt.step();
        stmt.reset();
    }
    stmt.free();

    // Update examination status
    db.run('UPDATE examinations SET status = "Generated" WHERE id = ?', [examId]);

    logAudit('GENERATE_ALLOCATION', '', '', `Generated seating allocation for exam ${examId}: ${totalPlaced}/${totalStudents} students placed`);
    saveToDisk();
    return allocId;
}

function getExaminationAllocation(examId) {
    const alloc = queryOne('SELECT * FROM allocations WHERE exam_id = ? ORDER BY id DESC LIMIT 1', [examId]);
    if (!alloc) return null;

    const assignments = queryAll(`
        SELECT aa.id, aa.allocation_id as allocationId, aa.exam_id as examId, aa.student_id as studentId,
               aa.room_id as roomId, aa.seat_id as seatId, aa.seat_row as seatRow, aa.seat_col as seatCol,
               aa.seat_idx as seatIdx, aa.is_locked as isLocked,
               s.name as studentName, s.roll_number as rollNumber, s.erp_id as erpId, s.course_id as courseId, s.email,
               r.name as roomName, r.building, r.building_id as buildingId, r.floor, r.rows, r.cols, r.bench_capacity as benchCapacity
        FROM allocation_assignments aa
        JOIN students s ON aa.student_id = s.id
        JOIN rooms r ON aa.room_id = r.id
        WHERE aa.allocation_id = ?
    `, [alloc.id]);

    return { ...alloc, assignments };
}

function getLatestAllocation() {
    const alloc = queryOne('SELECT * FROM allocations ORDER BY id DESC LIMIT 1');
    if (!alloc) return null;
    const assignments = queryAll(`
        SELECT aa.id, aa.student_id AS studentId, aa.room_id AS roomId, aa.seat_row AS seatRow,
               aa.seat_col AS seatCol, aa.seat_idx AS seatIdx, aa.seat_id AS seatId, aa.is_locked AS isLocked,
               ('R' || aa.seat_row || '-B' || aa.seat_col || '-S' || COALESCE(aa.seat_idx, 1)) AS seatCode,
               r.name AS roomName,
               s.name AS studentName, s.roll_number AS rollNumber, s.erp_id AS erpId, s.exam_id AS examId, s.course_id AS courseId
        FROM allocation_assignments aa
        LEFT JOIN students s ON aa.student_id = s.id
        LEFT JOIN rooms r ON aa.room_id = r.id
        WHERE aa.allocation_id = ?
    `, [alloc.id]);
    return { ...alloc, assignments };
}

function updateAssignmentSeat(assignmentId, newRoomId, newRow, newCol, newSeatIdx, newSeatId) {
    runSql('UPDATE allocation_assignments SET room_id = ?, seat_row = ?, seat_col = ?, seat_idx = ?, seat_id = ? WHERE id = ?',
        [newRoomId, newRow, newCol, newSeatIdx, newSeatId, assignmentId]);
    return queryOne('SELECT * FROM allocation_assignments WHERE id = ?', [assignmentId]);
}

function lockAssignment(assignmentId, isLocked) {
    runSql('UPDATE allocation_assignments SET is_locked = ? WHERE id = ?', [isLocked ? 1 : 0, assignmentId]);
    return queryOne('SELECT * FROM allocation_assignments WHERE id = ?', [assignmentId]);
}

function publishExamination(examId) {
    runSql('UPDATE examinations SET status = "Published", published_at = datetime("now") WHERE id = ?', [examId]);
    logAudit('PUBLISH_ALLOCATION', '', '', `Published seating plan for examination ${examId}`);
    return getExaminationById(examId);
}

function verifySeatingSlip(rawCode) {
    const input = (rawCode || '').trim();
    if (!input) {
        return { verified: false, error: 'Empty QR code or student identifier.' };
    }

    let parsedQr = null;
    let lookupStudentId = input;

    if (input.startsWith('UNIALIGN-VERIFY:')) {
        const parts = input.split(':');
        parsedQr = {
            studentId: parts[1] || '',
            erpId: parts[2] || '',
            seatCode: parts[3] || '',
            examDate: parts[4] || ''
        };
        lookupStudentId = parsedQr.studentId || parsedQr.erpId;
    }

    // Find student by id, erp_id, or roll_number
    const student = queryOne(
        `SELECT id, name, roll_number AS rollNumber, erp_id AS erpId, exam_id AS examId,
                course_id AS courseId, department, semester, year, section, email,
                is_eligible AS isEligible, status
         FROM students
         WHERE id = ? OR LOWER(erp_id) = LOWER(?) OR LOWER(roll_number) = LOWER(?)
         LIMIT 1`,
        [lookupStudentId, lookupStudentId, lookupStudentId]
    );

    if (!student) {
        return {
            verified: false,
            error: `No student found matching "${lookupStudentId}".`,
            qrData: parsedQr
        };
    }

    // Find latest allocation assignment for this student
    const assignment = queryOne(
        `SELECT aa.id AS assignmentId, aa.allocation_id AS allocationId, aa.exam_id AS examId,
                aa.room_id AS roomId, aa.seat_id AS seatId, aa.seat_row AS seatRow,
                aa.seat_col AS seatCol, aa.seat_idx AS seatIdx, aa.is_locked AS isLocked,
                r.name AS roomName, r.room_code AS roomCode, r.building, r.building_id AS buildingId,
                r.floor, r.rows, r.cols, r.bench_capacity AS benchCapacity,
                e.name AS examName, e.code AS examCode, e.exam_date AS examDate,
                e.session, e.start_time AS startTime, e.end_time AS endTime, e.status AS examStatus
         FROM allocation_assignments aa
         JOIN rooms r ON aa.room_id = r.id
         LEFT JOIN examinations e ON aa.exam_id = e.id
         WHERE aa.student_id = ?
         ORDER BY aa.allocation_id DESC
         LIMIT 1`,
        [student.id]
    );

    if (!assignment) {
        return {
            verified: false,
            unallocated: true,
            error: 'Student is registered but has no active seating allocation.',
            qrData: parsedQr,
            student,
            allocation: null,
            attendance: null
        };
    }

    const liveSeatCode = `R${assignment.seatRow}-B${assignment.seatCol}-S${assignment.seatIdx}`;
    const seatMismatch = !!(parsedQr && parsedQr.seatCode && parsedQr.seatCode !== liveSeatCode);

    // Fetch current attendance status
    const att = queryOne(
        `SELECT status, updated_at AS markedAt, marked_by AS markedBy, remarks
         FROM attendance
         WHERE exam_id = ? AND student_id = ?
         LIMIT 1`,
        [assignment.examId, student.id]
    );

    return {
        verified: !seatMismatch,
        seatMismatch,
        qrData: parsedQr,
        student,
        allocation: {
            ...assignment,
            seatCode: liveSeatCode,
            isLocked: !!assignment.isLocked
        },
        attendance: att || { status: 'Not Marked', markedAt: null, markedBy: null, remarks: '' }
    };
}

// ========================
// Public Data API: Authentication & Users
// ========================
function verifyUserPassword(identifier, password) {
    const key = (identifier || '').trim();
    if (!key || !password) return null;
    const user = queryOne('SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)', [key, key]);
    if (!user) return null;
    const inputHash = hashPassword(password);
    if (user.password_hash === inputHash) {
        const safeUser = {
            id: user.id,
            username: user.username,
            email: user.email,
            role: user.role,
            name: user.name,
            approval_status: user.approval_status || 'approved'
        };
        if (user.approval_status === 'pending') {
            runSql("UPDATE users SET last_login_request_at = datetime('now') WHERE id = ?", [user.id]);
            logAudit('LOGIN_APPROVAL_REQUESTED', user.id, user.email, `Custom account ${user.username} (${user.email}) requested login approval`);
            return { pendingApproval: true, user: safeUser };
        }
        if (user.approval_status === 'denied') {
            logAudit('LOGIN_DENIED_BLOCKED', user.id, user.email, `Denied account ${user.username} attempted login`);
            return { denied: true, user: safeUser };
        }
        return safeUser;
    }
    return null;
}

function getUserById(id) {
    return queryOne('SELECT id, username, email, role, name, approval_status, requested_role, approved_by, last_login_request_at, created_at FROM users WHERE id = ?', [id]);
}

function getUsers() {
    return queryAll('SELECT id, username, email, role, name, approval_status, requested_role, approved_by, last_login_request_at, created_at FROM users ORDER BY created_at DESC, name ASC');
}

function addUser(user) {
    const id = user.id || generateId('USR');
    const pwdHash = hashPassword(user.password || 'University@123');
    runSql("INSERT OR REPLACE INTO users (id, username, email, password_hash, role, name, approval_status, requested_role) VALUES (?, ?, ?, ?, ?, ?, 'approved', ?)",
        [id, user.username, user.email, pwdHash, user.role || 'invigilator', user.name, user.role || 'invigilator']);
    return queryOne('SELECT id, username, email, role, name, approval_status FROM users WHERE id = ?', [id]);
}

function signupUser(data) {
    if (!data.name || !data.email || !data.password) throw new Error('Name, email, and password are required');
    if (data.password !== data.confirmPassword) throw new Error('Passwords do not match');
    if (data.password.length < 4) throw new Error('Password must be at least 4 characters');

    const existing = queryOne('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [data.email]);
    if (existing) throw new Error('An account with this email already exists');

    const id = generateId('USR');
    const baseUsername = (data.username || data.email.split('@')[0]).toLowerCase().replace(/[^a-z0-9]/g, '');
    const usernameExists = queryOne('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [baseUsername]);
    const username = usernameExists ? `${baseUsername}${Math.floor(100 + Math.random() * 900)}` : baseUsername;
    const pwdHash = hashPassword(data.password);
    const reqRole = data.role || 'invigilator';

    runSql("INSERT INTO users (id, username, email, password_hash, role, name, approval_status, requested_role, last_login_request_at) VALUES (?, ?, ?, ?, 'invigilator', ?, 'pending', ?, datetime('now'))",
        [id, username, data.email, pwdHash, data.name, reqRole]);
    logAudit('SIGNUP_APPROVAL_REQUEST', id, data.email, `New custom account created (${username}) awaiting Super Admin approval`);
    return queryOne('SELECT id, username, email, role, name, approval_status, requested_role FROM users WHERE id = ?', [id]);
}

function getPendingAccessRequests() {
    return queryAll("SELECT id, username, email, role, name, approval_status, requested_role, last_login_request_at, created_at FROM users WHERE approval_status = 'pending' ORDER BY last_login_request_at DESC, created_at DESC");
}

function resolveAccessRequest(userId, decision, assignedRole, adminUser = {}) {
    const target = queryOne('SELECT * FROM users WHERE id = ?', [userId]);
    if (!target) throw new Error('User request not found');

    const validRoles = ['superadmin', 'pvc', 'dean', 'coe', 'invigilator'];
    const finalRole = validRoles.includes(assignedRole) ? assignedRole : (target.role || 'invigilator');
    const adminName = adminUser.username || adminUser.name || 'admin';
    const adminId = adminUser.id || '';
    const adminEmail = adminUser.email || '';

    if (decision === 'allow') {
        runSql("UPDATE users SET approval_status = 'approved', role = ?, approved_by = ? WHERE id = ?",
            [finalRole, adminName, userId]);
        logAudit('ACCESS_REQUEST_APPROVED', adminId, adminEmail,
            `Super Admin (${adminName}) APPROVED ${target.username} (${target.email}) with role: ${finalRole}`);
    } else if (decision === 'deny') {
        runSql("UPDATE users SET approval_status = 'denied', approved_by = ? WHERE id = ?",
            [adminName, userId]);
        logAudit('ACCESS_REQUEST_DENIED', adminId, adminEmail,
            `Super Admin (${adminName}) DENIED login access for ${target.username} (${target.email})`);
    } else {
        throw new Error('Decision must be "allow" or "deny"');
    }

    return getUserById(userId);
}

function updateUserPassword(userId, newPassword) {
    if (!newPassword || newPassword.length < 4) throw new Error('Password too short');
    const pwdHash = hashPassword(newPassword);
    runSql('UPDATE users SET password_hash = ? WHERE id = ?', [pwdHash, userId]);
    return { success: true };
}

// ========================
// Attendance Functions
// ========================
function getAttendance(examId, filters = {}) {
    let sql = `
        SELECT at.id, at.exam_id as examId, at.student_id as studentId, at.room_id as roomId,
               at.seat_code as seatCode, at.status, at.remarks, at.marked_by as markedBy,
               at.marked_by_email as markedByEmail, at.updated_at as updatedAt,
               s.name as studentName, s.roll_number as rollNumber, s.erp_id as erpId,
               s.course_id as courseId, s.department, s.semester,
               r.name as roomName, r.building, r.floor
        FROM attendance at
        JOIN students s ON at.student_id = s.id
        LEFT JOIN rooms r ON at.room_id = r.id
        WHERE at.exam_id = ?
    `;
    const params = [examId];

    if (filters.roomId) { sql += ' AND at.room_id = ?'; params.push(filters.roomId); }
    if (filters.status) { sql += ' AND at.status = ?'; params.push(filters.status); }
    if (filters.courseId) { sql += ' AND s.course_id = ?'; params.push(filters.courseId); }
    if (filters.search) {
        sql += ' AND (s.name LIKE ? OR s.erp_id LIKE ? OR s.roll_number LIKE ?)';
        const q = `%${filters.search}%`;
        params.push(q, q, q);
    }

    sql += ' ORDER BY s.name ASC';
    return queryAll(sql, params);
}

function markAttendance(examId, studentId, roomId, seatCode, status, remarks, markedBy, markedByEmail) {
    const allowed = ['Present', 'Absent', 'Late', 'Excused', 'Not Marked'];
    if (!allowed.includes(status)) throw new Error('Invalid attendance status');

    const existing = queryOne('SELECT id FROM attendance WHERE exam_id = ? AND student_id = ?', [examId, studentId]);
    if (existing) {
        runSql('UPDATE attendance SET room_id = ?, seat_code = ?, status = ?, remarks = ?, marked_by = ?, marked_by_email = ?, updated_at = datetime(\'now\') WHERE exam_id = ? AND student_id = ?',
            [roomId || '', seatCode || '', status, remarks || '', markedBy || '', markedByEmail || '', examId, studentId]);
    } else {
        runSql('INSERT INTO attendance (exam_id, student_id, room_id, seat_code, status, remarks, marked_by, marked_by_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [examId, studentId, roomId || '', seatCode || '', status, remarks || '', markedBy || '', markedByEmail || '']);
    }
    return queryOne('SELECT * FROM attendance WHERE exam_id = ? AND student_id = ?', [examId, studentId]);
}

function bulkMarkAttendance(examId, records, markedBy, markedByEmail) {
    for (const rec of records) {
        markAttendance(examId, rec.studentId, rec.roomId || '', rec.seatCode || '', rec.status, rec.remarks || '', markedBy, markedByEmail || '');
    }
    logAudit('BULK_MARK_ATTENDANCE', '', markedByEmail || '', `Bulk marked ${records.length} attendance records for exam ${examId}`);
    return { success: true, count: records.length };
}

function initAttendanceForExam(examId) {
    // Initialize Not Marked records for all allocated students in this exam
    const assignments = queryAll('SELECT DISTINCT student_id, room_id, seat_id FROM allocation_assignments WHERE exam_id = ?', [examId]);
    for (const a of assignments) {
        const existing = queryOne('SELECT id FROM attendance WHERE exam_id = ? AND student_id = ?', [examId, a.student_id]);
        if (!existing) {
            db.run("INSERT INTO attendance (exam_id, student_id, room_id, seat_code, status) VALUES (?, ?, ?, ?, 'Not Marked')",
                [examId, a.student_id, a.room_id, a.seat_id || '']);
        }
    }
    saveToDisk();
    return { initialized: assignments.length };
}

function getAttendanceSummary(examId, roomId) {
    let sql = 'SELECT status, COUNT(*) as count FROM attendance WHERE exam_id = ?';
    const params = [examId];
    if (roomId) { sql += ' AND room_id = ?'; params.push(roomId); }
    sql += ' GROUP BY status';
    const rows = queryAll(sql, params);

    const summary = { Present: 0, Absent: 0, Late: 0, Excused: 0, 'Not Marked': 0, total: 0 };
    for (const r of rows) { summary[r.status] = r.count; summary.total += r.count; }
    const presentCount = summary['Present'] + summary['Late'];
    summary.attendancePercent = summary.total > 0 ? Math.round((presentCount / summary.total) * 100) : 0;

    // Also count allocated students not yet in attendance table
    let allocCountQuery = 'SELECT COUNT(DISTINCT student_id) as count FROM allocation_assignments WHERE exam_id = ?';
    const aParams = [examId];
    if (roomId) { allocCountQuery += ' AND room_id = ?'; aParams.push(roomId); }
    const allocCount = queryOne(allocCountQuery, aParams);
    summary.totalAllocated = allocCount ? allocCount.count : 0;
    summary.notInRegister = Math.max(0, summary.totalAllocated - summary.total);

    return summary;
}

// ========================
// Public Data API: Audit Logs
// ========================
function logAudit(action, userId = '', userEmail = '', details = '') {
    try {
        db.run('INSERT INTO audit_logs (action, user_id, user_email, details) VALUES (?, ?, ?, ?)',
            [action, userId, userEmail, details]);
        saveToDisk();
    } catch (e) {
        console.warn('Audit logging failed:', e.message);
    }
}

function getAuditLogs(limit = 100) {
    return queryAll(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT ${parseInt(limit)}`);
}

// ========================
// Public Data API: Statistics
// ========================
function getComprehensiveStats(examId = null) {
    const studentsTotal = queryOne('SELECT COUNT(*) as count FROM students');
    const eligibleStudents = queryOne('SELECT COUNT(*) as count FROM students WHERE is_eligible = 1');
    const coursesCount = queryOne('SELECT COUNT(*) as count FROM courses');
    const buildingsCount = queryOne('SELECT COUNT(*) as count FROM buildings WHERE status = "active"');
    const roomsCount = queryOne('SELECT COUNT(*) as count FROM rooms WHERE is_active = 1');
    const totalCapacity = queryOne('SELECT SUM(total_capacity) as total FROM rooms WHERE is_active = 1');

    // Examination stats
    const totalExams = queryOne('SELECT COUNT(*) as count FROM examinations');
    const today = new Date().toISOString().split('T')[0];
    const upcomingExams = queryOne('SELECT COUNT(*) as count FROM examinations WHERE exam_date >= ? AND status NOT IN (\'Completed\', \'Cancelled\')', [today]);
    const completedExams = queryOne('SELECT COUNT(*) as count FROM examinations WHERE status = \'Completed\'');
    const allocatedStudents = queryOne('SELECT COUNT(DISTINCT student_id) as count FROM allocation_assignments');
    const studentsInExams = queryOne('SELECT COUNT(DISTINCT student_id) as count FROM examination_students');

    let examStats = null;
    if (examId) {
        const exam = getExaminationById(examId);
        const alloc = queryOne('SELECT * FROM allocations WHERE exam_id = ? ORDER BY id DESC LIMIT 1', [examId]);
        const attendanceSummary = getAttendanceSummary(examId, null);
        examStats = {
            exam,
            totalPlaced: alloc ? alloc.total_placed : 0,
            totalCandidates: exam ? exam.selectedStudents.length : 0,
            status: exam ? exam.status : 'None',
            attendance: attendanceSummary
        };
    }

    // Recent activity
    const recentActivity = queryAll('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 10');

    return {
        students: studentsTotal ? studentsTotal.count : 0,
        eligibleStudents: eligibleStudents ? eligibleStudents.count : 0,
        courses: coursesCount ? coursesCount.count : 0,
        buildings: buildingsCount ? buildingsCount.count : 0,
        rooms: roomsCount ? roomsCount.count : 0,
        totalCapacity: totalCapacity ? (totalCapacity.total || 0) : 0,
        totalExams: totalExams ? totalExams.count : 0,
        upcomingExams: upcomingExams ? upcomingExams.count : 0,
        completedExams: completedExams ? completedExams.count : 0,
        allocatedStudents: allocatedStudents ? allocatedStudents.count : 0,
        studentsInExams: studentsInExams ? studentsInExams.count : 0,
        unallocatedInExams: Math.max(0, (studentsInExams ? studentsInExams.count : 0) - (allocatedStudents ? allocatedStudents.count : 0)),
        recentActivity,
        examStats
    };
}

function getStats() {
    return getComprehensiveStats();
}

function closeDB() {
    if (db) {
        saveToDisk();
        db.close();
        db = null;
    }
}

module.exports = {
    initDB, closeDB,
    // Courses
    getCourses, addCourse, deleteCourse,
    // Students
    getStudents, getStudentById, addStudent, updateStudent, deleteStudent, bulkInsertStudents, clearStudents,
    // Buildings
    getBuildings, getBuildingById, addBuilding, updateBuilding, deleteBuilding,
    // Rooms & Seats
    getRooms, getRoomById, addRoom, updateRoom, deleteRoom, updateSeatProperties, setupMorningInfrastructure,
    // Examinations
    getExaminations, getExaminationById, addExamination, updateExamination, deleteExamination,
    checkExaminationDeletionRisk,
    setExaminationRooms, setExaminationStudents, checkRoomConflicts, publishExamination,
    // Allocations
    saveExaminationAllocation, getExaminationAllocation, getLatestAllocation, updateAssignmentSeat, lockAssignment, verifySeatingSlip,
    // Users & Auth
    verifyUserPassword, getUsers, getUserById, addUser, signupUser, updateUserPassword, findUserByEmail, hashPassword, resetToSevenPredefinedUsers, getPendingAccessRequests, resolveAccessRequest,
    // Attendance
    getAttendance, markAttendance, bulkMarkAttendance, initAttendanceForExam, getAttendanceSummary,
    // Audit & Stats
    logAudit, getAuditLogs, getStats, getComprehensiveStats
};
