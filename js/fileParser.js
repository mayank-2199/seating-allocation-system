/**
 * fileParser.js — High-Fidelity CSV, Excel (.xlsx, .xls) & JSON Parser with Row-Level Validation
 * Supports UNIALIGN AI Examination Seating Management System.
 */

/**
 * Split a single CSV line into fields, respecting quoted strings.
 */
function splitCSVLine(line) {
    const fields = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i++;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === ',' && !inQuotes) {
            fields.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    fields.push(current);
    return fields;
}

/**
 * Parse CSV text into an array of objects.
 */
function parseCSV(text) {
    const lines = text.trim().split(/\r?\n/);
    if (lines.length < 2) throw new Error('CSV must have at least a header row and one data row.');

    // Parse header row
    const headers = splitCSVLine(lines[0]).map(h => h.trim().toLowerCase().replace(/[\s_\-\.]+/g, ''));

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        const values = splitCSVLine(line);
        const obj = {};
        headers.forEach((header, idx) => {
            obj[header] = (values[idx] || '').trim();
        });
        rows.push(obj);
    }
    return rows;
}

/**
 * Normalize variations of column headers to standard canonical keys.
 */
function normalizeStudentField(key) {
    const k = (key || '').toLowerCase().replace(/[\s_\-\.]+/g, '');
    const map = {
        'name': 'name', 'fullname': 'name', 'studentname': 'name', 'student': 'name',
        'rollnumber': 'rollNumber', 'rollno': 'rollNumber', 'roll': 'rollNumber', 'rollnum': 'rollNumber',
        'erpid': 'erpId', 'erp': 'erpId', 'erpno': 'erpId', 'enrollmentno': 'erpId', 'enrollment': 'erpId',
        'examid': 'courseId', 'exam': 'courseId', 'courseid': 'courseId', 'course': 'courseId', 'coursename': 'courseId', 'programme': 'courseId',
        'department': 'department', 'dept': 'department', 'branch': 'branch',
        'semester': 'semester', 'sem': 'semester',
        'year': 'year',
        'section': 'section', 'sec': 'section',
        'email': 'email', 'emailid': 'email', 'emailaddress': 'email',
        'id': 'id', 'studentid': 'id', 'sid': 'id'
    };
    return map[k] || key;
}

function normalizeRoomField(key) {
    const k = (key || '').toLowerCase().replace(/[\s_\-\.]+/g, '');
    const map = {
        'name': 'name', 'roomname': 'name', 'room': 'name',
        'roomcode': 'roomCode', 'code': 'roomCode', 'roomno': 'roomCode', 'number': 'roomCode',
        'building': 'building', 'buildingname': 'building', 'bldg': 'building',
        'buildingid': 'buildingId',
        'floor': 'floor', 'floornumber': 'floor',
        'rows': 'rows', 'row': 'rows', 'numrows': 'rows',
        'cols': 'cols', 'columns': 'cols', 'col': 'cols', 'numcols': 'cols',
        'benchcapacity': 'benchCapacity', 'capacityperbench': 'benchCapacity', 'benchcap': 'benchCapacity',
        'id': 'id', 'roomid': 'id'
    };
    return map[k] || key;
}

/**
 * Validate and normalize student data rows with exact row-level error reporting.
 */
