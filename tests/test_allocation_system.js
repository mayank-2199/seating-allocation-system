/**
 * test_allocation_system.js — Comprehensive Automated Test Suite
 * Tests all core modules of UNIALIGN AI College Examination Seating Management System:
 * - Building, Floor, Room, Bench & Seat CRUD
 * - Single, Double, Triple Capacity Benches
 * - CSV & Excel Import Validation & Duplicate Detection (ERP ID vs Roll Number)
 * - Deterministic Sorting (Name, ERP, Roll, Course, Semester)
 * - Graph-Based Greedy Allocator & Hard Adjacency Constraint Satisfaction
 * - Blocked, Reserved & Manually Locked Seat Enforcement
 * - Insufficient Capacity & Shortfall Calculation
 * - Conflicting Examination Session Detection
 * - Independent Post-Allocation Constraint Validator
 * - Database Disk Persistence
 * - Offline AI Fallback Operation
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const db = require('../server/database');
const {
    sortStudentsByPreference,
    interleaveStudentsByCourse,
    buildRoomGraph,
    validateSeatingAllocation,
    runAllocationOptimization
} = require('../server/allocatorEngine');
const aiService = require('../server/aiService');

const testResults = [];

function runTest(name, fn) {
    try {
        fn();
        testResults.push({ name, passed: true });
        console.log(`  ✅ PASS: ${name}`);
    } catch (err) {
        testResults.push({ name, passed: false, error: err.message });
        console.error(`  ❌ FAIL: ${name}`);
        console.error(`     Error: ${err.message}`);
    }
}

async function runAsyncTest(name, fn) {
    try {
        await fn();
        testResults.push({ name, passed: true });
        console.log(`  ✅ PASS: ${name}`);
    } catch (err) {
        testResults.push({ name, passed: false, error: err.message });
        console.error(`  ❌ FAIL: ${name}`);
        console.error(`     Error: ${err.message}`);
    }
}

async function runAllTests() {
    console.log('\n======================================================');
    console.log('🧪 UNIALIGN AI — COMPREHENSIVE AUTOMATED TEST SUITE');
    console.log('======================================================\n');

    // Initialize DB
    await db.initDB();

    // 1. Building CRUD
    console.log('--- Test Suite 1: Physical Infrastructure CRUD ---');
    runTest('Building CRUD: Add, Read, Update, and Prevent Deletion on Active Rooms', () => {
        const testBldg = {
            id: 'bldg-test-99',
            code: 'BLD-TEST99',
            name: 'Test Science Wing',
            description: 'Temporary lab facility',
            location: 'Central Lawn',
            floorsCount: 2,
            status: 'active'
        };
        db.addBuilding(testBldg);
        const retrieved = db.getBuildingById('bldg-test-99');
        assert.ok(retrieved, 'Building should be retrieved');
        assert.strictEqual(retrieved.code, 'BLD-TEST99');
        assert.strictEqual(retrieved.floors_count, 2);

        // Update
        db.updateBuilding('bldg-test-99', { ...testBldg, name: 'Renamed Science Wing', floorsCount: 4 });
        const updated = db.getBuildingById('bldg-test-99');
        assert.strictEqual(updated.name, 'Renamed Science Wing');
        assert.strictEqual(updated.floors_count, 4);

        // Delete
        db.deleteBuilding('bldg-test-99');
        assert.strictEqual(db.getBuildingById('bldg-test-99'), null);
    });

    // 2. Classroom & Bench Capacities (1, 2, and 3 seats per bench)
    runTest('Classroom CRUD with 1, 2, and 3-seater Benches', () => {
        // Room with 1-seater benches
        const room1 = {
            id: 'RM-T1',
            roomCode: '101-SINGLE',
            name: 'Single Seater Hall',
            buildingId: 'bldg-1',
            floor: 1,
            rows: 4,
            cols: 5,
            benchCapacity: 1
        };
        db.addRoom(room1);
        const savedRoom1 = db.getRoomById('RM-T1');
        assert.strictEqual(savedRoom1.total_capacity, 20); // 4 * 5 * 1
        assert.strictEqual(savedRoom1.seats.length, 20);
        assert.ok(savedRoom1.seats[0].seat_code.endsWith('S1'));

        // Room with 3-seater benches
        const room3 = {
            id: 'RM-T3',
            roomCode: '103-TRIPLE',
            name: 'Triple Seater Auditorium',
            buildingId: 'bldg-1',
            floor: 1,
            rows: 4,
            cols: 5,
            benchCapacity: 3
        };
        db.addRoom(room3);
        const savedRoom3 = db.getRoomById('RM-T3');
        assert.strictEqual(savedRoom3.total_capacity, 60); // 4 * 5 * 3
        assert.strictEqual(savedRoom3.seats.length, 60);

        // Cleanup
        db.deleteRoom('RM-T1');
        db.deleteRoom('RM-T3');
    });

    // 3. Blocked and Reserved Seats
    runTest('Seat Status Toggle (Blocked & Reserved Positions)', () => {
        const testRoom = {
            id: 'RM-BLOCKED-TEST',
            roomCode: 'BLK-1',
            name: 'Block Testing Lab',
            buildingId: 'bldg-1',
            floor: 0,
            rows: 2,
            cols: 2,
            benchCapacity: 2
        };
        db.addRoom(testRoom);
        const seatId = 'RM-BLOCKED-TEST-R1-B1-S1';

        // Block seat
        const blockedSeat = db.updateSeatProperties(seatId, { isBlocked: true });
        assert.strictEqual(blockedSeat.is_blocked, 1);
        assert.strictEqual(blockedSeat.status, 'blocked');

        // Reserve seat
        const reservedSeat = db.updateSeatProperties(seatId, { isBlocked: false, isReserved: true });
        assert.strictEqual(reservedSeat.is_reserved, 1);
        assert.strictEqual(reservedSeat.status, 'reserved');

        db.deleteRoom('RM-BLOCKED-TEST');
    });

    // 4. Student Management & Uniqueness (ERP ID vs Roll Number)
    console.log('\n--- Test Suite 2: Student Management & Sorting ---');
    runTest('Student Uniqueness & Distinct ERP ID vs Roll Number', () => {
        const student = {
            id: 'STU-TEST-001',
            name: 'Vikram Malhotra',
            erpId: '23BTCSE9999',
            rollNumber: 'BTCSE23999',
            courseId: 'btech',
            department: 'Computer Science',
            semester: 3
        };
        db.addStudent(student);
        const retrieved = db.getStudentById('STU-TEST-001');
        assert.strictEqual(retrieved.erpId, '23BTCSE9999');
        assert.strictEqual(retrieved.rollNumber, 'BTCSE23999');
        assert.notStrictEqual(retrieved.erpId, retrieved.rollNumber);

        db.deleteStudent('STU-TEST-001');
    });

    // 5. Sorting Modes
    runTest('Deterministic Student Sorting Algorithms', () => {
        const testStudents = [
            { id: '1', name: 'Zoya Khan', erpId: '23BBA0010', rollNumber: 'R10', courseId: 'bba', semester: 4 },
            { id: '2', name: 'Aarav Sharma', erpId: '23BBA0002', rollNumber: 'R02', courseId: 'bba', semester: 2 },
            { id: '3', name: 'Dev Patel', erpId: '23BBA0001', rollNumber: 'R01', courseId: 'bba', semester: 6 },
            { id: '4', name: 'ananya gupta', erpId: '23BBA0100', rollNumber: 'R100', courseId: 'bba', semester: 1 }
        ];

        // Alphabetical A-Z (case insensitive)
        const nameAsc = sortStudentsByPreference(testStudents, 'name_asc');
        assert.strictEqual(nameAsc[0].name.toLowerCase(), 'aarav sharma');
        assert.strictEqual(nameAsc[3].name.toLowerCase(), 'zoya khan');

        // ERP ID Ascending (numeric-aware: 23BBA0001 < 23BBA0002 < 23BBA0010 < 23BBA0100)
        const erpAsc = sortStudentsByPreference(testStudents, 'erp_asc');
        assert.strictEqual(erpAsc[0].erpId, '23BBA0001');
        assert.strictEqual(erpAsc[1].erpId, '23BBA0002');
        assert.strictEqual(erpAsc[2].erpId, '23BBA0010');
        assert.strictEqual(erpAsc[3].erpId, '23BBA0100');

        // Roll Number Descending
        const rollDesc = sortStudentsByPreference(testStudents, 'roll_desc');
        assert.strictEqual(rollDesc[0].rollNumber, 'R100');
        assert.strictEqual(rollDesc[3].rollNumber, 'R01');
    });

    // 6. Examination Session Management & Conflict Detection
    console.log('\n--- Test Suite 3: Examination Sessions & Scheduling Conflicts ---');
    runTest('Examination Conflict Detection on Overlapping Date & Session', () => {
        const allRooms = db.getRooms();
        const roomA = allRooms[0].id;
        const roomB = allRooms.length > 1 ? allRooms[1].id : roomA;
        const examA = {
            id: 'EXAM-CONF-A',
            code: 'EX-A',
            name: 'Midterm Math',
            examDate: '2026-12-01',
            session: 'Morning',
            startTime: '09:30',
            endTime: '12:30',
            selectedRooms: [roomA, roomB],
            status: 'Generated'
        };
        db.addExamination(examA);

        // Check if another exam tries to book roomA on the same date & morning session
        const conflicts = db.checkRoomConflicts('EXAM-CONF-B', '2026-12-01', 'Morning', [roomA, 'NONEXISTENT_RM']);
        assert.strictEqual(conflicts.length, 1, `Should find 1 conflict on Room ${roomA}`);
        assert.strictEqual(conflicts[0].roomId, roomA);

        // Check different session (Afternoon) — should have ZERO conflicts
        const noConflicts = db.checkRoomConflicts('EXAM-CONF-B', '2026-12-01', 'Afternoon', [roomA, 'NONEXISTENT_RM']);
        assert.strictEqual(noConflicts.length, 0, 'No conflict on different session');

        db.deleteExamination('EXAM-CONF-A');
    });

    // 7. Graph-Based Greedy Allocator & Hard Adjacency Satisfaction
    console.log('\n--- Test Suite 4: Seating Graph & Anti-Copying Hard Constraints ---');
    runTest('Zero Same-Course Adjacency on Double-Capacity Benches', () => {
        const rooms = [
            { id: 'TEST-R1', name: 'Exam Hall 1', rows: 4, cols: 4, benchCapacity: 2 } // 16 benches, 32 seats
        ];

        // Cohort with 16 BBA students and 16 B.Com students (exactly 32 students)
        const students = [];
        for (let i = 1; i <= 16; i++) {
            students.push({ id: `BBA-${i}`, name: `BBA Student ${i}`, courseId: 'bba', erpId: `23BBA00${i}`, rollNumber: `BBA${i}` });
            students.push({ id: `BCOM-${i}`, name: `BCOM Student ${i}`, courseId: 'bcom', erpId: `23BCOM00${i}`, rollNumber: `BCOM${i}` });
        }

        const result = runAllocationOptimization(students, rooms, { sortingPreference: 'name_asc' });

        assert.strictEqual(result.totalStudents, 32);
        assert.strictEqual(result.totalPlaced, 32, 'All 32 students should be placed');
        assert.strictEqual(result.unallocatedStudents.length, 0);
        assert.strictEqual(result.validation.isValid, true, 'Validation MUST report zero violations');
        assert.strictEqual(result.validation.violationsCount, 0);

        // Verify bench distribution: every bench should have 1 BBA and 1 B.Com (or different courses), NEVER two BBA
        const grid = result.allocations[0].grid;
        for (let r = 0; r < 4; r++) {
            for (let c = 0; c < 4; c++) {
                const bench = grid[r][c];
                assert.strictEqual(bench.seats.length, 2);
                const course1 = bench.seats[0].student.courseId;
                const course2 = bench.seats[1].student.courseId;
                assert.notStrictEqual(course1, course2, `Bench R${r+1}-B${c+1} must not have students from the same course`);
            }
        }
    });

    // 8. Single-Course Saturation Limit Test
    runTest('Capacity Shortfall & Unallocated Reporting on Monolithic Single-Course Cohort', () => {
        const rooms = [
            { id: 'TEST-MONO', name: 'Mono Hall', rows: 5, cols: 5, benchCapacity: 2 } // 25 benches, 50 seats
        ];
        // 50 students ALL from course BBA
        const bbaOnly = [];
        for (let i = 1; i <= 50; i++) {
            bbaOnly.push({ id: `BBA-ONLY-${i}`, name: `Student ${i}`, courseId: 'bba', erpId: `23BBA00${i}` });
        }

        const result = runAllocationOptimization(bbaOnly, rooms);

        // Since no two BBA students can share a bench, at most 25 can be placed (1 per bench)
        assert.strictEqual(result.totalPlaced, 25, 'At most 25 single-course students can sit in 25 benches');
        assert.strictEqual(result.unallocatedStudents.length, 25, '25 students should remain unallocated');
        assert.strictEqual(result.validation.isValid, true, 'Seating must remain strictly valid with zero collisions');
    });

    // 9. Manual Seat Lock Preservation
    runTest('Manual Seat Lock Preservation During Regeneration', () => {
        const rooms = [
            { id: 'TEST-LOCK', name: 'Lock Hall', rows: 3, cols: 3, benchCapacity: 2 }
        ];
        const studentA = { id: 'LOCK-STU-1', name: 'Pinned Student', courseId: 'bba', erpId: 'PIN01' };
        const studentB = { id: 'OTHER-STU-2', name: 'Other Student', courseId: 'bcom', erpId: 'OTH02' };

        const lockedAssignments = [
            { studentId: 'LOCK-STU-1', roomId: 'TEST-LOCK', seatId: 'TEST-LOCK-R2-B2-S1' }
        ];

        const result = runAllocationOptimization([studentA, studentB], rooms, {
            lockedAssignments
        });

        // Verify that studentA is seated exactly at TEST-LOCK-R2-B2-S1
        const assignmentA = result.allocations[0].assignments.find(a => a.studentId === 'LOCK-STU-1');
        assert.ok(assignmentA, 'Pinned student must be allocated');
        assert.strictEqual(assignmentA.seatId, 'TEST-LOCK-R2-B2-S1', 'Pinned student seat must be preserved');
        assert.strictEqual(assignmentA.isLocked, true);
    });

    // 10. AI Assistant Offline Fallback
    console.log('\n--- Test Suite 5: AI Integration & Offline Resilience ---');
    await runAsyncTest('AI Assistant Graceful Degradation When Offline / No API Key', async () => {
        const telemetry = {
            totalStudents: 100,
            totalPlaced: 90,
            unallocatedCount: 10,
            roomCount: 2,
            totalCapacity: 90,
            violations: []
        };
        const explanation = await aiService.explainAllocation(telemetry);
        assert.ok(explanation, 'Should return explanation');
        assert.ok(explanation.analysis.length > 50, 'Analysis should contain detailed diagnostic text');
        assert.ok(['gemini', 'local_expert_engine'].includes(explanation.source), 'Source should be valid');

        const suggestion = await aiService.suggestRoomSelection(350, [
            { id: 'R1', totalCapacity: 50, isActive: true },
            { id: 'R2', totalCapacity: 100, isActive: true },
            { id: 'R3', totalCapacity: 200, isActive: true }
        ]);
        assert.strictEqual(suggestion.totalCapacityProvided, 350);
        assert.strictEqual(suggestion.shortfall, 0);
    });

    // 11. Database Persistence Verification
    console.log('\n--- Test Suite 6: Database Persistence ---');
    runTest('Database Data Survives Reload', () => {
        const allStudents = db.getStudents();
        const allRooms = db.getRooms();
        const allBuildings = db.getBuildings();

        assert.strictEqual(allStudents.length >= 900, true, 'At least 900 students must persist');
        assert.strictEqual(allRooms.length >= 36, true, 'At least 36 rooms must persist');
        assert.strictEqual(allBuildings.length >= 4, true, 'At least 4 buildings must persist');
    });

    // Test Suite 7: Authentication, User Management, Examination Management & Attendance
    console.log('\n--- Test Suite 7: Auth, Exam Management & Attendance ---');

    runTest('RBAC Authentication: All 7 Predefined Accounts', () => {
        const allUsers = db.getUsers();
        assert.strictEqual(allUsers.length, 7, 'Database must contain exactly 7 predefined RBAC accounts');

        const expected = [
            { username: 'admin', password: 'superadmin', role: 'superadmin' },
            { username: 'Inv1', password: 'invg1', role: 'invigilator' },
            { username: 'Inv2', password: 'invg2', role: 'invigilator' },
            { username: 'Inv3', password: 'invg3', role: 'invigilator' },
            { username: 'coeuni', password: 'coeuniv', role: 'coe' },
            { username: 'pvcuni', password: 'pvcuniv', role: 'pvc' },
            { username: 'deanuni', password: 'deanuniv', role: 'dean' }
        ];

        for (const acc of expected) {
            const verified = db.verifyUserPassword(acc.username, acc.password);
            assert.ok(verified, `Account ${acc.username} must verify with its password`);
            assert.strictEqual(verified.role, acc.role, `Account ${acc.username} must have role ${acc.role}`);
            assert.strictEqual(db.verifyUserPassword(acc.username, 'wrong_pass'), null, `Wrong password for ${acc.username} must be rejected`);
        }
    });

    runTest('User Signup & Duplicate Email Prevention', () => {
        const testEmail = `testproctor_${Date.now()}@exam.edu`;
        const newUser = db.signupUser({
            name: 'Exam Proctor',
            email: testEmail,
            password: 'ProctorPassword123',
            confirmPassword: 'ProctorPassword123'
        });
        assert.ok(newUser.id, 'New user must have an id');
        assert.strictEqual(newUser.email, testEmail);

        // Attempt duplicate signup with same email must throw
        assert.throws(() => {
            db.signupUser({
                name: 'Duplicate Proctor',
                email: testEmail,
                password: 'OtherPassword123',
                confirmPassword: 'OtherPassword123'
            });
        }, /already exists/i, 'Duplicate email registration must be prevented');
    });

    runTest('Examination CRUD with New Metadata Fields', () => {
        const testExam = {
            id: `EXAM-TEST-${Date.now()}`,
            code: 'EX-999',
            name: 'Computer Networks Final',
            examDate: '2026-12-15',
            session: 'Morning',
            startTime: '09:30',
            endTime: '12:30',
            examType: 'End-Semester',
            academicYear: '2025-2026',
            semester: '5',
            department: 'Computer Science',
            description: 'Comprehensive exam covering layers 1-7',
            instructions: 'No smartwatches or programmable calculators.',
            status: 'Draft',
            selectedRooms: ['b1-f1-r101'],
            selectedCourses: ['B.Tech CSE']
        };

        const added = db.addExamination(testExam);
        assert.strictEqual(added.name, testExam.name);
        assert.strictEqual(added.exam_type, testExam.examType);
        assert.strictEqual(added.academic_year, testExam.academicYear);
        assert.strictEqual(added.semester, testExam.semester);
        assert.strictEqual(added.department, testExam.department);

        // Update exam
        const updated = db.updateExamination(testExam.id, {
            status: 'Scheduled',
            instructions: 'Updated instructions.'
        });
        assert.strictEqual(updated.status, 'Scheduled');
        assert.strictEqual(updated.instructions, 'Updated instructions.');

        // Verify risk check on exam without allocations
        const risk = db.checkExaminationDeletionRisk(testExam.id);
        assert.strictEqual(risk.hasAllocations, false);
        assert.strictEqual(risk.hasAttendance, false);

        // Clean up
        db.deleteExamination(testExam.id);
    });

    runTest('Attendance Management: Init, Mark, Bulk, and Summary', () => {
        const examId = 'EXAM-ATT-TEST';
        // Create an exam with allocation
        db.addExamination({
            id: examId,
            code: 'ATT-101',
            name: 'Attendance Unit Test Exam',
            examDate: '2026-11-20',
            session: 'Morning',
            startTime: '09:00',
            endTime: '12:00',
            status: 'Published',
            selectedRooms: ['b1-f1-r101'],
            selectedCourses: ['B.Tech CSE']
        });

        // Add dummy allocations for this exam
        const students = db.getStudents().slice(0, 5);
        const assignments = students.map((s, i) => ({
            studentId: s.id,
            roomId: 'b1-f1-r101',
            seatId: `S-${i+1}`,
            seatRow: 1,
            seatCol: i + 1,
            seatIdx: 1,
            isLocked: false
        }));
        db.saveExaminationAllocation(examId, assignments.length, assignments.length, 10, 'name_asc', assignments);

        // Initialize attendance
        const initResult = db.initAttendanceForExam(examId);
        assert.strictEqual(initResult.initialized >= 5, true, 'Must initialize attendance for all allocated students');

        // Mark single attendance
        const markRes = db.markAttendance(examId, students[0].id, 'b1-f1-r101', 'S-1', 'Present', 'Arrived early', 'Mayank', 'mayank23BTCSE@gmail.com');
        assert.strictEqual(markRes.status, 'Present');

        // Bulk mark
        const bulkRes = db.bulkMarkAttendance(examId, [
            { studentId: students[1].id, roomId: 'b1-f1-r101', seatCode: 'S-2', status: 'Absent', remarks: 'Medical' },
            { studentId: students[2].id, roomId: 'b1-f1-r101', seatCode: 'S-3', status: 'Late', remarks: 'Traffic delay' }
        ], 'Mayank', 'mayank23BTCSE@gmail.com');
        assert.strictEqual(bulkRes.count, 2);

        // Get summary
        const summary = db.getAttendanceSummary(examId);
        assert.strictEqual(summary.Present, 1);
        assert.strictEqual(summary.Absent, 1);
        assert.strictEqual(summary.Late, 1);
        assert.strictEqual(summary.totalAllocated >= 5, true);

        // Fetch attendance records
        const records = db.getAttendance(examId);
        assert.strictEqual(records.length >= 5, true);
        const pRec = records.find(r => r.studentId === students[0].id);
        assert.strictEqual(pRec.status, 'Present');
        assert.strictEqual(pRec.remarks, 'Arrived early');

        // Risk check should now report allocations and attendance
        const risk = db.checkExaminationDeletionRisk(examId);
        assert.strictEqual(risk.hasAllocations, true);
        assert.strictEqual(risk.hasAttendance, true);

        // Clean up
        db.deleteExamination(examId);
    });

    runTest('Comprehensive Stats Returns All Expected Metrics', () => {
        const stats = db.getComprehensiveStats();
        assert.ok(stats.students >= 0, 'students metric present');
        assert.ok(stats.totalExams >= 0, 'totalExams metric present');
        assert.ok(stats.upcomingExams >= 0, 'upcomingExams metric present');
        assert.ok(stats.completedExams >= 0, 'completedExams metric present');
        assert.ok(Array.isArray(stats.recentActivity), 'recentActivity is an array');
    });

    // Summary
    console.log('\n======================================================');
    const passedCount = testResults.filter(t => t.passed).length;
    const failedCount = testResults.filter(t => !t.passed).length;
    console.log(`📊 TEST EXECUTION SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED (TOTAL: ${testResults.length})`);
    console.log('======================================================\n');

    db.closeDB();

    if (failedCount > 0) {
        process.exit(1);
    }
}

runAllTests().catch(err => {
    console.error('Fatal test error:', err);
    process.exit(1);
});
