/**
 * allocator.js — Client-Side Graph-Based Greedy Examination Seating Allocator
 * Mirrors server/allocatorEngine.js for instant client-side preview & local optimization.
 */

export function naturalCompare(a, b) {
    return (a || '').toString().localeCompare((b || '').toString(), undefined, {
        numeric: true,
        sensitivity: 'base'
    });
}

export function sortStudentsByPreference(students, preference = 'name_asc') {
    const list = [...students];

    switch (preference) {
        case 'name_desc':
            list.sort((a, b) => naturalCompare(b.name, a.name));
            break;
        case 'erp_asc':
            list.sort((a, b) => naturalCompare(a.erpId || a.erp_id, b.erpId || b.erp_id));
            break;
        case 'erp_desc':
            list.sort((a, b) => naturalCompare(b.erpId || b.erp_id, a.erpId || a.erp_id));
            break;
        case 'roll_asc':
            list.sort((a, b) => naturalCompare(a.rollNumber || a.roll_number, b.rollNumber || b.roll_number));
            break;
        case 'roll_desc':
            list.sort((a, b) => naturalCompare(b.rollNumber || b.roll_number, a.rollNumber || a.roll_number));
            break;
        case 'course_group':
            list.sort((a, b) => {
                const cCmp = naturalCompare(a.courseId || a.examId, b.courseId || b.examId);
                return cCmp !== 0 ? cCmp : naturalCompare(a.name, b.name);
            });
            break;
        case 'semester':
            list.sort((a, b) => {
                const sCmp = (parseInt(a.semester) || 1) - (parseInt(b.semester) || 1);
                return sCmp !== 0 ? sCmp : naturalCompare(a.name, b.name);
            });
            break;
        case 'name_asc':
        default:
            list.sort((a, b) => naturalCompare(a.name, b.name));
            break;
    }

    return list;
}

export function interleaveStudentsByCourse(sortedStudents) {
    const courseBuckets = new Map();

    for (const student of sortedStudents) {
        const cId = (student.courseId || student.examId || 'general').toLowerCase();
        if (!courseBuckets.has(cId)) {
            courseBuckets.set(cId, []);
        }
        courseBuckets.get(cId).push(student);
    }

    const sortedCourses = Array.from(courseBuckets.keys()).sort((a, b) => {
        return courseBuckets.get(b).length - courseBuckets.get(a).length;
    });

    const interleaved = [];
    let hasMore = true;
    let round = 0;

    while (hasMore) {
        hasMore = false;
        for (const cId of sortedCourses) {
            const bucket = courseBuckets.get(cId);
            if (round < bucket.length) {
                interleaved.push(bucket[round]);
                hasMore = true;
            }
        }
        round++;
    }

    return interleaved;
}

export function buildRoomGraph(room) {
    const rows = room.rows || 5;
    const cols = room.cols || 5;
    const benchCapacity = room.benchCapacity || room.bench_capacity || 2;
    const aisleAfterCol = room.aisleAfterCol || room.aisle_after_col || 0;

    const nodes = new Map();
    const grid = [];

    for (let r = 1; r <= rows; r++) {
        grid[r] = [];
        for (let c = 1; c <= cols; c++) {
            grid[r][c] = [];
            const benchIdx = (r - 1) * cols + c;
            for (let s = 1; s <= benchCapacity; s++) {
                const seatCode = `R${r}-B${c}-S${s}`;
                const seatId = `${room.id}-${seatCode}`;
                const node = {
                    id: seatId,
                    roomId: room.id,
                    roomName: room.name,
                    row: r,
                    col: c,
                    benchIdx,
                    seatIdx: s,
                    seatCode,
                    isBlocked: false,
                    isReserved: false,
                    assignedStudent: null,
                    isLocked: false,
                    neighbors: []
                };
                nodes.set(seatId, node);
                grid[r][c][s] = node;
            }
        }
    }

    for (let r = 1; r <= rows; r++) {
        for (let c = 1; c <= cols; c++) {
            for (let s = 1; s <= benchCapacity; s++) {
                const currentNode = grid[r][c][s];

                // 1. Same bench adjacency
                for (let otherS = 1; otherS <= benchCapacity; otherS++) {
                    if (otherS !== s) {
                        currentNode.neighbors.push(grid[r][c][otherS].id);
                    }
                }

                // 2. Horizontal adjacency
                if (c > 1) {
                    const hasAisleLeft = (aisleAfterCol > 0 && (c - 1) === aisleAfterCol);
                    if (!hasAisleLeft) {
                        const leftBenchRightSeat = grid[r][c - 1][benchCapacity];
                        if (leftBenchRightSeat && s === 1) {
                            currentNode.neighbors.push(leftBenchRightSeat.id);
                        }
                    }
                }
                if (c < cols) {
                    const hasAisleRight = (aisleAfterCol > 0 && c === aisleAfterCol);
                    if (!hasAisleRight) {
                        const rightBenchLeftSeat = grid[r][c + 1][1];
                        if (rightBenchLeftSeat && s === benchCapacity) {
                            currentNode.neighbors.push(rightBenchLeftSeat.id);
                        }
                    }
                }

                // 3. Vertical adjacency
                if (r > 1) {
                    const frontSeat = grid[r - 1][c][s];
                    if (frontSeat) currentNode.neighbors.push(frontSeat.id);
                }
                if (r < rows) {
                    const backSeat = grid[r + 1][c][s];
                    if (backSeat) currentNode.neighbors.push(backSeat.id);
                }
            }
        }
    }

    if (Array.isArray(room.seats)) {
        for (const s of room.seats) {
            const node = nodes.get(s.id);
            if (node) {
                if (s.isBlocked || s.is_blocked) node.isBlocked = true;
                if (s.isReserved || s.is_reserved) node.isReserved = true;
            }
        }
    }

    return { room, nodes, grid, rows, cols, benchCapacity };
}