function validateStudents(rawRows) {
    const errors = [];
    const validStudents = [];
    const rejectedRows = [];
    const seenErpIds = new Set();
    const seenRollNumbers = new Set();
    const courseSet = new Set();

    if (!rawRows || rawRows.length === 0) {
        return { students: [], errors: ['No student records found in file.'], rejectedRows: [], courses: [] };
    }

    rawRows.forEach((row, idx) => {
        const rowNum = idx + 2; // header is row 1
        const normalized = {};
        Object.keys(row).forEach(key => {
            normalized[normalizeStudentField(key)] = (row[key] !== undefined && row[key] !== null) ? String(row[key]).trim() : '';
        });

        const name = normalized.name || '';
        const erpId = normalized.erpId || '';
        const rollNumber = normalized.rollNumber || '';
        const courseId = (normalized.courseId || 'general').toLowerCase().replace(/\s+/g, '_');

        // Validation Checks
        if (!name) {
            const err = `Row ${rowNum}: Missing student full name.`;
            errors.push(err);
            rejectedRows.push({ row: rowNum, error: err, data: row });
            return;
        }

        if (erpId && seenErpIds.has(erpId)) {
            const err = `Row ${rowNum}: Duplicate ERP ID "${erpId}" found in uploaded file.`;
            errors.push(err);
            rejectedRows.push({ row: rowNum, error: err, data: row });
            return;
        }

        if (rollNumber && seenRollNumbers.has(rollNumber)) {
            const err = `Row ${rowNum}: Duplicate Roll Number "${rollNumber}" found in uploaded file.`;
            errors.push(err);
            rejectedRows.push({ row: rowNum, error: err, data: row });
            return;
        }

        if (erpId) seenErpIds.add(erpId);
        if (rollNumber) seenRollNumbers.add(rollNumber);
        courseSet.add(courseId);

        const student = {
            id: normalized.id || `STU${1000 + idx}`,
            name,
            rollNumber: rollNumber || `ROLL${String(idx + 1).padStart(3, '0')}`,
            erpId: erpId || `ERP${String(idx + 1).padStart(4, '0')}`,
            courseId,
            examId: courseId, // backward-compatibility
            department: normalized.department || normalized.branch || 'General Studies',
            branch: normalized.branch || normalized.department || '',
            semester: parseInt(normalized.semester) || 1,
            year: parseInt(normalized.year) || Math.ceil((parseInt(normalized.semester) || 1) / 2),
            section: normalized.section || 'A',
            email: normalized.email || `${name.toLowerCase().replace(/[^a-z0-9]/g, '.')}@university.edu`,
            isEligible: true,
            status: 'active'
        };

        validStudents.push(student);
    });

    return {
        students: validStudents,
        errors,
        rejectedRows,
        courses: Array.from(courseSet)
    };
}

/**
 * Validate and normalize room data rows.
 */
function validateRooms(rawRows) {
    const errors = [];
    const validRooms = [];
    const rejectedRows = [];

    if (!rawRows || rawRows.length === 0) {
        return { rooms: [], errors: ['No room records found in file.'], rejectedRows: [] };
    }

    rawRows.forEach((row, idx) => {
        const rowNum = idx + 2;
        const normalized = {};
        Object.keys(row).forEach(key => {
            normalized[normalizeRoomField(key)] = (row[key] !== undefined && row[key] !== null) ? String(row[key]).trim() : '';
        });

        const name = normalized.name || `Room ${idx + 1}`;
        const roomCode = normalized.roomCode || normalized.id || `RM-${idx + 1}`;
        const rows = parseInt(normalized.rows);
        const cols = parseInt(normalized.cols);
        const benchCapacity = parseInt(normalized.benchCapacity) || 2;

        if (!rows || rows < 1 || rows > 30) {
            const err = `Row ${rowNum} ("${name}"): Invalid number of rows (must be 1-30).`;
            errors.push(err);
            rejectedRows.push({ row: rowNum, error: err, data: row });
            return;
        }

        if (!cols || cols < 1 || cols > 20) {
            const err = `Row ${rowNum} ("${name}"): Invalid number of columns (must be 1-20).`;
            errors.push(err);
            rejectedRows.push({ row: rowNum, error: err, data: row });
            return;
        }

        if (benchCapacity < 1 || benchCapacity > 3) {
            const err = `Row ${rowNum} ("${name}"): Seating capacity per bench must be 1, 2, or 3 students.`;
            errors.push(err);
            rejectedRows.push({ row: rowNum, error: err, data: row });
            return;
        }

        const totalCapacity = rows * cols * benchCapacity;

        validRooms.push({
            id: normalized.id || roomCode,
            roomCode,
            name,
            building: normalized.building || 'Main Building',
            buildingId: normalized.buildingId || 'bldg-1',
            floor: parseInt(normalized.floor) || 0,
            rows,
            cols,
            benchCapacity,
            totalCapacity,
            isActive: true
        });
    });

    return { rooms: validRooms, errors, rejectedRows };
}

/**
 * Main parser entry point: handles CSV, Excel (.xlsx/.xls), and JSON.
 */
