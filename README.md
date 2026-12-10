# 🎓 UNIALIGN AI — Complete College Examination Seating & Invigilation Management System

> An enterprise-grade, role-based university examination seating allocation, invigilation, and QR verification platform powered by a **Graph-Based Greedy Constraint-Satisfaction Engine**, a persistent **Node.js + Express + SQLite** backend, a standalone mobile **Invigilator QR Slip Scanner**, and optional **Google Gemini AI** diagnostic intelligence.

---

## 📑 Table of Contents

- [1. Executive Overview](#1-executive-overview)
- [2. Complete Technology Stack & How It Works](#2-complete-technology-stack--how-it-works)
- [3. Project Folder Structure](#3-project-folder-structure)
- [4. Role-Based Access Control (RBAC) & Custom Account Approval](#4-role-based-access-control-rbac--custom-account-approval)
- [5. Morning Examination Infrastructure (69 Rooms / 3,612 Seats)](#5-morning-examination-infrastructure-69-rooms--3612-seats)
- [6. Student Cohort (3,500 Students, Course-Wise)](#6-student-cohort-3500-students-course-wise)
- [7. Core Features & Algorithms](#7-core-features--algorithms)
- [8. Standalone Invigilator QR Slip Scanner (`/scanner`)](#8-standalone-invigilator-qr-slip-scanner-scanner)
- [9. Database Schema & Persistence](#9-database-schema--persistence)
- [10. Installation, Configuration (`.env`) & Startup](#10-installation-configuration-env--startup)
- [11. Automated Test Suite (16/16 Passing)](#11-automated-test-suite-1616-passing)
- [12. Complete REST API Reference](#12-complete-rest-api-reference)

---

## 1. Executive Overview

**UNIALIGN AI** digitizes end-to-end university examination logistics—from campus infrastructure modeling and course-wise student management to anti-copying seating allocation, printable QR desk slips, live mobile verification, and attendance tracking.

### Key Problems Solved
1. **Zero Same-Course Adjacency (Anti-Copying):** Enforces a strict hard constraint so students from the same course never sit adjacent to one another on 1-, 2-, or 3-seater benches, rows, or columns.
2. **Scale & Speed:** Allocates **3,500 students** across **69 rooms (3,612 seats)** in **< 200 ms** with an independent 100% post-allocation validator.
3. **Strict Role-Based Security:** Enforces HMAC-SHA256 session tokens and role permissions across both the UI and REST API for **Super Admin, PVC, Dean, COE, and Invigilators**, plus live Super Admin approval popups for custom signups.
4. **Live Invigilation & Attendance:** Equips hall invigilators with a mobile-responsive camera QR scanner (`/scanner`) to verify slips, detect seat mismatches, and mark attendance in real time.

---

## 2. Complete Technology Stack & How It Works

| Layer | Technologies Used | How It Works in UniAlign |
| :--- | :--- | :--- |
| **Frontend Portal** | HTML5, CSS3 (Glassmorphism + `@media print`), Vanilla ES6+ Modules (`js/app.js`, `js/allocator.js`, `js/fileParser.js`) | Single-Page Application (SPA) served directly by Express on port `5000`. Dynamically adapts sidebar menus, dashboards, and action buttons based on the authenticated user's role. |
| **Data Visualization & Exports** | Chart.js, Lucide Icons, SheetJS (`xlsx`), jsPDF + AutoTable, `qrcode-generator` | Renders live occupancy/course charts, exports `.xlsx` & `.pdf` room plans and attendance registers, and generates scannable `UNIALIGN-VERIFY:...` QR codes on student slips. |
| **Mobile QR Scanner** | Standalone `scanner.html`, `html5-qrcode@2.3.8`, Web Audio API | Responsive mobile-first web app (`/scanner`) using rear-camera barcode decoding + manual/USB scanner input to verify slips via `GET /api/verify-slip` and mark attendance. |
| **Backend Server** | Node.js, Express `^4.21.0`, `cors ^2.8.5`, Native `.env` Parser | Unified HTTP + REST API server (`server/app.js`) with CORS preflight handling, static asset hosting, and role-protected API routes. |
| **Authentication & Security** | Node `crypto` (Salted SHA-256 + HMAC-SHA256 Tokens) | Passwords are stored as salted SHA-256 hashes. Login issues a 24-hour HMAC-signed Bearer token verified by `requireAuth` and `requireRoles(...)` middleware, with instant token revocation on logout. |
| **Allocation Engine** | Custom Graph-Based Greedy Constraint Solver (`server/allocatorEngine.js`) | Models every physical seat as a graph node with intra-bench and inter-bench edges, places students via multi-course interleaving and bounded retries, and validates 100% of placements. |
| **Database Layer** | SQLite via `sql.js ^1.11.0` (`server/unialign.db`) | In-memory SQLite engine with automatic disk persistence (`saveToDisk()`), schema migrations (`ensureColumn`), and atomic audit logging. |
| **AI Diagnostics** | Google Gemini REST API (`gemini-2.5-flash`) + Local Expert Rule Engine (`server/aiService.js`) | Explains constraint satisfaction and recommends room combinations using Gemini when `GEMINI_API_KEY` is provided, seamlessly falling back to a zero-dependency local engine offline. |
| **Testing** | Node.js `assert` Test Runner (`tests/test_allocation_system.js`) | 16 automated unit and integration tests covering infrastructure CRUD, sorting, conflicts, hard adjacency, RBAC auth, attendance, and persistence. |

---

## 3. Project Folder Structure

```text
seating-allocation-system/
├── index.html                   # Main SPA Portal (Login, Dashboards, Exams, 2D Plan, Reports)
├── scanner.html                 # Standalone Mobile Invigilator QR Slip Scanner Web App
├── style.css                    # Responsive Glassmorphic Theme + Multi-Page @media print Rules
├── package.json                 # Root npm scripts (start, dev, test)
├── .env / .env.example          # Environment config (PORT, GEMINI_API_KEY, GEMINI_MODEL)
├── vercel.json                  # Optional Vercel serverless routing configuration
├── api/
│   └── index.js                 # Serverless wrapper exporting server/app.js
├── js/
│   ├── app.js                   # SPA Router, RBAC UI Guard, Approval Popup, Print Chart & Reports
│   ├── allocator.js             # Client-side preview allocator
│   └── fileParser.js            # Excel (.xlsx) & CSV roster parser with row validation
├── server/
│   ├── app.js                   # Express server, HMAC session auth, RBAC middleware & REST API
│   ├── database.js              # SQLite persistence, migrations, 7 RBAC users, 3,500 students
│   ├── allocatorEngine.js       # Graph adjacency solver & independent 100% post-validator
│   ├── aiService.js             # Gemini AI integration + offline rule fallback
│   ├── unialign.db              # Persistent SQLite database file
│   └── package.json             # Backend dependencies (express, cors, sql.js)
└── tests/
    └── test_allocation_system.js # Comprehensive 16-test automated suite
```

---

## 4. Role-Based Access Control (RBAC) & Custom Account Approval

### 7 Predefined Accounts

| Role | Username | Password | Role Key | Access Scope |
| :--- | :--- | :--- | :--- | :--- |
| **Super Admin** | `admin` | `superadmin` | `superadmin` | **Full Unrestricted Access** — create, edit, and delete anything (buildings, rooms, exams, students, users, settings, audit logs) |
| **PVC** | `pvcuni` | `pvcuniv` | `pvc` | **Full Unrestricted Access** — identical to Super Admin |
| **Dean** | `deanuni` | `deanuniv` | `dean` | **Full Unrestricted Access** — identical to Super Admin |
| **COE** | `coeuni` | `coeuniv` | `coe` | **Exam Management** — create/edit/schedule/publish exams, run/reassign/lock allocations, export reports, manage attendance |
| **Invigilator 1** | `Inv1` | `invg1` | `invigilator` | **Restricted** — view assigned exams/instructions, rooms, seating plans, student lists, slips & mark attendance |
| **Invigilator 2** | `Inv2` | `invg2` | `invigilator` | **Restricted** (same as Invigilator 1) |
| **Invigilator 3** | `Inv3` | `invg3` | `invigilator` | **Restricted** (same as Invigilator 1) |

### Custom Signup & Super Admin Live Approval Popup
1. Any new custom account created via **Create Account** on the login page is stored with `approval_status = 'pending'`.
2. When that user attempts to sign in, the backend logs `LOGIN_APPROVAL_REQUESTED` and returns `403` (`pendingApproval: true`).
3. Logged-in **Super Admin / PVC / Dean** users automatically receive a **live popup modal** (`#access-request-modal`) displaying the applicant's Name, Username, Email, and Timestamp.
4. Super Admin can **Allow & Grant Role** (choosing `Invigilator`, `COE`, `Dean`, `PVC`, or `Super Admin`) or **Deny Access**. All decisions and assigned permissions are logged in the **Security Audit Trail** and visible in **System Settings → User Accounts**.

---

## 5. Morning Examination Infrastructure (69 Rooms / 3,612 Seats)

| Building | Code | Rooms | Floor Breakdown & Bench Layouts | Seating Capacity |
| :--- | :--- | :---: | :--- | :---: |
| **Building 1** | `BLD-1` | **26** | **GF:** 10 (5×5×2=50) • **FF:** 8 (7×4×2=56) • **SF:** 8 (6×5×2=60) | **1,428** |
| **Building 4 (CB)** | `BLD-4` | **5** | **FF:** 2 (7×6×2=84) • **SF:** 2 (7×6×2=84) • **TF:** 1 (7×5×3=105) | **441** |
| **Building 5** | `BLD-5` | **36** | **GF:** 11 (7×3×2=42) • **FF:** 10 (7×3×2=42) • **SF:** 3 (5×3×3=45) • **TF:** 12 (5×5×2=50) | **1,617** |
| **Building 10 (DBMCPS)** | `BLD-10` | **2** | **TF:** 2 (7×3×3=63) | **126** |
| **Total** | — | **69** | — | **3,612** |

* **Unrestricted Admin Control:** Super Admin, PVC, and Dean can edit or delete any building, classroom, or published examination without semester/allocation lockouts.

---

## 6. Student Cohort (3,500 Students, Course-Wise)

The system manages **3,500 students** distributed across **7 courses**, with clickable course-wise filter chips (`#course-summary-bar`), course dropdown counts, and **Group by Course** sorting:

| Course | Code | Department | Students |
| :--- | :--- | :--- | :---: |
| **B.Tech CSE** | `BTCSE` | Computer Science & Engineering | **700** |
| **BBA** | `BBA` | Business Administration | **500** |
| **B.Com** | `BCOM` | Commerce | **500** |
| **BCA** | `BCA` | Computer Applications | **500** |
| **B.Sc** | `BSC` | Applied Sciences | **450** |
| **MBA** | `MBA` | Management Studies | **450** |
| **MCA** | `MCA` | Computer Applications PG | **400** |
| **Total** | — | **7 Courses** | **3,500** |

---

## 7. Core Features & Algorithms

1. **Graph-Based Greedy Constraint Solver:**
   * Models intra-bench (`S1`–`S2`–`S3`) and inter-bench (horizontal across rows without aisle, vertical front-to-back) adjacency.
   * Ensures **0 same-course neighbors**; verified by an independent post-validator before persisting to SQLite.
   * Preserves manually locked/pinned seats during re-allocation.
2. **Interactive 2D Seating Plan & Pulse Search:**
   * Visualizes benches as 1-, 2-, or 3-seat units, supports drag-and-drop / manual seat reassignment, and highlights searched students with a glowing pulse animation.
3. **Print Chart & Printable QR Slips:**
   * **Print Chart** populates `#print-container` with the room's full 2D bench matrix and uses `@media print` rules for clean multi-page printing.
   * **Reports & Slips** generates printable student desk cards with `UNIALIGN-VERIFY:<studentId>:<erpId>:<seatCode>:<examDate>` QR codes, PDF room plans, Excel workbooks, and invigilator attendance sheets.
4. **Live Attendance & Audit Trail:**
   * Room-wise attendance initialization, individual/bulk marking (`Present`, `Absent`, `Not Marked`), and chronological security audit logs.

---

## 8. Standalone Invigilator QR Slip Scanner (`/scanner`)

Available at **`http://localhost:5000/scanner`** (or `/scanner.html`):
* **Camera QR Decoding:** Supports mobile rear cameras (`facingMode: "environment"`), camera switching, cooldown debounce, and audio beep feedback.
* **Manual / Handheld Scanner Input:** Accepts `UNIALIGN-VERIFY:...` payloads, ERP IDs, or Roll Numbers, plus a **⚡ Test Sample Scan** button.
* **Anti-Tamper Verification:** Cross-checks the scanned QR `seatCode` against the live SQLite assignment (`VERIFIED`, `SEAT MISMATCH`, or `UNALLOCATED`) and provides one-tap **✓ Present** / **✕ Absent** buttons.
* **Mobile HTTPS Access:** Because mobile browsers require HTTPS for camera access, run an SSH tunnel alongside the server:
  ```powershell
  ssh -o StrictHostKeyChecking=no -R 80:127.0.0.1:5000 nokey@localhost.run
  ```
  Then open `https://<generated-domain>.lhr.life/scanner` on your phone.

---

## 9. Database Schema & Persistence

```mermaid
erDiagram
    BUILDINGS ||--o{ ROOMS : houses
    ROOMS ||--o{ SEATS : contains
    COURSES ||--o{ STUDENTS : enrolled
    EXAMINATIONS ||--o{ EXAMINATION_ROOMS : assigns
    EXAMINATIONS ||--o{ EXAMINATION_STUDENTS : candidates
    EXAMINATIONS ||--o{ ALLOCATIONS : produces
    ALLOCATIONS ||--o{ ALLOCATION_ASSIGNMENTS : places
    STUDENTS ||--o{ ALLOCATION_ASSIGNMENTS : assigned_to
    SEATS ||--o{ ALLOCATION_ASSIGNMENTS : occupies
    EXAMINATIONS ||--o{ ATTENDANCE : tracks
    USERS ||--o{ AUDIT_LOGS : performs
```

---

## 10. Installation, Configuration (`.env`) & Startup

### Prerequisites
- **Node.js** (v18+ / v20+ / v24+) and **npm**

### Install Dependencies (First Time)
```powershell
cd "c:\Users\asus\Downloads\seating-allocation-system modified\seating-allocation-system"
cd server
npm install
cd ..
```

### Environment Variables (`.env`)
| Variable | Description | Default |
| :--- | :--- | :--- |
| `PORT` | Unified web & REST API port | `5000` |
| `NODE_ENV` | Runtime mode | `development` |
| `GEMINI_API_KEY` | Optional Google Gemini API key | `""` (uses offline expert engine) |
| `GEMINI_MODEL` | Gemini model identifier | `gemini-2.5-flash` |

### Start the Server
```powershell
npm start
# or: node server/app.js
```
Open **`http://localhost:5000`** in your browser.
> [!NOTE]
> Always access the app via `http://localhost:5000` (not VS Code's static Live Server on port `5500`) so the Express server handles both the UI and `/api/*` endpoints.

---

## 11. Automated Test Suite (16/16 Passing)

Run `npm test` (`node tests/test_allocation_system.js`):

| Suite | Coverage | Result |
| :--- | :--- | :---: |
| **1. Physical Infrastructure CRUD** | Building CRUD, 1/2/3-seater rooms, blocked/reserved seat toggles | ✅ 3/3 PASS |
| **2. Student Management & Sorting** | ERP ID vs Roll Number uniqueness, deterministic Name/ERP/Roll sorting | ✅ 2/2 PASS |
| **3. Examination Sessions** | Overlapping date & session room conflict detection | ✅ 1/1 PASS |
| **4. Seating Graph & Constraints** | Zero same-course adjacency, shortfall detection, manual seat locks | ✅ 3/3 PASS |
| **5. AI Offline Resilience** | Expert diagnostic fallback when offline / without API key | ✅ 1/1 PASS |
| **6. Database Persistence** | Data persistence across SQLite reload | ✅ 1/1 PASS |
| **7. Auth, Exams & Attendance** | All 7 RBAC accounts, signup duplicate check, exam CRUD, attendance, stats | ✅ 5/5 PASS |

---

## 12. Complete REST API Reference

### Authentication, Sessions & Approvals
- `POST /api/auth/login` — Login with Username or Email + password; returns HMAC Bearer token (or `403` if pending/denied)
- `POST /api/auth/logout` — Revoke current session token
- `GET /api/auth/me` — Verify active session and return user profile
- `POST /api/auth/signup` — Register custom account (`approval_status = 'pending'`)
- `GET /api/auth/users` *(Full Admin)* — List all user accounts and approval status
- `POST /api/auth/users` *(Full Admin)* — Create pre-approved user account
- `GET /api/auth/access-requests` *(Full Admin)* — List pending custom login/signup requests
- `POST /api/auth/access-requests/:userId/decision` *(Full Admin)* — Approve (`allow` + role) or `deny` a custom account

### Health & Analytics
- `GET /api/health` — Public health check
- `GET /api/stats` *(Auth)* — Dashboard metrics (3,500 students, 7 courses, 4 buildings, 69 rooms, 3,612 capacity)

### Infrastructure *(Reads: Auth | Writes: Full Admin)*
- `GET /api/buildings`, `GET /api/buildings/:id`, `POST /api/buildings`, `PUT /api/buildings/:id`, `DELETE /api/buildings/:id`
- `POST /api/infrastructure/reset-morning` — Reset infrastructure to the 69-room Morning architecture
- `GET /api/rooms`, `GET /api/rooms/:id`, `POST /api/rooms`, `PUT /api/rooms/:id`, `DELETE /api/rooms/:id`
- `PATCH /api/seats/:id` — Toggle `isBlocked` / `isReserved` status

### Students & Courses *(Reads: Auth | Writes: Full Admin)*
- `GET /api/students`, `GET /api/students/:id`, `POST /api/students`, `PUT /api/students/:id`, `POST /api/students/bulk`, `DELETE /api/students/:id`
- `GET /api/courses`, `POST /api/courses`, `POST /api/courses/bulk`, `DELETE /api/courses/:id`

### Examinations & Allocations *(Reads: Auth | Writes: COE + Full Admin)*
- `GET /api/examinations`, `GET /api/examinations/:id`, `POST /api/examinations`, `PUT /api/examinations/:id`, `DELETE /api/examinations/:id`
- `POST /api/examinations/:id/conflicts`, `POST /api/examinations/:id/publish`
- `POST /api/allocations/run`, `GET /api/allocations/latest`, `GET /api/allocations/:examId`
- `POST /api/allocations/reassign`, `POST /api/allocations/lock`

### Attendance, QR Verification, AI & Audit
- `GET /api/verify-slip?code=...` — Verify QR slip payload (`UNIALIGN-VERIFY:...`) or ERP/Roll Number
- `GET /scanner` — Serve standalone Invigilator QR Scanner web app
- `GET /api/attendance/:examId`, `GET /api/attendance/:examId/summary`, `POST /api/attendance/:examId/mark` *(Auth)*
- `POST /api/attendance/:examId/init`, `POST /api/attendance/:examId/bulk` *(COE + Full Admin)*
- `POST /api/ai/explain`, `POST /api/ai/suggest` *(COE + Full Admin)*
- `GET /api/audit-logs` *(Full Admin)* — Chronological security & activity audit trail