export function validateSeatingAllocation(allocationResult, roomGraphs) {
    const violations = [];
    const studentSeatMap = new Map();
    const assignedSeats = new Set();

    for (const alloc of allocationResult.allocations) {
        const roomGraph = roomGraphs.get(alloc.room.id);
        if (!roomGraph) continue;

        for (const assignment of alloc.assignments) {
            if (studentSeatMap.has(assignment.studentId)) {
                violations.push(`Student Duplicate: Student ${assignment.studentId} assigned to multiple seats`);
            }
            studentSeatMap.set(assignment.studentId, assignment.seatId || assignment.seatCode);

            const seatKey = `${alloc.room.id}:${assignment.seatId || assignment.seatCode}`;
            if (assignedSeats.has(seatKey)) {
                violations.push(`Seat Double-booking: Seat ${seatKey} is assigned multiple students`);
            }
            assignedSeats.add(seatKey);

            const node = roomGraph.nodes.get(assignment.seatId);
            if (node && node.isBlocked) {
                violations.push(`Blocked Seat Violation: Blocked seat ${assignment.seatId} in room ${alloc.room.name} was assigned`);
            }

            if (node) {
                const studentCourse = (assignment.courseId || assignment.examId || '').toLowerCase();
                for (const neighborId of node.neighbors) {
                    const neighborNode = roomGraph.nodes.get(neighborId);
                    if (neighborNode && neighborNode.assignedStudent) {
                        const neighborCourse = (neighborNode.assignedStudent.courseId || neighborNode.assignedStudent.examId || '').toLowerCase();
                        if (studentCourse && neighborCourse && studentCourse === neighborCourse) {
                            violations.push(
                                `Adjacency Violation in Room "${alloc.room.name}": Seat ${node.seatCode} (Student "${assignment.studentName || assignment.studentId}") is adjacent to Seat ${neighborNode.seatCode} (Student "${neighborNode.assignedStudent.name || neighborNode.assignedStudent.id}")`
                            );
                        }
                    }
                }
            }
        }
    }

    return {
        isValid: violations.length === 0,
        violationsCount: violations.length,
        violations
    };
}