export async function parseFile(file, dataType = 'students') {
    return new Promise((resolve) => {
        const ext = file.name.split('.').pop().toLowerCase();

        // Handle Excel (.xlsx, .xls)
        if (ext === 'xlsx' || ext === 'xls') {
            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    if (typeof XLSX === 'undefined') {
                        throw new Error('SheetJS library is not loaded. Please ensure internet access or script tags.');
                    }
                    const data = new Uint8Array(e.target.result);
                    const workbook = XLSX.read(data, { type: 'array' });
                    const firstSheetName = workbook.SheetNames[0];
                    const worksheet = workbook.Sheets[firstSheetName];
                    const rawRows = XLSX.utils.sheet_to_json(worksheet, { defval: '' });

                    if (dataType === 'rooms') {
                        const res = validateRooms(rawRows);
                        resolve({ data: res.rooms, errors: res.errors, rejectedRows: res.rejectedRows });
                    } else {
                        const res = validateStudents(rawRows);
                        resolve({ data: res.students, errors: res.errors, rejectedRows: res.rejectedRows, courses: res.courses });
                    }
                } catch (err) {
                    resolve({ data: [], errors: [`Excel Parse Error: ${err.message}`], rejectedRows: [] });
                }
            };
            reader.onerror = () => resolve({ data: [], errors: ['Failed to read Excel file.'], rejectedRows: [] });
            reader.readAsArrayBuffer(file);
            return;
        }

        // Handle CSV or JSON
        const textReader = new FileReader();
        textReader.onload = (e) => {
            try {
                const text = e.target.result;
                let rawRows;

                if (ext === 'json') {
                    const parsed = JSON.parse(text);
                    rawRows = Array.isArray(parsed) ? parsed : (parsed.students || parsed.rooms || parsed.data || [parsed]);
                } else if (ext === 'csv') {
                    rawRows = parseCSV(text);
                } else {
                    resolve({ data: [], errors: [`Unsupported file format .${ext}. Please use CSV or Excel (.xlsx).`], rejectedRows: [] });
                    return;
                }

                if (dataType === 'rooms') {
                    const res = validateRooms(rawRows);
                    resolve({ data: res.rooms, errors: res.errors, rejectedRows: res.rejectedRows });
                } else {
                    const res = validateStudents(rawRows);
                    resolve({ data: res.students, errors: res.errors, rejectedRows: res.rejectedRows, courses: res.courses });
                }
            } catch (err) {
                resolve({ data: [], errors: [`Failed to parse file: ${err.message}`], rejectedRows: [] });
            }
        };
        textReader.onerror = () => resolve({ data: [], errors: ['Failed to read file.'], rejectedRows: [] });
        textReader.readAsText(file);
    });
}

/**
 * Generate course metadata from unique course IDs
 */
export function generateCourseMetadata(courseIds) {
    const colorClasses = ['course-0badge', 'course-1badge', 'course-2badge', 'course-3badge'];
    return courseIds.map((id, idx) => ({
        id,
        name: id.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
        colorClass: colorClasses[idx % colorClasses.length],
        department: 'Academic Affairs',
        code: id.toUpperCase().replace(/_/g, '').substring(0, 6),
        count: 0
    }));
}

/**
 * Templates for Download
 */
export function getStudentTemplateCSV() {
    return `name,erpId,rollNumber,course,department,semester,year,section,email
Aarav Sharma,23BTCSE0101,BTCSE23001,B.Tech CSE,Computer Science & Engineering,3,2,A,aarav.sharma@university.edu
Ananya Patel,23BBA0102,BBA23001,BBA,Business Administration,3,2,A,ananya.patel@university.edu
Rohan Gupta,23BCOM0103,BCOM23001,B.Com,Commerce,3,2,B,rohan.gupta@university.edu
Ishaan Verma,23BCA0104,BCA23001,BCA,Computer Applications,3,2,A,ishaan.verma@university.edu`;
}

export function getRoomTemplateCSV() {
    return `name,roomCode,building,floor,rows,cols,benchCapacity
Main Exam Hall 101,101,Main Building,1,6,5,2
Computing Lab 204,204,SOEC Building,2,5,4,2
Lecture Theater A,LTA,SOMC Building,0,7,6,3`;
}