export function runAllocationOptimization(students, rooms, options = {}) {
    const startTime = Date.now();
    const sortingPreference = options.sortingPreference || 'name_asc';
    const lockedAssignments = options.lockedAssignments || [];
    const maxRetries = options.maxRetries !== undefined ? options.maxRetries : 3;

    const eligibleStudents = students.filter(s => s.isEligible !== false && s.status !== 'inactive');
    const primarySorted = sortStudentsByPreference(eligibleStudents, sortingPreference);

    const candidateStrategies = [
        () => interleaveStudentsByCourse(primarySorted),
        () => primarySorted,
        () => [...interleaveStudentsByCourse(primarySorted)].reverse(),
        () => {
            const groups = {};
            primarySorted.forEach(s => {
                const c = s.courseId || s.examId || 'gen';
                groups[c] = groups[c] || [];
                groups[c].push(s);
            });
            return Object.values(groups).sort((a, b) => b.length - a.length).flat();
        }
    ];

    let bestResult = null;
    let bestPlacedCount = -1;

    for (let attempt = 0; attempt < Math.min(candidateStrategies.length, maxRetries + 1); attempt++) {
        const studentQueue = candidateStrategies[attempt]();
        const roomGraphs = new Map();
        for (const room of rooms) {
            roomGraphs.set(room.id, buildRoomGraph(room));
        }

        const lockedStudentIds = new Set();
        for (const lock of lockedAssignments) {
            const graph = roomGraphs.get(lock.roomId);
            if (graph && graph.nodes.has(lock.seatId)) {
                const node = graph.nodes.get(lock.seatId);
                const student = students.find(s => s.id === lock.studentId);
                if (student) {
                    node.assignedStudent = student;
                    node.isLocked = true;
                    lockedStudentIds.add(student.id);
                }
            }
        }

        const unplacedStudents = studentQueue.filter(s => !lockedStudentIds.has(s.id));
        const unallocated = [];

        for (const student of unplacedStudents) {
            const studentCourse = (student.courseId || student.examId || 'general').toLowerCase();
            let placed = false;

            for (const room of rooms) {
                const graph = roomGraphs.get(room.id);
                if (!graph) continue;

                for (let r = 1; r <= graph.rows; r++) {
                    for (let c = 1; c <= graph.cols; c++) {
                        for (let s = 1; s <= graph.benchCapacity; s++) {
                            const node = graph.grid[r][c][s];

                            if (node.assignedStudent !== null || node.isBlocked) {
                                continue;
                            }

                            let collision = false;
                            for (const neighborId of node.neighbors) {
                                const neighborNode = graph.nodes.get(neighborId);
                                if (neighborNode && neighborNode.assignedStudent) {
                                    const neighborCourse = (neighborNode.assignedStudent.courseId || neighborNode.assignedStudent.examId || 'general').toLowerCase();
                                    if (neighborCourse === studentCourse) {
                                        collision = true;
                                        break;
                                    }
                                }
                            }

                            if (!collision) {
                                node.assignedStudent = student;
                                placed = true;
                                break;
                            }
                        }
                        if (placed) break;
                    }
                    if (placed) break;
                }
                if (placed) break;
            }

            if (!placed) {
                unallocated.push(student);
            }
        }

        const allocations = [];
        let totalPlaced = 0;

        for (const room of rooms) {
            const graph = roomGraphs.get(room.id);
            const roomAssignments = [];
            const capacity = graph.rows * graph.cols * graph.benchCapacity;
            const visualGrid = Array(graph.rows).fill(null).map(() => Array(graph.cols).fill(null));

            for (let r = 1; r <= graph.rows; r++) {
                for (let c = 1; c <= graph.cols; c++) {
                    const benchSeats = [];
                    for (let s = 1; s <= graph.benchCapacity; s++) {
                        const node = graph.grid[r][c][s];
                        benchSeats.push({
                            seatId: node.id,
                            seatCode: node.seatCode,
                            seatIdx: s,
                            isBlocked: node.isBlocked,
                            isReserved: node.isReserved,
                            isLocked: node.isLocked,
                            student: node.assignedStudent ? {
                                id: node.assignedStudent.id,
                                name: node.assignedStudent.name,
                                rollNumber: node.assignedStudent.rollNumber || node.assignedStudent.roll_number,
                                erpId: node.assignedStudent.erpId || node.assignedStudent.erp_id,
                                courseId: node.assignedStudent.courseId || node.assignedStudent.examId,
                                department: node.assignedStudent.department,
                                semester: node.assignedStudent.semester
                            } : null
                        });

                        if (node.assignedStudent) {
                            roomAssignments.push({
                                studentId: node.assignedStudent.id,
                                studentName: node.assignedStudent.name,
                                rollNumber: node.assignedStudent.rollNumber || node.assignedStudent.roll_number,
                                erpId: node.assignedStudent.erpId || node.assignedStudent.erp_id,
                                courseId: node.assignedStudent.courseId || node.assignedStudent.examId,
                                roomId: room.id,
                                seatId: node.id,
                                seatCode: node.seatCode,
                                row: r,
                                col: c,
                                seatIdx: s,
                                isLocked: node.isLocked
                            });
                        }
                    }
                    visualGrid[r - 1][c - 1] = {
                        benchIdx: (r - 1) * graph.cols + c,
                        row: r,
                        col: c,
                        seats: benchSeats
                    };
                }
            }

            allocations.push({
                room,
                grid: visualGrid,
                assignments: roomAssignments,
                occupancy: Math.round((roomAssignments.length / capacity) * 100),
                capacity
            });
            totalPlaced += roomAssignments.length;
        }

        const candidateResult = {
            allocations,
            unallocatedStudents: unallocated,
            totalPlaced,
            totalStudents: eligibleStudents.length,
            executionTimeMs: Date.now() - startTime,
            sortingPreference,
            attempt
        };

        const validation = validateSeatingAllocation(candidateResult, roomGraphs);
        candidateResult.validation = validation;

        if (validation.isValid && totalPlaced === eligibleStudents.length) {
            bestResult = candidateResult;
            break;
        }

        if (validation.isValid && totalPlaced > bestPlacedCount) {
            bestPlacedCount = totalPlaced;
            bestResult = candidateResult;
        } else if (!bestResult) {
            bestResult = candidateResult;
        }
    }

    bestResult.executionTimeMs = Date.now() - startTime;
    return bestResult;
}
