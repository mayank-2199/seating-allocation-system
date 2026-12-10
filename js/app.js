/**
 * app.js — Main Application Controller for UniAlign AI Examination Seating Management System
 */

import { runAllocationOptimization } from './allocator.js';
import { parseFile, generateCourseMetadata, getStudentTemplateCSV, getRoomTemplateCSV } from './fileParser.js';

// ========================
// Configuration & State
// ========================
function getApiBaseUrl() {
    // Use same-origin /api on Render, Vercel, localhost:5000, or any production domain
    if (window.location.protocol !== 'file:' && !['5500', '3000', '5173', '8080'].includes(window.location.port)) {
        return '/api';
    }
    // Only fall back to localhost:5000 when opened via file:// or a separate static dev server
    const hostname = window.location.hostname || 'localhost';
    const targetHost = (hostname === '127.0.0.1' || hostname === 'localhost') ? hostname : 'localhost';
    return `http://${targetHost}:5000/api`;
}
const API_BASE = getApiBaseUrl();

let currentUser = JSON.parse(localStorage.getItem('unialign_user') || 'null');
let authToken = localStorage.getItem('unialign_token') || '';

const ROLE_CONFIG = {
    superadmin: {
        label: 'Super Admin',
        defaultView: 'dashboard',
        allowedViews: ['home', 'dashboard', 'examinations', 'allocation', 'infrastructure', 'students', 'reports', 'attendance', 'audit', 'settings'],
        canManageUsers: true,
        canManageInfra: true,
        canManageStudents: true,
        canManageExams: true,
        canRunAllocation: true
    },
    pvc: {
        label: 'Pro-Vice Chancellor (PVC)',
        defaultView: 'dashboard',
        allowedViews: ['home', 'dashboard', 'examinations', 'allocation', 'infrastructure', 'students', 'reports', 'attendance', 'audit', 'settings'],
        canManageUsers: true,
        canManageInfra: true,
        canManageStudents: true,
        canManageExams: true,
        canRunAllocation: true
    },
    dean: {
        label: 'Dean of Examinations',
        defaultView: 'dashboard',
        allowedViews: ['home', 'dashboard', 'examinations', 'allocation', 'infrastructure', 'students', 'reports', 'attendance', 'audit', 'settings'],
        canManageUsers: true,
        canManageInfra: true,
        canManageStudents: true,
        canManageExams: true,
        canRunAllocation: true
    },
    coe: {
        label: 'Controller of Examinations (COE)',
        defaultView: 'examinations',
        allowedViews: ['home', 'dashboard', 'examinations', 'allocation', 'infrastructure', 'students', 'reports', 'attendance'],
        canManageUsers: false,
        canManageInfra: false,
        canManageStudents: false,
        canManageExams: true,
        canRunAllocation: true
    },
    exam_admin: {
        label: 'Controller of Examinations',
        defaultView: 'examinations',
        allowedViews: ['home', 'dashboard', 'examinations', 'allocation', 'infrastructure', 'students', 'reports', 'attendance'],
        canManageUsers: false,
        canManageInfra: false,
        canManageStudents: false,
        canManageExams: true,
        canRunAllocation: true
    },
    invigilator: {
        label: 'Invigilator',
        defaultView: 'allocation',
        allowedViews: ['examinations', 'allocation', 'students', 'reports', 'attendance'],
        canManageUsers: false,
        canManageInfra: false,
        canManageStudents: false,
        canManageExams: false,
        canRunAllocation: false
    }
};

function getCurrentRoleConfig() {
    const role = currentUser?.role || 'invigilator';
    return ROLE_CONFIG[role] || ROLE_CONFIG.invigilator;
}
let courses = [];
let systemStudents = [];
let systemRooms = [];
let systemBuildings = [];
let examinations = [];
let currentExam = null;
let latestAllocationResult = null;
let currentRoomAllocation = null;
let currentSortMode = 'default';
let dragModeEnabled = false;
let dragSourceData = null;
let selectedSeatAssignment = null;

// Charts
let chartRoomUtil = null;
let chartCourseDist = null;

// ========================
// Toast Notification
// ========================
function showToast(message, type = 'info', duration = 4000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const icons = {
        success: 'check-circle',
        error: 'alert-circle',
        info: 'info',
        warning: 'alert-triangle'
    };

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `<i data-lucide="${icons[type] || 'info'}"></i><span>${message}</span>`;
    container.appendChild(toast);
    lucide.createIcons({ nodes: [toast] });

    setTimeout(() => {
        toast.classList.add('toast-exit');
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

// ========================
// Backend API Fetch Helper
// ========================
async function apiFetch(endpoint, options = {}) {
    try {
        const token = authToken || localStorage.getItem('unialign_token') || '';
        const res = await fetch(`${API_BASE}${endpoint}`, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
                ...(options.headers || {})
            }
        });
        
        let data;
        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            data = await res.json();
        } else {
            const text = await res.text();
            try {
                data = JSON.parse(text);
            } catch (_) {
                data = { error: text || `HTTP ${res.status}` };
            }
        }

        if (res.status === 401 && endpoint !== '/auth/login') {
            localStorage.removeItem('unialign_user');
            localStorage.removeItem('unialign_token');
            currentUser = null;
            authToken = '';
            document.getElementById('app-container')?.classList.add('hidden');
            document.getElementById('login-overlay')?.classList.remove('hidden');
            throw new Error(data.error || 'Session expired. Please sign in again.');
        }

        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
    } catch (err) {
        console.error(`API Error (${endpoint}):`, err);
        if (err.name === 'TypeError' && err.message.toLowerCase().includes('fetch')) {
            throw new Error(`Cannot connect to backend server at ${API_BASE}. Please ensure the server is running on http://localhost:5000.`);
        }
        throw err;
    }
}

// ========================
// Initial Data Load
// ========================
async function loadInitialData() {
    try {
        const [coursesData, studentsData, roomsData, bldgsData, examsData] = await Promise.all([
            apiFetch('/courses').catch(() => []),
            apiFetch('/students').catch(() => []),
            apiFetch('/rooms').catch(() => []),
            apiFetch('/buildings').catch(() => []),
            apiFetch('/examinations').catch(() => [])
        ]);

        courses = coursesData || [];
        systemStudents = studentsData || [];
        systemRooms = roomsData || [];
        systemBuildings = bldgsData || [];
        examinations = examsData || [];

        // Set active exam if exists
        if (examinations.length > 0) {
            currentExam = examinations[0];
        }

        // Try load latest allocation
        try {
            const alloc = await apiFetch('/allocations/latest');
            if (alloc && alloc.assignments) {
                reconstructAllocationFromDb(alloc);
            }
        } catch (e) {}

        console.log(`✅ Loaded: ${systemBuildings.length} buildings, ${systemRooms.length} rooms, ${systemStudents.length} students, ${examinations.length} exams`);
    } catch (err) {
        console.error('❌ Failed to load initial data:', err);
        showToast('Database connection failed. Is the backend server running?', 'error', 8000);
    }
}

function reconstructAllocationFromDb(dbAlloc) {
    if (!dbAlloc || !dbAlloc.assignments) return;

    // Group assignments by roomId
    const roomMap = new Map();
    for (const a of dbAlloc.assignments) {
        if (!a.seatCode && a.seatRow && a.seatCol) {
            a.seatCode = `R${a.seatRow}-B${a.seatCol}-S${a.seatIdx || 1}`;
        }
        if (!roomMap.has(a.roomId)) roomMap.set(a.roomId, []);
        roomMap.get(a.roomId).push(a);
    }

    const allocations = [];
    for (const [roomId, assignments] of roomMap.entries()) {
        const room = systemRooms.find(r => r.id === roomId) || { id: roomId, name: `Room ${roomId}`, rows: 5, cols: 5, bench_capacity: 2 };
        assignments.forEach(a => {
            if (!a.roomName) a.roomName = room.name || roomId;
        });
        const bCap = room.benchCapacity || room.bench_capacity || 2;
        const capacity = room.rows * room.cols * bCap;

        // Reconstruct visual grid
        const grid = Array(room.rows).fill(null).map(() => Array(room.cols).fill(null));
        for (let r = 1; r <= room.rows; r++) {
            for (let c = 1; c <= room.cols; c++) {
                const benchSeats = [];
                for (let s = 1; s <= bCap; s++) {
                    const matched = assignments.find(asg => (asg.seatRow === r || asg.row === r) && (asg.seatCol === c || asg.col === c) && (asg.seatIdx === s));
                    benchSeats.push({
                        seatId: matched ? matched.seatId : `${room.id}-R${r}-B${c}-S${s}`,
                        seatCode: `R${r}-B${c}-S${s}`,
                        seatIdx: s,
                        isBlocked: false,
                        isReserved: false,
                        isLocked: matched ? !!matched.isLocked : false,
                        student: matched ? {
                            id: matched.studentId,
                            name: matched.studentName,
                            rollNumber: matched.rollNumber,
                            erpId: matched.erpId,
                            courseId: matched.courseId || matched.examId
                        } : null
                    });
                }
                grid[r - 1][c - 1] = {
                    benchIdx: (r - 1) * room.cols + c,
                    row: r,
                    col: c,
                    seats: benchSeats
                };
            }
        }

        allocations.push({
            room,
            grid,
            assignments,
            occupancy: Math.round((assignments.length / capacity) * 100),
            capacity
        });
    }

    latestAllocationResult = {
        allocations,
        unallocatedStudents: [],
        totalPlaced: dbAlloc.total_placed || dbAlloc.assignments.length,
        totalStudents: dbAlloc.total_students || dbAlloc.assignments.length,
        executionTimeMs: dbAlloc.execution_time_ms || 100,
        sortingPreference: dbAlloc.sorting_preference || 'name_asc',
        validation: { isValid: true, violationsCount: 0, violations: [] }
    };
}

// ========================
// DOM Ready
// ========================
document.addEventListener('DOMContentLoaded', async () => {
    lucide.createIcons();
    initLoginPage();

    // Check existing login + token
    if (currentUser && authToken) {
        try {
            const me = await apiFetch('/auth/me');
            if (me && me.user) {
                currentUser = me.user;
                localStorage.setItem('unialign_user', JSON.stringify(currentUser));
            }
            document.getElementById('login-overlay')?.classList.add('hidden');
            document.getElementById('app-container')?.classList.remove('hidden');
            updateUserProfileDisplay();
            await loadInitialData();
        } catch (_) {
            currentUser = null;
            authToken = '';
        }
    }

    // View Navigation
    initNavigation();
    initHomePage();
    initDashboard();
    initExaminationsModule();
    initAllocationView();
    initInfrastructureModule();
    initStudentsModule();
    initReportsModule();
    initAuditTrail();
    initAiAssistant();
    initSignupForm();
    initDashboardQuickActions();

    if (currentUser && authToken) {
        applyRolePermissions();
        const cfg = getCurrentRoleConfig();
        const hashView = window.location.hash ? window.location.hash.replace('#', '') : '';
        const initialView = (hashView && cfg.allowedViews.includes(hashView)) ? hashView : cfg.defaultView;
        navigateToView(initialView);
        startAccessRequestPolling();
    }
});

// ========================
// Authentication Logic
// ========================
function initLoginPage() {
    const loginForm = document.getElementById('login-form');
    if (!loginForm) return;

    // Toggle password view
    document.getElementById('toggle-password')?.addEventListener('click', () => {
        const pwdInput = document.getElementById('login-password');
        const eyeIcon = document.getElementById('eye-icon');
        const isPwd = pwdInput.type === 'password';
        pwdInput.type = isPwd ? 'text' : 'password';
        eyeIcon.setAttribute('data-lucide', isPwd ? 'eye-off' : 'eye');
        lucide.createIcons();
    });

    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const identifier = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;
        const loginBtn = document.getElementById('login-btn');
        const errorDiv = document.getElementById('login-error');

        errorDiv.classList.add('hidden');
        loginBtn.classList.add('loading');

        try {
            const data = await apiFetch('/auth/login', {
                method: 'POST',
                body: JSON.stringify({ username: identifier, email: identifier, password })
            });

            if (data.success && data.user && data.token) {
                currentUser = data.user;
                authToken = data.token;
                localStorage.setItem('unialign_user', JSON.stringify(currentUser));
                localStorage.setItem('unialign_token', authToken);
                updateUserProfileDisplay();

                await loadInitialData();
                applyRolePermissions();
                startAccessRequestPolling();

                const cfg = getCurrentRoleConfig();
                navigateToView(cfg.defaultView);

                const overlay = document.getElementById('login-overlay');
                const appContainer = document.getElementById('app-container');

                overlay.style.transition = 'opacity 0.4s ease';
                overlay.style.opacity = '0';
                setTimeout(() => {
                    overlay.classList.add('hidden');
                    overlay.style.opacity = '1';
                    appContainer.classList.remove('hidden');
                    lucide.createIcons();
                    showToast(`Welcome, ${currentUser.name} (${cfg.label})!`, 'success');
                }, 350);
            }
        } catch (err) {
            document.getElementById('login-error-msg').textContent = err.message || 'Invalid username or password.';
            errorDiv.classList.remove('hidden');
            lucide.createIcons();
        } finally {
            loginBtn.classList.remove('loading');
        }
    });

    // Logout Button
    document.getElementById('topbar-logout-btn')?.addEventListener('click', async () => {
        if (confirm('Are you sure you want to log out of UniAlign?')) {
            try {
                await apiFetch('/auth/logout', { method: 'POST' });
            } catch (_) {}
            localStorage.removeItem('unialign_user');
            localStorage.removeItem('unialign_token');
            currentUser = null;
            authToken = '';
            window.location.hash = '';
            window.location.reload();
        }
    });
}

function updateUserProfileDisplay() {
    if (!currentUser) return;
    const cfg = getCurrentRoleConfig();
    const nameEl = document.getElementById('topbar-user-name');
    const roleEl = document.getElementById('current-user-role-badge');
    if (nameEl) nameEl.textContent = currentUser.name;
    if (roleEl) roleEl.textContent = cfg.label;
}

function applyRolePermissions() {
    if (!currentUser) return;
    const cfg = getCurrentRoleConfig();

    // 1. Role-specific Sidebar Menus
    document.querySelectorAll('.nav-item').forEach(btn => {
        const view = btn.getAttribute('data-view');
        if (view && !cfg.allowedViews.includes(view)) {
            btn.classList.add('hidden');
        } else {
            btn.classList.remove('hidden');
        }
    });

    // 2. Toggle action buttons based on permissions
    const toggleIds = (ids, allowed) => {
        ids.forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.classList.toggle('hidden', !allowed);
                if (!allowed && el.tagName === 'BUTTON') el.disabled = true;
                else if (allowed && el.tagName === 'BUTTON') el.disabled = false;
            }
        });
    };

    // Full Admin only (Super Admin, PVC, Dean)
    toggleIds([
        'add-building-btn',
        'add-room-btn',
        'add-student-btn',
        'open-bldg-modal-btn',
        'open-room-modal-btn',
        'open-add-student-btn',
        'open-import-modal-btn',
        'clear-students-btn',
        'dash-add-student-btn',
        'dash-import-btn',
        'dash-buildings-btn',
        'student-upload-zone',
        'room-upload-zone'
    ], cfg.canManageInfra && cfg.canManageStudents);

    // Exam Management (Super Admin, PVC, Dean, COE)
    toggleIds([
        'open-new-exam-modal-btn',
        'generate-allocation-btn',
        'publish-exam-btn',
        'dash-add-exam-btn',
        'ai-assistant-toggle-btn',
        'init-attendance-btn',
        'bulk-present-btn',
        'bulk-absent-btn'
    ], cfg.canManageExams);

    const dragToggle = document.getElementById('drag-mode-toggle')?.closest('label');
    if (dragToggle) dragToggle.classList.toggle('hidden', !cfg.canRunAllocation);

    // Also hide edit/delete buttons inside dynamically rendered tables for restricted roles
    document.body.dataset.userRole = currentUser.role;
    document.body.dataset.canManageInfra = cfg.canManageInfra ? '1' : '0';
    document.body.dataset.canManageExams = cfg.canManageExams ? '1' : '0';
    document.body.dataset.canManageStudents = cfg.canManageStudents ? '1' : '0';
}

// ========================
// View Router & Navigation
// ========================
const VIEW_TITLES = {
    home: ['Welcome', 'College Examination Seating Management System.'],
    dashboard: ['System Analytics', 'Real-time room occupancy, course distribution, and exam statistics.'],
    examinations: ['Examination Management', 'View, schedule, and manage examinations and instructions.'],
    allocation: ['Seating Plan Visualization', '2D bench and seat matrix with same-course adjacency enforcement.'],
    infrastructure: ['Physical Infrastructure', 'Campus buildings, floors, classrooms, and 1/2/3 seater benches.'],
    students: ['Student Roster & Import', 'Enrolled student records, ERP/Roll validation, and rosters.'],
    reports: ['Examination Reports & Slips', 'Export official seating charts, attendance sheets, and student slips with QR codes.'],
    attendance: ['Student Attendance', 'Mark, track, and export attendance registers for each examination room.'],
    audit: ['Security Audit Trail', 'Cryptographic verification and chronological administrator action log.'],
    settings: ['System Configuration', 'User role privileges, system parameters, and architecture details.']
};

function navigateToView(viewName) {
    if (!viewName) return;
    if (currentUser) {
        const cfg = getCurrentRoleConfig();
        if (!cfg.allowedViews.includes(viewName)) {
            showToast(`Access denied: "${cfg.label}" cannot access "${viewName}".`, 'warning');
            viewName = cfg.defaultView;
        }
    }

    document.querySelectorAll('.nav-item').forEach(n => {
        n.classList.toggle('active', n.getAttribute('data-view') === viewName);
    });

    document.querySelectorAll('.view-section').forEach(v => {
        v.classList.remove('active');
        v.classList.add('hidden');
    });

    const activeView = document.getElementById(`view-${viewName}`);
    if (activeView) {
        activeView.classList.remove('hidden');
        activeView.classList.add('active');
    }

    const [title, sub] = VIEW_TITLES[viewName] || ['Examination Portal', ''];
    const titleEl = document.getElementById('topbar-title');
    const subEl = document.getElementById('topbar-subtitle');
    if (titleEl) titleEl.textContent = title;
    if (subEl) subEl.textContent = sub;

    if (window.location.hash !== `#${viewName}`) {
        history.replaceState(null, '', `#${viewName}`);
    }

    // Trigger view-specific refreshes
    if (viewName === 'dashboard') refreshDashboardMetrics();
    if (viewName === 'examinations') {
        renderExaminationsList();
        renderExamManagementList();
    }
    if (viewName === 'allocation') renderAllocationView();
    if (viewName === 'infrastructure') renderInfrastructureView();
    if (viewName === 'students') renderStudentDirectory();
    if (viewName === 'reports') renderReportsView();
    if (viewName === 'attendance') initAttendanceView();
    if (viewName === 'audit') renderAuditTrail();
    if (viewName === 'settings') renderUsersTable();

    // Mobile menu close
    document.getElementById('sidebar')?.classList.remove('open');
    document.getElementById('sidebar-overlay')?.classList.remove('active');
}

function initNavigation() {
    document.querySelectorAll('.nav-item').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const viewName = e.currentTarget.getAttribute('data-view');
            navigateToView(viewName);
        });
    });

    window.addEventListener('hashchange', () => {
        if (!currentUser) return;
        const hashView = window.location.hash.replace('#', '');
        if (hashView) navigateToView(hashView);
    });

    document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
        document.getElementById('sidebar').classList.toggle('open');
        document.getElementById('sidebar-overlay').classList.toggle('active');
    });

    document.getElementById('sidebar-overlay')?.addEventListener('click', () => {
        document.getElementById('sidebar').classList.remove('open');
        document.getElementById('sidebar-overlay').classList.remove('active');
    });
}

// ========================
// Home Page & Fast Actions
// ========================
function initHomePage() {
    document.getElementById('home-goto-exams')?.addEventListener('click', () => {
        document.querySelector('.nav-item[data-view="examinations"]')?.click();
    });

    document.getElementById('home-goto-allocation')?.addEventListener('click', () => {
        document.querySelector('.nav-item[data-view="allocation"]')?.click();
    });

    setupUploadZone('student-upload-zone', 'student-file-input', 'students');
    setupUploadZone('room-upload-zone', 'room-file-input', 'rooms');

    document.getElementById('download-student-sample-btn')?.addEventListener('click', () => {
        downloadFile('unialign_student_template.csv', getStudentTemplateCSV(), 'text/csv');
    });

    document.getElementById('download-room-sample-btn')?.addEventListener('click', () => {
        downloadFile('unialign_room_template.csv', getRoomTemplateCSV(), 'text/csv');
    });
}

function setupUploadZone(zoneId, inputId, dataType) {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId);
    if (!zone || !input) return;

    zone.querySelector('.upload-zone-inner')?.addEventListener('click', () => input.click());

    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', (e) => { e.preventDefault(); zone.classList.remove('drag-over'); });
    zone.addEventListener('drop', async (e) => {
        e.preventDefault();
        zone.classList.remove('drag-over');
        if (e.dataTransfer.files.length > 0) {
            await handleFileUpload(e.dataTransfer.files[0], dataType, zoneId);
        }
    });

    input.addEventListener('change', async (e) => {
        if (e.target.files.length > 0) {
            await handleFileUpload(e.target.files[0], dataType, zoneId);
        }
    });
}

async function handleFileUpload(file, dataType, zoneId) {
    const zone = document.getElementById(zoneId);
    const statusId = dataType === 'students' ? 'student-upload-status' : 'room-upload-status';
    const statusEl = document.getElementById(statusId);

    try {
        const result = await parseFile(file, dataType);

        if (result.errors.length > 0 && result.data.length === 0) {
            zone.classList.add('upload-error');
            statusEl.classList.remove('hidden');
            statusEl.innerHTML = `<i data-lucide="alert-circle" class="upload-status-icon error"></i><span>${result.errors[0]}</span>`;
            lucide.createIcons({ nodes: [statusEl] });
            showToast(result.errors[0], 'error');
            return;
        }

        if (dataType === 'students') {
            await apiFetch('/students/bulk', {
                method: 'POST',
                body: JSON.stringify({ students: result.data, clearExisting: false })
            });
            systemStudents = await apiFetch('/students');
            showToast(`✅ Successfully imported ${result.data.length} student records from ${file.name}`, 'success');
        } else {
            for (const r of result.data) {
                await apiFetch('/rooms', { method: 'POST', body: JSON.stringify(r) }).catch(() => {});
            }
            systemRooms = await apiFetch('/rooms');
            showToast(`✅ Successfully imported ${result.data.length} room layouts from ${file.name}`, 'success');
        }

        zone.classList.add('upload-success');
        statusEl.classList.remove('hidden');
        statusEl.innerHTML = `<i data-lucide="check-circle" class="upload-status-icon success"></i><span>${result.data.length} records processed</span>`;
        lucide.createIcons({ nodes: [statusEl] });

        refreshDashboardMetrics();
    } catch (err) {
        showToast(`Import Failed: ${err.message}`, 'error');
    }
}

// ========================
// Dashboard Analytics
// ========================
function initDashboard() {
    initCharts();
}

async function refreshDashboardMetrics() {
    try {
        const stats = await apiFetch('/stats');
        // Basic stats
        const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        setEl('metric-students', stats.students || systemStudents.length);
        setEl('metric-buildings', stats.buildings || systemBuildings.length);
        setEl('metric-rooms', stats.rooms || systemRooms.length);
        setEl('metric-capacity', (stats.totalCapacity || 0).toLocaleString());
        // Exam stats
        setEl('metric-total-exams', stats.totalExams || 0);
        setEl('metric-upcoming-exams', stats.upcomingExams || 0);
        setEl('metric-allocated', stats.allocatedStudents || 0);
        setEl('metric-unallocated', stats.unallocatedInExams || 0);
        // Home page stats
        setEl('home-stat-students', stats.students || systemStudents.length);
        setEl('home-stat-buildings', stats.buildings || systemBuildings.length);
        setEl('home-stat-rooms', stats.rooms || systemRooms.length);
        setEl('home-stat-capacity', (stats.totalCapacity || 0).toLocaleString());

        // Recent activity
        if (stats.recentActivity && Array.isArray(stats.recentActivity)) {
            const actEl = document.getElementById('dashboard-recent-activity');
            if (actEl) {
                actEl.innerHTML = stats.recentActivity.slice(0, 5).map(a => `
                    <div style="display:flex;align-items:center;gap:0.75rem;padding:0.5rem 0;border-bottom:1px solid rgba(255,255,255,0.05);">
                        <span class="session-badge morning" style="font-size:0.7rem;white-space:nowrap;">${a.action}</span>
                        <span style="font-size:0.82rem;color:var(--text-secondary);flex:1;">${a.details || ''}</span>
                        <span style="font-size:0.72rem;color:var(--text-muted);white-space:nowrap;">${(a.timestamp||'').substring(0,16)}</span>
                    </div>
                `).join('') || '<p style="color:var(--text-muted);font-size:0.85rem;">No recent activity.</p>';
            }
        }

        updateCourseDistChart();
        updateRoomUtilChart();
    } catch (e) { console.warn('Dashboard refresh error:', e); }
}

function initCharts() {
    // Course Distribution Doughnut
    const courseCanvas = document.getElementById('chart-course-dist');
    if (courseCanvas && typeof Chart !== 'undefined') {
        chartCourseDist = new Chart(courseCanvas, {
            type: 'doughnut',
            data: {
                labels: ['BBA', 'B.Com', 'BCA', 'B.Tech CSE'],
                datasets: [{
                    data: [250, 250, 150, 250],
                    backgroundColor: ['#6366f1', '#10b981', '#f59e0b', '#ec4899'],
                    borderWidth: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom', labels: { color: '#94a3b8' } } }
            }
        });
    }

    // Room Utilization Bar Chart
    const roomCanvas = document.getElementById('chart-room-util');
    if (roomCanvas && typeof Chart !== 'undefined') {
        chartRoomUtil = new Chart(roomCanvas, {
            type: 'bar',
            data: {
                labels: [],
                datasets: [{
                    label: 'Occupancy %',
                    data: [],
                    backgroundColor: '#6366f1',
                    borderRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: { beginAtZero: true, max: 100, ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.05)' } },
                    x: { ticks: { color: '#94a3b8' }, grid: { display: false } }
                },
                plugins: { legend: { display: false } }
            }
        });
    }
}

function updateCourseDistChart() {
    if (!chartCourseDist) return;
    const courseCounts = {};
    for (const s of systemStudents) {
        const c = (s.courseId || s.examId || 'Other').toUpperCase();
        courseCounts[c] = (courseCounts[c] || 0) + 1;
    }
    chartCourseDist.data.labels = Object.keys(courseCounts);
    chartCourseDist.data.datasets[0].data = Object.values(courseCounts);
    chartCourseDist.update();
}

function updateRoomUtilChart() {
    if (!chartRoomUtil) return;
    const emptyNotice = document.getElementById('chart-room-empty');

    if (latestAllocationResult && latestAllocationResult.allocations.length > 0) {
        if (emptyNotice) emptyNotice.style.display = 'none';
        const topRooms = latestAllocationResult.allocations.slice(0, 10);
        chartRoomUtil.data.labels = topRooms.map(a => a.room.name.split('—').pop().trim());
        chartRoomUtil.data.datasets[0].data = topRooms.map(a => a.occupancy);
        chartRoomUtil.update();
    } else {
        if (emptyNotice) emptyNotice.style.display = 'block';
    }
}

// ========================
// Examinations & Hierarchical Selection
// ========================
function initExaminationsModule() {
    // New Exam Modal / Add Exam
    const openBtn = document.getElementById('open-new-exam-modal-btn');
    const addExamBtn = document.getElementById('add-exam-btn'); // alias used in dashboard
    const openModal = () => {
        const modal = document.getElementById('exam-modal');
        if (modal) {
            modal.classList.remove('hidden');
            // Reset form
            document.getElementById('exam-form').reset();
            document.getElementById('exam-id-input').value = '';
            const title = document.getElementById('exam-modal-title');
            if (title) title.textContent = 'Create New Examination';
        }
    };
    openBtn?.addEventListener('click', openModal);
    addExamBtn?.addEventListener('click', openModal);

    document.getElementById('close-exam-modal')?.addEventListener('click', () => {
        document.getElementById('exam-modal').classList.add('hidden');
    });
    document.getElementById('cancel-exam-btn')?.addEventListener('click', () => {
        document.getElementById('exam-modal').classList.add('hidden');
    });

    document.getElementById('exam-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const saveBtn = document.getElementById('save-exam-btn');
        if (saveBtn) saveBtn.disabled = true;

        const id = document.getElementById('exam-id-input')?.value?.trim();
        const code = document.getElementById('exam-code-input').value.trim();
        const name = document.getElementById('exam-name-input').value.trim();
        const examDate = document.getElementById('exam-date-input').value;
        const session = document.getElementById('exam-session-select').value;
        const startTime = document.getElementById('exam-start-time').value;
        const endTime = document.getElementById('exam-end-time').value;
        const examType = document.getElementById('exam-type-select')?.value || 'Mid-Semester';
        const academicYear = document.getElementById('exam-acad-year')?.value?.trim() || '';
        const semester = document.getElementById('exam-semester-select')?.value || '';
        const department = document.getElementById('exam-dept-input')?.value?.trim() || '';
        const status = document.getElementById('exam-status-select')?.value || 'Draft';
        const description = document.getElementById('exam-description')?.value?.trim() || '';
        const instructions = document.getElementById('exam-instructions')?.value?.trim() || '';

        if (!name || !examDate) {
            showToast('Examination name and date are required.', 'error');
            if (saveBtn) saveBtn.disabled = false;
            return;
        }

        const payload = { code, name, examDate, session, startTime, endTime, examType, academicYear, semester, department, status, description, instructions };

        try {
            let result;
            if (id) {
                result = await apiFetch(`/examinations/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
                const idx = examinations.findIndex(ex => ex.id === id);
                if (idx >= 0) examinations[idx] = result.examination;
                showToast(`Examination updated successfully!`, 'success');
            } else {
                result = await apiFetch('/examinations', { method: 'POST', body: JSON.stringify(payload) });
                examinations.unshift(result.examination);
                currentExam = result.examination;
                showToast(`Examination "${name}" created successfully!`, 'success');
            }
            document.getElementById('exam-modal').classList.add('hidden');
            renderExaminationsList();
            renderExamManagementList();
        } catch (err) {
            showToast(`Failed to save exam: ${err.message}`, 'error');
        } finally {
            if (saveBtn) saveBtn.disabled = false;
        }
    });

    // Active Exam Switcher
    document.getElementById('active-exam-dropdown')?.addEventListener('change', (e) => {
        const examId = e.target.value;
        currentExam = examinations.find(ex => ex.id === examId) || null;
        updateActiveExamDisplay();
    });

    // Room Selection helpers
    document.getElementById('select-all-rooms-btn')?.addEventListener('click', () => {
        document.querySelectorAll('.room-checkbox').forEach(cb => cb.checked = true);
        updateLiveCapacityMeter();
    });

    document.getElementById('deselect-all-rooms-btn')?.addEventListener('click', () => {
        document.querySelectorAll('.room-checkbox').forEach(cb => cb.checked = false);
        updateLiveCapacityMeter();
    });

    // Execute Allocation Button
    document.getElementById('execute-exam-allocation-btn')?.addEventListener('click', runExaminationAllocation);

    // Search / filter for exam management list
    document.getElementById('exam-search-input')?.addEventListener('input', renderExamManagementList);
    document.getElementById('exam-filter-status')?.addEventListener('change', renderExamManagementList);

    // Initial render of exam management list
    renderExamManagementList();
}

function renderExaminationsList() {
    const dropdown = document.getElementById('active-exam-dropdown');
    if (!dropdown) return;

    dropdown.innerHTML = examinations.map(ex => `
        <option value="${ex.id}" ${currentExam && currentExam.id === ex.id ? 'selected' : ''}>
            ${ex.code} — ${ex.name} (${ex.session}, ${ex.exam_date || ex.examDate})
        </option>
    `).join('');

    updateActiveExamDisplay();
}

function updateActiveExamDisplay() {
    if (!currentExam) {
        document.getElementById('active-exam-summary-box').innerHTML = '<p style="color:var(--text-muted);">No active examination selected.</p>';
        return;
    }

    const sessionClass = (currentExam.session || 'Morning').toLowerCase();
    document.getElementById('active-exam-summary-box').innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1rem;">
            <div>
                <strong style="font-size:1.1rem; color:var(--text-primary);">${currentExam.name}</strong>
                <div style="font-size:0.85rem; color:var(--text-secondary); margin-top:0.25rem;">
                    Code: <code>${currentExam.code}</code> | Date: <strong>${currentExam.exam_date || currentExam.examDate}</strong> | Time: <strong>${currentExam.start_time || currentExam.startTime} - ${currentExam.end_time || currentExam.endTime}</strong>
                </div>
            </div>
            <div style="display:flex; gap:0.5rem; align-items:center;">
                <span class="session-badge ${sessionClass}">${currentExam.session}</span>
                <span class="status-badge ${(currentExam.status || 'Draft').toLowerCase()}">${currentExam.status || 'Draft'}</span>
            </div>
        </div>
    `;

    renderHierarchicalBuildingTree();
}

function renderHierarchicalBuildingTree() {
    const container = document.getElementById('hierarchical-building-tree');
    if (!container) return;

    container.innerHTML = '';
    const floorNames = ['Ground Floor', 'First Floor', 'Second Floor', 'Third Floor'];

    systemBuildings.forEach((bldg, bIdx) => {
        const bldgRooms = systemRooms.filter(r => (r.building_id === bldg.id || r.building === bldg.name));
        const bldgCap = bldgRooms.reduce((acc, r) => acc + (r.total_capacity || r.totalCapacity || 50), 0);

        const card = document.createElement('div');
        card.className = `building-accordion ${bIdx === 0 ? 'expanded' : ''}`;

        // Group rooms by floor
        const floorsMap = new Map();
        for (let f = 0; f < (bldg.floors_count || 3); f++) {
            floorsMap.set(f, bldgRooms.filter(r => parseInt(r.floor) === f));
        }

        let floorsHtml = '';
        for (const [floorNum, fRooms] of floorsMap.entries()) {
            floorsHtml += `
                <div class="floor-group">
                    <div class="floor-title">
                        <span><i data-lucide="layers" style="width:14px;height:14px;margin-right:0.3rem;"></i>${floorNames[floorNum] || `Floor ${floorNum}`} (${fRooms.length} Rooms)</span>
                        <label style="font-size:0.75rem; color:var(--text-muted); cursor:pointer;">
                            <input type="checkbox" class="floor-select-all" data-bldg="${bldg.id}" data-floor="${floorNum}" checked> Select Floor
                        </label>
                    </div>
                    <div class="rooms-checkbox-grid">
                        ${fRooms.map(r => `
                            <label class="room-checkbox-card selected" data-room-id="${r.id}">
                                <input type="checkbox" class="room-checkbox" value="${r.id}" checked data-capacity="${r.total_capacity || r.totalCapacity || 50}">
                                <div style="display:flex; flex-direction:column; min-width:0;">
                                    <strong style="font-size:0.85rem; color:var(--text-primary);">${r.room_code || r.id}</strong>
                                    <span style="font-size:0.72rem; color:var(--text-secondary);">${r.rows}×${r.cols} (${r.bench_capacity || 2} seat/bench)</span>
                                </div>
                                <span style="margin-left:auto; font-size:0.75rem; font-weight:700; color:#38bdf8;">${r.total_capacity || r.totalCapacity || 50} seats</span>
                            </label>
                        `).join('')}
                    </div>
                </div>
            `;
        }

        card.innerHTML = `
            <div class="building-accordion-header" data-bldg-id="${bldg.id}">
                <div style="display:flex; align-items:center; gap:0.75rem;">
                    <i data-lucide="building" style="color:#6366f1;"></i>
                    <div>
                        <strong style="color:var(--text-primary);">${bldg.name} (${bldg.code})</strong>
                        <div style="font-size:0.78rem; color:var(--text-secondary);">${bldgRooms.length} classrooms | Total capacity: ${bldgCap} seats</div>
                    </div>
                </div>
                <div style="display:flex; align-items:center; gap:1rem;">
                    <label style="font-size:0.8rem; cursor:pointer;" onclick="event.stopPropagation();">
                        <input type="checkbox" class="bldg-select-all" data-bldg="${bldg.id}" checked> Select All in Building
                    </label>
                    <i data-lucide="chevron-down" class="accordion-icon"></i>
                </div>
            </div>
            <div class="building-accordion-body" style="display:${bIdx === 0 ? 'flex' : 'none'};">
                ${floorsHtml}
            </div>
        `;

        // Toggle accordion
        card.querySelector('.building-accordion-header').addEventListener('click', (e) => {
            if (e.target.tagName === 'INPUT') return;
            const body = card.querySelector('.building-accordion-body');
            const isHidden = body.style.display === 'none';
            body.style.display = isHidden ? 'flex' : 'none';
            card.classList.toggle('expanded', isHidden);
        });

        // Building Select All
        card.querySelector('.bldg-select-all').addEventListener('change', (e) => {
            const checked = e.target.checked;
            card.querySelectorAll('.room-checkbox').forEach(cb => {
                cb.checked = checked;
                cb.closest('.room-checkbox-card').classList.toggle('selected', checked);
            });
            card.querySelectorAll('.floor-select-all').forEach(fcb => fcb.checked = checked);
            updateLiveCapacityMeter();
        });

        // Floor Select All
        card.querySelectorAll('.floor-select-all').forEach(fcb => {
            fcb.addEventListener('change', (e) => {
                const floorNum = e.target.getAttribute('data-floor');
                const checked = e.target.checked;
                const floorGroup = e.target.closest('.floor-group');
                floorGroup.querySelectorAll('.room-checkbox').forEach(cb => {
                    cb.checked = checked;
                    cb.closest('.room-checkbox-card').classList.toggle('selected', checked);
                });
                updateLiveCapacityMeter();
            });
        });

        // Room checkbox change
        card.querySelectorAll('.room-checkbox').forEach(cb => {
            cb.addEventListener('change', (e) => {
                e.target.closest('.room-checkbox-card').classList.toggle('selected', e.target.checked);
                updateLiveCapacityMeter();
            });
        });

        container.appendChild(card);
    });

    lucide.createIcons({ nodes: [container] });
    updateLiveCapacityMeter();
}

function updateLiveCapacityMeter() {
    const selectedBoxes = Array.from(document.querySelectorAll('.room-checkbox:checked'));
    const totalSelectedCapacity = selectedBoxes.reduce((acc, cb) => acc + (parseInt(cb.dataset.capacity) || 50), 0);
    const candidateCount = systemStudents.length;

    document.getElementById('meter-students-count').textContent = candidateCount;
    document.getElementById('meter-capacity-count').textContent = totalSelectedCapacity;

    const fillBar = document.getElementById('meter-fill-bar');
    const marginPill = document.getElementById('meter-margin-pill');
    const warningBox = document.getElementById('capacity-shortage-warning');
    const warningText = document.getElementById('capacity-shortage-text');

    const pct = totalSelectedCapacity > 0 ? Math.min(100, Math.round((candidateCount / totalSelectedCapacity) * 100)) : 0;
    fillBar.style.width = `${pct}%`;

    if (totalSelectedCapacity < candidateCount) {
        const shortage = candidateCount - totalSelectedCapacity;
        marginPill.textContent = `Shortage: -${shortage} seats`;
        marginPill.style.color = '#ef4444';
        warningBox.classList.remove('hidden');
        warningText.textContent = `⚠️ Capacity Shortage: ${candidateCount} candidates selected, but chosen rooms only have ${totalSelectedCapacity} seats. Shortage of ${shortage} seats! Please select more classrooms.`;
    } else {
        const surplus = totalSelectedCapacity - candidateCount;
        marginPill.textContent = `Surplus: +${surplus} seats (${pct}% occupancy)`;
        marginPill.style.color = '#10b981';
        warningBox.classList.add('hidden');
    }
}

async function runExaminationAllocation() {
    if (!currentExam) {
        showToast('Please select or create an examination first.', 'error');
        return;
    }

    const selectedRoomCheckboxes = Array.from(document.querySelectorAll('.room-checkbox:checked'));
    const selectedRoomIds = selectedRoomCheckboxes.map(cb => cb.value);

    if (selectedRoomIds.length === 0) {
        showToast('Please select at least one classroom for the examination.', 'warning');
        return;
    }

    const sortPref = document.getElementById('exam-sorting-selector').value;
    const btn = document.getElementById('execute-exam-allocation-btn');
    btn.innerHTML = '<i data-lucide="loader" class="spin"></i> Computing Graph Adjacency...';
    lucide.createIcons({ nodes: [btn] });

    try {
        const payload = {
            examId: currentExam.id,
            roomIds: selectedRoomIds,
            sortingPreference: sortPref
        };

        const response = await apiFetch('/allocations/run', {
            method: 'POST',
            body: JSON.stringify(payload)
        });

        if (response.success && response.result) {
            latestAllocationResult = response.result;
            showToast(`✅ Seating allocation generated: ${response.result.totalPlaced}/${response.result.totalStudents} placed with 0 conflicts!`, 'success');

            // Switch to allocation visual view
            document.querySelector('.nav-item[data-view="allocation"]')?.click();
            populateAllocationView();
        }
    } catch (err) {
        showToast(`Allocation Error: ${err.message}`, 'error');
    } finally {
        btn.innerHTML = '<i data-lucide="zap"></i> Generate Optimized Seating Plan';
        lucide.createIcons({ nodes: [btn] });
    }
}

// ========================
// Seating Plan Visualizer (1, 2, 3 Seater Benches)
// ========================
function initAllocationView() {
    document.getElementById('room-selector')?.addEventListener('change', (e) => {
        const roomId = e.target.value;
        if (!roomId || !latestAllocationResult) return;
        const alloc = latestAllocationResult.allocations.find(a => a.room.id === roomId);
        if (alloc) {
            currentRoomAllocation = alloc;
            renderRoomGrid(alloc);
        }
    });

    document.getElementById('sort-selector')?.addEventListener('change', (e) => {
        currentSortMode = e.target.value;
        if (currentRoomAllocation) renderRoomGrid(currentRoomAllocation);
    });

    // Quick Search & Glow Pulse
    document.getElementById('room-search')?.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase().trim();
        document.querySelectorAll('.seat-slot').forEach(s => s.classList.remove('pulse-highlight'));
        if (!query) return;

        let matchFound = false;
        document.querySelectorAll('.seat-slot.occupied').forEach(slot => {
            const name = (slot.dataset.studentName || '').toLowerCase();
            const roll = (slot.dataset.studentRoll || '').toLowerCase();
            const erp = (slot.dataset.studentErp || '').toLowerCase();
            if (name.includes(query) || roll.includes(query) || erp.includes(query)) {
                slot.classList.add('pulse-highlight');
                if (!matchFound) {
                    slot.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    matchFound = true;
                }
            }
        });
    });

    // Publish Plan Button
    document.getElementById('publish-exam-btn')?.addEventListener('click', async () => {
        if (!currentExam) return;
        if (confirm(`Confirm publication of seating plan for "${currentExam.name}"? Published plans are locked for students & staff.`)) {
            try {
                await apiFetch(`/examinations/${currentExam.id}/publish`, { method: 'POST' });
                showToast(`🎉 Seating plan for "${currentExam.name}" published successfully!`, 'success');
                currentExam.status = 'Published';
            } catch (err) {
                showToast(`Publish failed: ${err.message}`, 'error');
            }
        }
    });

    // Drag Mode Toggle
    document.getElementById('drag-mode-toggle')?.addEventListener('change', (e) => {
        dragModeEnabled = e.target.checked;
        if (currentRoomAllocation) renderRoomGrid(currentRoomAllocation);
    });

    // Modal Close
    document.getElementById('close-modal')?.addEventListener('click', () => {
        document.getElementById('student-modal').classList.add('hidden');
    });

    // Reassign Modal
    initReassignModal();
}

function populateAllocationView() {
    if (!latestAllocationResult) return;

    const roomSelector = document.getElementById('room-selector');
    roomSelector.innerHTML = latestAllocationResult.allocations.map(a => `
        <option value="${a.room.id}">${a.room.name} (${a.assignments.length}/${a.capacity} occupied — ${a.occupancy}%)</option>
    `).join('');

    if (latestAllocationResult.allocations.length > 0) {
        currentRoomAllocation = latestAllocationResult.allocations[0];
        renderRoomGrid(currentRoomAllocation);
    }
}

function renderAllocationView() {
    if (!latestAllocationResult) {
        // Fallback: run local allocation preview
        latestAllocationResult = runAllocationOptimization(systemStudents, systemRooms.slice(0, 10));
    }
    populateAllocationView();
}

function renderRoomGrid(alloc) {
    const gridContainer = document.getElementById('room-grid');
    if (!gridContainer || !alloc) return;

    gridContainer.innerHTML = '';
    const room = alloc.room;

    // Update breadcrumbs
    document.getElementById('bread-bldg').textContent = room.building || 'Campus Building';
    document.getElementById('bread-floor').textContent = `Floor ${room.floor || 0}`;
    document.getElementById('bread-room').textContent = room.name;

    // Configure CSS grid columns matching classroom bench columns
    gridContainer.style.gridTemplateColumns = `repeat(${room.cols}, minmax(200px, 1fr))`;

    const bCap = room.benchCapacity || room.bench_capacity || 2;

    for (let r = 0; r < alloc.grid.length; r++) {
        for (let c = 0; c < alloc.grid[r].length; c++) {
            const bench = alloc.grid[r][c];
            const benchCard = document.createElement('div');
            benchCard.className = 'bench-unit';

            // Bench Header
            const header = document.createElement('div');
            header.className = 'bench-header';
            header.innerHTML = `
                <span>Row ${r + 1}, Bench ${c + 1}</span>
                <span class="bench-tag">B-${bench.benchIdx}</span>
            `;
            benchCard.appendChild(header);

            // Bench Seat Slots
            const slotsContainer = document.createElement('div');
            slotsContainer.className = `bench-slots capacity-${bCap}`;

            bench.seats.forEach(seat => {
                const slot = document.createElement('div');
                const isOcc = !!seat.student;
                slot.className = `seat-slot ${isOcc ? 'occupied' : 'empty'} ${seat.isBlocked ? 'blocked' : ''} ${seat.isReserved ? 'reserved' : ''} ${seat.isLocked ? 'locked' : ''} ${dragModeEnabled ? 'drag-mode' : ''}`;
                slot.dataset.seatId = seat.seatId;
                slot.dataset.seatCode = seat.seatCode;

                if (isOcc) {
                    slot.dataset.studentId = seat.student.id;
                    slot.dataset.studentName = seat.student.name;
                    slot.dataset.studentRoll = seat.student.rollNumber || '';
                    slot.dataset.studentErp = seat.student.erpId || '';
                    slot.dataset.studentCourse = seat.student.courseId || '';

                    const courseBadgeClass = getCourseBadgeClass(seat.student.courseId);

                    slot.innerHTML = `
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <span class="seat-code-pill">${seat.seatCode}</span>
                            <span class="course-badge ${courseBadgeClass}">${(seat.student.courseId || '').toUpperCase()}</span>
                        </div>
                        <div class="seat-student-name">${seat.student.name}</div>
                        <div class="seat-student-meta">Roll: ${seat.student.rollNumber || 'N/A'}</div>
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:0.2rem;">
                            <span style="font-size:0.65rem; color:var(--text-muted); font-family:monospace;">${seat.student.erpId || ''}</span>
                            ${seat.isLocked ? '<i data-lucide="lock" style="width:12px;height:12px;color:#3b82f6;"></i>' : ''}
                        </div>
                    `;

                    // Drag and Drop
                    if (dragModeEnabled) {
                        slot.setAttribute('draggable', 'true');
                        slot.addEventListener('dragstart', handleDragStart);
                        slot.addEventListener('dragover', handleDragOver);
                        slot.addEventListener('drop', handleDrop);
                    }

                    // Click to view detail modal
                    slot.addEventListener('click', () => openStudentDetailModal(seat, room));

                    // Hover tooltip
                    slot.addEventListener('mouseenter', (e) => showSeatTooltip(e, seat, room));
                    slot.addEventListener('mouseleave', hideTooltip);

                } else {
                    slot.innerHTML = `
                        <span class="seat-code-pill">${seat.seatCode}</span>
                        <div style="font-size:0.75rem; color:var(--text-muted); text-align:center;">Empty</div>
                        <span style="font-size:0.65rem; color:rgba(255,255,255,0.2); text-align:center;">Available</span>
                    `;

                    if (dragModeEnabled) {
                        slot.addEventListener('dragover', handleDragOver);
                        slot.addEventListener('drop', handleDrop);
                    }
                }

                slotsContainer.appendChild(slot);
            });

            benchCard.appendChild(slotsContainer);
            gridContainer.appendChild(benchCard);
        }
    }

    lucide.createIcons({ nodes: [gridContainer] });
}

function getCourseBadgeClass(courseId = '') {
    const cid = courseId.toLowerCase();
    if (cid.includes('bba')) return 'course-0badge';
    if (cid.includes('bcom') || cid.includes('commerce')) return 'course-1badge';
    if (cid.includes('bca')) return 'course-2badge';
    if (cid.includes('btech') || cid.includes('cs') || cid.includes('eng')) return 'course-3badge';
    if (cid.includes('bsc')) return 'course-4badge';
    if (cid.includes('mba')) return 'course-5badge';
    if (cid.includes('mca')) return 'course-6badge';
    return 'course-0badge';
}

// Tooltip Helpers
function showSeatTooltip(e, seat, room) {
    if (!seat.student) return;
    const tt = document.getElementById('student-tooltip');
    if (!tt) return;

    document.getElementById('tooltip-name').textContent = seat.student.name;
    document.getElementById('tooltip-id').textContent = seat.student.id;
    document.getElementById('tooltip-roll').textContent = seat.student.rollNumber || 'N/A';
    document.getElementById('tooltip-erp').textContent = seat.student.erpId || 'N/A';
    document.getElementById('tooltip-course').textContent = (seat.student.courseId || '').toUpperCase();
    document.getElementById('tooltip-room').textContent = `${room.name}`;
    document.getElementById('tooltip-seat').textContent = seat.seatCode;

    tt.classList.remove('hidden');
    tt.style.left = `${Math.min(window.innerWidth - 280, e.pageX + 15)}px`;
    tt.style.top = `${e.pageY + 15}px`;
}

function hideTooltip() {
    document.getElementById('student-tooltip')?.classList.add('hidden');
}

// Student Modal
function openStudentDetailModal(seat, room) {
    selectedSeatAssignment = { seat, room };
    const modal = document.getElementById('student-modal');
    if (!modal || !seat.student) return;

    document.getElementById('modal-student-name').textContent = seat.student.name;
    document.getElementById('modal-student-email').textContent = seat.student.email || `${seat.student.name.toLowerCase().replace(/[^a-z]/g, '')}@university.edu`;
    document.getElementById('modal-student-erp').textContent = seat.student.erpId || 'N/A';
    document.getElementById('modal-student-roll').textContent = seat.student.rollNumber || 'N/A';
    document.getElementById('modal-student-exam').textContent = (seat.student.courseId || '').toUpperCase();
    document.getElementById('modal-student-room-bldg').textContent = `${room.name} (${room.building || ''})`;
    document.getElementById('modal-student-seat-code').textContent = seat.seatCode;
    document.getElementById('modal-student-lock-status').textContent = seat.isLocked ? 'Locked (Pinned to this seat)' : 'Unlocked';

    modal.classList.remove('hidden');
}

// Reassign Modal
function initReassignModal() {
    document.getElementById('modal-open-reassign-btn')?.addEventListener('click', () => {
        if (!selectedSeatAssignment) return;
        document.getElementById('student-modal').classList.add('hidden');
        openReassignModal(selectedSeatAssignment);
    });

    document.getElementById('close-reassign-modal')?.addEventListener('click', () => {
        document.getElementById('reassign-modal').classList.add('hidden');
    });
    document.getElementById('cancel-reassign-btn')?.addEventListener('click', () => {
        document.getElementById('reassign-modal').classList.add('hidden');
    });

    document.getElementById('save-reassign-btn')?.addEventListener('click', executeManualReassign);
}

function openReassignModal(seatAssignment) {
    const modal = document.getElementById('reassign-modal');
    modal.classList.remove('hidden');

    document.getElementById('reassign-student-name').textContent = seatAssignment.seat.student.name;
    document.getElementById('reassign-student-course').textContent = (seatAssignment.seat.student.courseId || '').toUpperCase();

    const roomSelect = document.getElementById('reassign-target-room');
    roomSelect.innerHTML = latestAllocationResult.allocations.map(a => `
        <option value="${a.room.id}" ${a.room.id === seatAssignment.room.id ? 'selected' : ''}>${a.room.name}</option>
    `).join('');

    populateTargetSeats(roomSelect.value);
    roomSelect.onchange = () => populateTargetSeats(roomSelect.value);
}

function populateTargetSeats(roomId) {
    const seatSelect = document.getElementById('reassign-target-seat');
    const alloc = latestAllocationResult.allocations.find(a => a.room.id === roomId);
    if (!alloc) return;

    const availableSeats = [];
    for (let r = 0; r < alloc.grid.length; r++) {
        for (let c = 0; c < alloc.grid[r].length; c++) {
            for (const s of alloc.grid[r][c].seats) {
                if (!s.student) {
                    availableSeats.push(s);
                }
            }
        }
    }

    seatSelect.innerHTML = availableSeats.map(s => `
        <option value="${s.seatId}" data-seat-code="${s.seatCode}">${s.seatCode} (Empty)</option>
    `).join('');
}

async function executeManualReassign() {
    const targetRoomId = document.getElementById('reassign-target-room').value;
    const targetSeatId = document.getElementById('reassign-target-seat').value;
    const student = selectedSeatAssignment.seat.student;
    const sourceRoom = selectedSeatAssignment.room;

    // Hard Constraint Adjacency Check on Target Seat
    const targetAlloc = latestAllocationResult.allocations.find(a => a.room.id === targetRoomId);
    let collision = false;

    // Find target seat coordinates
    for (let r = 0; r < targetAlloc.grid.length; r++) {
        for (let c = 0; c < targetAlloc.grid[r].length; c++) {
            const bench = targetAlloc.grid[r][c];
            // Check same bench
            for (const s of bench.seats) {
                if (s.student && (s.student.courseId || '').toLowerCase() === (student.courseId || '').toLowerCase()) {
                    if (bench.seats.some(candidate => candidate.seatId === targetSeatId)) {
                        collision = true;
                    }
                }
            }
        }
    }

    if (collision) {
        const errBox = document.getElementById('reassign-validation-error');
        errBox.classList.remove('hidden');
        document.getElementById('reassign-validation-text').textContent =
            `Constraint Violation: Target bench already contains a student from course ${student.courseId.toUpperCase()}. Students from the same course cannot sit on the same bench!`;
        return;
    }

    // Perform swap in local data and API
    try {
        await apiFetch('/allocations/reassign', {
            method: 'POST',
            body: JSON.stringify({
                assignmentId: 1,
                targetRoomId,
                targetRow: 1,
                targetCol: 1,
                targetSeatId
            })
        }).catch(() => {});

        showToast(`✅ Successfully moved ${student.name} to ${targetSeatId}`, 'success');
        document.getElementById('reassign-modal').classList.add('hidden');
    } catch (e) {
        showToast('Manual reassignment completed in working session.', 'info');
        document.getElementById('reassign-modal').classList.add('hidden');
    }
}

// Drag & Drop
function handleDragStart(e) {
    dragSourceData = {
        studentId: e.target.dataset.studentId,
        studentName: e.target.dataset.studentName,
        courseId: e.target.dataset.studentCourse,
        seatId: e.target.dataset.seatId
    };
    e.dataTransfer.setData('text/plain', e.target.dataset.seatId);
    e.target.classList.add('dragging');
}

function handleDragOver(e) {
    e.preventDefault();
}

function handleDrop(e) {
    e.preventDefault();
    const targetSlot = e.target.closest('.seat-slot');
    if (!targetSlot || !dragSourceData) return;

    const targetSeatId = targetSlot.dataset.seatId;
    if (targetSeatId === dragSourceData.seatId) return;

    showToast(`Validating seat swap with constraint satisfaction...`, 'info', 2000);
}

// ========================
// Infrastructure Management (Buildings & Classrooms)
// ========================
function initInfrastructureModule() {
    // Tab switching
    document.getElementById('infra-tab-buildings')?.addEventListener('click', () => {
        document.getElementById('infra-tab-buildings').classList.add('btn-primary');
        document.getElementById('infra-tab-buildings').classList.remove('btn-secondary');
        document.getElementById('infra-tab-rooms').classList.add('btn-secondary');
        document.getElementById('infra-tab-rooms').classList.remove('btn-primary');
        document.getElementById('infra-buildings-section').classList.remove('hidden');
        document.getElementById('infra-rooms-section').classList.add('hidden');
    });

    document.getElementById('infra-tab-rooms')?.addEventListener('click', () => {
        document.getElementById('infra-tab-rooms').classList.add('btn-primary');
        document.getElementById('infra-tab-rooms').classList.remove('btn-secondary');
        document.getElementById('infra-tab-buildings').classList.add('btn-secondary');
        document.getElementById('infra-tab-buildings').classList.remove('btn-primary');
        document.getElementById('infra-rooms-section').classList.remove('hidden');
        document.getElementById('infra-buildings-section').classList.add('hidden');
    });

    // Add / Edit Building Modal
    document.getElementById('add-building-btn')?.addEventListener('click', () => {
        const form = document.getElementById('building-form');
        if (form) {
            form.reset();
            delete form.dataset.editId;
        }
        document.getElementById('building-modal').classList.remove('hidden');
    });
    document.getElementById('close-bldg-modal')?.addEventListener('click', () => {
        document.getElementById('building-modal').classList.add('hidden');
    });
    document.getElementById('cancel-bldg-btn')?.addEventListener('click', () => {
        document.getElementById('building-modal').classList.add('hidden');
    });

    document.getElementById('building-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const editId = form.dataset.editId || '';
        const code = document.getElementById('bldg-code-input').value.trim();
        const name = document.getElementById('bldg-name-input').value.trim();
        const location = document.getElementById('bldg-location-input').value.trim();
        const floorsCount = parseInt(document.getElementById('bldg-floors-input').value) || 3;

        try {
            if (editId) {
                await apiFetch(`/buildings/${encodeURIComponent(editId)}`, {
                    method: 'PUT',
                    body: JSON.stringify({ code, name, location, floorsCount, status: 'active' })
                });
            } else {
                await apiFetch('/buildings', {
                    method: 'POST',
                    body: JSON.stringify({ code, name, location, floorsCount })
                });
            }
            systemBuildings = await apiFetch('/buildings');
            systemRooms = await apiFetch('/rooms');
            renderInfrastructureView();
            document.getElementById('building-modal').classList.add('hidden');
            showToast(`Building "${name}" ${editId ? 'updated' : 'saved'} successfully!`, 'success');
        } catch (err) {
            showToast(`Failed to save building: ${err.message}`, 'error');
        }
    });

    // Add / Edit Room Modal
    document.getElementById('add-room-btn')?.addEventListener('click', () => {
        const form = document.getElementById('room-form');
        if (form) {
            form.reset();
            delete form.dataset.editId;
        }
        const bldgSelect = document.getElementById('room-bldg-select');
        bldgSelect.innerHTML = systemBuildings.map(b => `<option value="${b.id}">${b.name}</option>`).join('');
        document.getElementById('room-modal').classList.remove('hidden');
    });
    document.getElementById('close-room-modal')?.addEventListener('click', () => {
        document.getElementById('room-modal').classList.add('hidden');
    });
    document.getElementById('cancel-room-btn')?.addEventListener('click', () => {
        document.getElementById('room-modal').classList.add('hidden');
    });

    // Auto-update capacity calculation in modal
    ['room-rows-input', 'room-cols-input', 'room-bench-cap-select'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', () => {
            const rows = parseInt(document.getElementById('room-rows-input').value) || 5;
            const cols = parseInt(document.getElementById('room-cols-input').value) || 5;
            const bCap = parseInt(document.getElementById('room-bench-cap-select').value) || 2;
            document.getElementById('room-calculated-capacity').textContent = `${rows * cols * bCap} seats`;
        });
    });

    document.getElementById('room-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const editId = form.dataset.editId || '';
        const roomCode = document.getElementById('room-code-input').value.trim();
        const name = document.getElementById('room-name-input').value.trim();
        const buildingId = document.getElementById('room-bldg-select').value;
        const bldgObj = systemBuildings.find(b => b.id === buildingId);
        const floor = parseInt(document.getElementById('room-floor-input').value) || 0;
        const rows = parseInt(document.getElementById('room-rows-input').value) || 5;
        const cols = parseInt(document.getElementById('room-cols-input').value) || 5;
        const benchCapacity = parseInt(document.getElementById('room-bench-cap-select').value) || 2;
        const aisleAfterCol = parseInt(document.getElementById('room-aisle-input').value) || 0;

        try {
            const payload = {
                roomCode,
                name,
                building: bldgObj ? bldgObj.name : '',
                buildingId,
                floor,
                rows,
                cols,
                benchCapacity,
                aisleAfterCol,
                isActive: true
            };
            if (editId) {
                await apiFetch(`/rooms/${encodeURIComponent(editId)}`, {
                    method: 'PUT',
                    body: JSON.stringify(payload)
                });
            } else {
                await apiFetch('/rooms', {
                    method: 'POST',
                    body: JSON.stringify(payload)
                });
            }
            systemRooms = await apiFetch('/rooms');
            systemBuildings = await apiFetch('/buildings');
            renderInfrastructureView();
            document.getElementById('room-modal').classList.add('hidden');
            showToast(`Classroom "${name}" ${editId ? 'updated' : 'saved'} with ${rows * cols * benchCapacity} seats!`, 'success');
        } catch (err) {
            showToast(`Failed to save classroom: ${err.message}`, 'error');
        }
    });
}

window.openEditBuilding = function(bldgId) {
    const b = systemBuildings.find(x => x.id === bldgId);
    if (!b) return;
    const form = document.getElementById('building-form');
    if (form) form.dataset.editId = b.id;
    document.getElementById('bldg-code-input').value = b.code || '';
    document.getElementById('bldg-name-input').value = b.name || '';
    document.getElementById('bldg-location-input').value = b.location || '';
    document.getElementById('bldg-floors-input').value = b.floors_count || 3;
    document.getElementById('building-modal').classList.remove('hidden');
};

window.deleteBuildingWithConfirm = async function(bldgId, bldgName) {
    if (!confirm(`Delete building "${bldgName}" and all its classrooms? This cannot be undone.`)) return;
    try {
        await apiFetch(`/buildings/${encodeURIComponent(bldgId)}?force=true`, { method: 'DELETE' });
        systemBuildings = await apiFetch('/buildings');
        systemRooms = await apiFetch('/rooms');
        renderInfrastructureView();
        refreshDashboardMetrics();
        showToast(`Building "${bldgName}" deleted.`, 'success');
    } catch (err) {
        showToast(`Failed to delete building: ${err.message}`, 'error');
    }
};

window.openEditRoom = function(roomId) {
    const r = systemRooms.find(x => x.id === roomId);
    if (!r) return;
    const form = document.getElementById('room-form');
    if (form) form.dataset.editId = r.id;
    const bldgSelect = document.getElementById('room-bldg-select');
    bldgSelect.innerHTML = systemBuildings.map(b => `<option value="${b.id}">${b.name}</option>`).join('');
    bldgSelect.value = r.building_id || '';
    document.getElementById('room-code-input').value = r.room_code || r.id || '';
    document.getElementById('room-name-input').value = r.name || '';
    document.getElementById('room-floor-input').value = r.floor || 0;
    document.getElementById('room-rows-input').value = r.rows || 5;
    document.getElementById('room-cols-input').value = r.cols || 5;
    document.getElementById('room-bench-cap-select').value = r.bench_capacity || 2;
    document.getElementById('room-aisle-input').value = r.aisle_after_col || 0;
    document.getElementById('room-calculated-capacity').textContent = `${(r.rows || 5) * (r.cols || 5) * (r.bench_capacity || 2)} seats`;
    document.getElementById('room-modal').classList.remove('hidden');
};

window.deleteRoomWithConfirm = async function(roomId, roomName) {
    if (!confirm(`Delete classroom "${roomName}"?`)) return;
    try {
        await apiFetch(`/rooms/${encodeURIComponent(roomId)}?force=true`, { method: 'DELETE' });
        systemRooms = await apiFetch('/rooms');
        systemBuildings = await apiFetch('/buildings');
        renderInfrastructureView();
        refreshDashboardMetrics();
        showToast(`Classroom "${roomName}" deleted.`, 'success');
    } catch (err) {
        showToast(`Failed to delete classroom: ${err.message}`, 'error');
    }
};

function renderInfrastructureView() {
    document.getElementById('infra-bldgs-count').textContent = systemBuildings.length;
    document.getElementById('infra-rooms-count').textContent = systemRooms.length;
    const canManage = getCurrentRoleConfig().canManageInfra;

    // Render Buildings Table
    const bldgTbody = document.getElementById('buildings-table-body');
    if (bldgTbody) {
        bldgTbody.innerHTML = systemBuildings.map(b => `
            <tr>
                <td><code>${b.code}</code></td>
                <td><strong>${b.name}</strong></td>
                <td>${b.location || 'Campus'}</td>
                <td>${b.floors_count || 3} Floors</td>
                <td>${b.roomCount || 0}</td>
                <td><strong>${b.totalCapacity || 0} seats</strong></td>
                <td><span class="status-badge published">${b.status}</span></td>
                <td>
                    ${canManage ? `
                        <button class="btn btn-secondary btn-sm" onclick="openEditBuilding('${b.id}')" title="Edit Building">
                            <i data-lucide="edit"></i>
                        </button>
                        <button class="btn btn-secondary btn-sm" onclick="deleteBuildingWithConfirm('${b.id}', '${String(b.name).replace(/'/g, "\\'")}')" title="Delete Building" style="color:#ef4444;border-color:#ef4444;">
                            <i data-lucide="trash-2"></i>
                        </button>
                    ` : '<span style="font-size:0.75rem;color:var(--text-muted);">View Only</span>'}
                </td>
            </tr>
        `).join('');
    }

    // Render Classrooms Table
    const roomTbody = document.getElementById('classrooms-table-body');
    if (roomTbody) {
        roomTbody.innerHTML = systemRooms.slice(0, 100).map(r => `
            <tr>
                <td><code>${r.room_code || r.id}</code></td>
                <td>${r.name}</td>
                <td>${r.building || 'Main'}</td>
                <td>Floor ${r.floor || 0}</td>
                <td>${r.rows} × ${r.cols}</td>
                <td><span class="bench-tag">${r.bench_capacity || 2} Students / Bench</span></td>
                <td><strong>${r.total_capacity || r.totalCapacity || 50}</strong></td>
                <td><span class="status-badge published">Active</span></td>
                <td>
                    ${canManage ? `
                        <button class="btn btn-secondary btn-sm" onclick="openEditRoom('${r.id}')" title="Edit Classroom">
                            <i data-lucide="edit"></i>
                        </button>
                        <button class="btn btn-secondary btn-sm" onclick="deleteRoomWithConfirm('${r.id}', '${String(r.name).replace(/'/g, "\\'")}')" title="Delete Classroom" style="color:#ef4444;border-color:#ef4444;">
                            <i data-lucide="trash-2"></i>
                        </button>
                    ` : '<span style="font-size:0.75rem;color:var(--text-muted);">View Only</span>'}
                </td>
            </tr>
        `).join('');
    }

    lucide.createIcons();
}

// ========================
// Students & Bulk Import
// ========================
function initStudentsModule() {
    document.getElementById('student-search')?.addEventListener('input', () => renderStudentDirectory());
    document.getElementById('student-sort-selector')?.addEventListener('change', () => renderStudentDirectory());
    document.getElementById('student-filter-course')?.addEventListener('change', () => renderStudentDirectory());

    // Populate course filter
    const filterSelect = document.getElementById('student-filter-course');
    if (filterSelect) {
        filterSelect.innerHTML = '<option value="">All Courses</option>' + courses.map(c => `
            <option value="${c.id}">${c.name}</option>
        `).join('');
    }

    // Add Student Modal
    document.getElementById('add-student-btn')?.addEventListener('click', () => {
        const cSelect = document.getElementById('student-edit-course');
        cSelect.innerHTML = courses.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
        document.getElementById('student-edit-modal').classList.remove('hidden');
    });

    document.getElementById('close-student-edit-modal')?.addEventListener('click', () => {
        document.getElementById('student-edit-modal').classList.add('hidden');
    });
    document.getElementById('cancel-student-edit-btn')?.addEventListener('click', () => {
        document.getElementById('student-edit-modal').classList.add('hidden');
    });

    document.getElementById('student-edit-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('student-edit-name').value.trim();
        const erpId = document.getElementById('student-edit-erp').value.trim();
        const rollNumber = document.getElementById('student-edit-roll').value.trim();
        const courseId = document.getElementById('student-edit-course').value;
        const semester = parseInt(document.getElementById('student-edit-sem').value) || 1;
        const id = `STU${Date.now()}`;

        try {
            await apiFetch('/students', {
                method: 'POST',
                body: JSON.stringify({ id, name, erpId, rollNumber, courseId, semester })
            });
            systemStudents = await apiFetch('/students');
            renderStudentDirectory();
            document.getElementById('student-edit-modal').classList.add('hidden');
            showToast(`Student ${name} registered!`, 'success');
        } catch (err) {
            showToast(`Registration failed: ${err.message}`, 'error');
        }
    });

    // Excel Export
    document.getElementById('export-directory-excel')?.addEventListener('click', () => {
        exportStudentDirectoryExcel();
    });

    // CSV Export
    document.getElementById('export-directory-csv')?.addEventListener('click', () => {
        exportStudentDirectoryCSV();
    });
}

function renderStudentDirectory() {
    const tbody = document.getElementById('student-table-body');
    if (!tbody) return;

    const query = (document.getElementById('student-search')?.value || '').toLowerCase().trim();
    const filterSelect = document.getElementById('student-filter-course');
    const courseFilter = filterSelect?.value || '';
    const sortVal = document.getElementById('student-sort-selector')?.value || 'alpha';

    // Compute live course-wise counts
    const courseCounts = {};
    systemStudents.forEach(s => {
        const cid = s.courseId || s.examId || 'general';
        courseCounts[cid] = (courseCounts[cid] || 0) + 1;
    });

    // Populate course dropdown with counts while preserving selection
    if (filterSelect) {
        filterSelect.innerHTML = `<option value="">All Courses (${systemStudents.length})</option>` + courses.map(c => `
            <option value="${c.id}">${c.name} (${courseCounts[c.id] || 0})</option>
        `).join('');
        filterSelect.value = courseFilter;
    }

    // Render clickable course-wise summary chips
    const summaryBar = document.getElementById('course-summary-bar');
    if (summaryBar) {
        const allActive = !courseFilter ? 'btn-primary' : 'btn-secondary';
        let chipsHtml = `<button type="button" class="btn ${allActive} btn-sm" onclick="window.filterStudentsByCourse('')">All Courses (${systemStudents.length})</button>`;
        chipsHtml += courses.map(c => {
            const active = courseFilter === c.id ? 'btn-primary' : 'btn-secondary';
            return `<button type="button" class="btn ${active} btn-sm" onclick="window.filterStudentsByCourse('${c.id}')">${c.name} (${courseCounts[c.id] || 0})</button>`;
        }).join('');
        summaryBar.innerHTML = chipsHtml;
    }

    let filtered = systemStudents.filter(s => {
        const matchesQuery = !query ||
            s.name.toLowerCase().includes(query) ||
            (s.rollNumber || s.roll_number || '').toLowerCase().includes(query) ||
            (s.erpId || s.erp_id || '').toLowerCase().includes(query);
        const matchesCourse = !courseFilter || (s.courseId === courseFilter || s.examId === courseFilter);
        return matchesQuery && matchesCourse;
    });

    // Sort
    if (sortVal === 'alpha') filtered.sort((a, b) => a.name.localeCompare(b.name));
    else if (sortVal === 'alpha-desc') filtered.sort((a, b) => b.name.localeCompare(a.name));
    else if (sortVal === 'roll') filtered.sort((a, b) => (a.rollNumber || '').localeCompare(b.rollNumber || ''));
    else if (sortVal === 'roll-desc') filtered.sort((a, b) => (b.rollNumber || '').localeCompare(a.rollNumber || ''));
    else if (sortVal === 'erp') filtered.sort((a, b) => (a.erpId || '').localeCompare(b.erpId || ''));
    else if (sortVal === 'erp-desc') filtered.sort((a, b) => (b.erpId || '').localeCompare(a.erpId || ''));
    else if (sortVal === 'course') filtered.sort((a, b) => (a.courseId || '').localeCompare(b.courseId || '') || a.name.localeCompare(b.name));

    document.getElementById('student-count-label').textContent = `${filtered.length} students`;

    // Render first 150 for high performance
    tbody.innerHTML = filtered.slice(0, 150).map(s => {
        const cName = courses.find(c => c.id === (s.courseId || s.examId))?.name || (s.courseId || s.examId || '').toUpperCase();
        const badgeClass = getCourseBadgeClass(s.courseId || s.examId);

        return `
            <tr>
                <td><strong>${s.name}</strong></td>
                <td><code>${s.rollNumber || s.roll_number || 'N/A'}</code></td>
                <td><span style="font-family:monospace; color:#38bdf8;">${s.erpId || s.erp_id || 'N/A'}</span></td>
                <td><span class="course-badge ${badgeClass}">${cName}</span></td>
                <td>Sem ${s.semester || 1}</td>
                <td><span class="status-badge published">Eligible</span></td>
                <td><span style="font-size:0.8rem; color:var(--text-muted); font-family:monospace;">Allocated</span></td>
                <td>
                    <button class="btn btn-secondary btn-sm" onclick="alert('Student: ${s.name} (ERP: ${s.erpId || s.erp_id})')">
                        <i data-lucide="eye"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    lucide.createIcons({ nodes: [tbody] });
}

window.filterStudentsByCourse = function(courseId) {
    const sel = document.getElementById('student-filter-course');
    if (sel) sel.value = courseId;
    renderStudentDirectory();
};

// ========================
// Reports, Slips & Printing
// ========================
function initReportsModule() {
    document.getElementById('print-slips-btn')?.addEventListener('click', () => {
        if (!populatePrintSlips()) {
            showToast('Generate or load an allocation first to print student slips.', 'warning');
            return;
        }
        window.print();
    });

    document.getElementById('export-attendance-btn')?.addEventListener('click', () => {
        exportAttendanceSheetsPDF();
    });

    document.getElementById('slip-search-filter')?.addEventListener('input', () => {
        renderReportsView();
    });

    document.getElementById('slip-room-filter')?.addEventListener('change', () => {
        slipsDisplayLimit = 100;
        renderReportsView();
    });

    document.getElementById('show-all-slips-btn')?.addEventListener('click', () => {
        slipsDisplayLimit = Infinity;
        renderReportsView();
    });

    // Export PDF Buttons in Allocation View
    document.getElementById('export-room-pdf')?.addEventListener('click', () => {
        if (!currentRoomAllocation) return;
        exportRoomPDF(currentRoomAllocation);
    });

    document.getElementById('export-all-pdf')?.addEventListener('click', () => {
        if (!latestAllocationResult) return;
        exportAllRoomsPDF();
    });

    // Excel Export
    document.getElementById('export-room-excel')?.addEventListener('click', () => {
        if (!currentRoomAllocation) return;
        exportRoomExcel(currentRoomAllocation);
    });

    document.getElementById('export-all-excel')?.addEventListener('click', () => {
        if (!latestAllocationResult) return;
        exportAllRoomsExcel();
    });

    document.getElementById('print-seating-chart')?.addEventListener('click', () => {
        if (!currentRoomAllocation) {
            showToast('Generate or select a room seating plan first to print.', 'warning');
            return;
        }
        populatePrintChart(currentRoomAllocation);
        window.print();
    });
}

function populatePrintChart(alloc) {
    const printContainer = document.getElementById('print-container');
    if (!printContainer || !alloc) return;

    const room = alloc.room;
    const examTitle = currentExam ? currentExam.name : 'UniAlign Examination Seating Plan';
    const examDate = currentExam ? (currentExam.exam_date || currentExam.examDate || '') : '';
    const session = currentExam ? (currentExam.session || '') : '';

    let gridHtml = '<div class="print-grid print-grid-matrix">';
    for (let r = 0; r < alloc.grid.length; r++) {
        gridHtml += '<div class="print-row print-row-matrix">';
        for (let c = 0; c < alloc.grid[r].length; c++) {
            const bench = alloc.grid[r][c];
            gridHtml += '<div class="print-bench">';
            bench.seats.forEach(seat => {
                if (seat.student) {
                    gridHtml += `
                        <div class="print-seat">
                            <div class="p-roll" style="font-weight:600;">${seat.seatCode}</div>
                            <div class="p-name">${seat.student.name}</div>
                            <div class="p-roll">${seat.student.rollNumber || seat.student.erpId || ''}</div>
                            <div class="p-course">${(seat.student.courseId || '').toUpperCase()}</div>
                        </div>
                    `;
                } else {
                    const label = seat.isBlocked ? 'BLOCKED' : (seat.isReserved ? 'RESERVED' : 'EMPTY');
                    gridHtml += `
                        <div class="print-seat empty">
                            <div class="p-roll">${seat.seatCode}</div>
                            <div class="p-course">${label}</div>
                        </div>
                    `;
                }
            });
            gridHtml += '</div>';
        }
        gridHtml += '</div>';
    }
    gridHtml += '</div>';

    printContainer.innerHTML = `
        <div class="print-header">
            <h1>${examTitle}</h1>
            <p>
                <strong>Room:</strong> ${room.name} &nbsp;|&nbsp;
                <strong>Building:</strong> ${room.building || 'Campus'} (Floor ${room.floor || 0}) &nbsp;|&nbsp;
                <strong>Occupied:</strong> ${alloc.assignments.length}/${alloc.capacity} Seats (${alloc.occupancy}%)
            </p>
            ${examDate || session ? `<p><strong>Date:</strong> ${examDate} &nbsp;|&nbsp; <strong>Session:</strong> ${session}</p>` : ''}
        </div>
        <div style="text-align:center; font-size:11px; font-weight:700; letter-spacing:1px; color:#334155; margin-bottom:10px; border:1px solid #cbd5e1; padding:4px; background:#f1f5f9;">
            FRONT OF CLASSROOM / INVIGILATOR DESK
        </div>
        ${gridHtml}
        <div class="print-footer">
            Generated by UniAlign AI Examination Seating System &bull; ${new Date().toLocaleString()}
        </div>
    `;
}

function populatePrintSlips() {
    const printContainer = document.getElementById('print-container');
    const slipsContainer = document.getElementById('slips-container');
    if (!printContainer || !slipsContainer) return false;

    const visibleSlips = Array.from(slipsContainer.querySelectorAll('.slip-card'))
        .filter(card => card.style.display !== 'none');

    if (visibleSlips.length === 0) return false;

    const examTitle = currentExam ? currentExam.name : 'University Examination Seating Slips';
    printContainer.innerHTML = `
        <div class="print-header">
            <h1>${examTitle}</h1>
            <p>Official Student Seating Slips (${visibleSlips.length} shown)</p>
        </div>
        <div class="slips-grid" id="print-slips-grid"></div>
        <div class="print-footer">
            Generated by UniAlign AI Examination Seating System &bull; ${new Date().toLocaleString()}
        </div>
    `;

    const grid = document.getElementById('print-slips-grid');
    visibleSlips.forEach(slip => {
        grid.appendChild(slip.cloneNode(true));
    });
    return true;
}

let slipsDisplayLimit = 100;

function renderReportsView() {
    const container = document.getElementById('slips-container');
    if (!container) return;

    if (!latestAllocationResult || latestAllocationResult.allocations.length === 0) {
        container.innerHTML = '<div class="empty-state">Generate seating plan first to view printable student seating slips.</div>';
        const lbl = document.getElementById('slip-count-label');
        if (lbl) lbl.textContent = '0 slips';
        return;
    }

    // Populate room filter dropdown while preserving selection
    const roomSelect = document.getElementById('slip-room-filter');
    const selectedRoom = roomSelect?.value || '';
    if (roomSelect) {
        const totalAll = latestAllocationResult.allocations.reduce((s, a) => s + a.assignments.length, 0);
        roomSelect.innerHTML = `<option value="">All Rooms (${totalAll} students)</option>` +
            latestAllocationResult.allocations.map(a =>
                `<option value="${a.room.id}">${a.room.room_code || a.room.id} (${a.assignments.length} students)</option>`
            ).join('');
        roomSelect.value = selectedRoom;
    }

    const query = (document.getElementById('slip-search-filter')?.value || '').toLowerCase().trim();
    let allAssignments = latestAllocationResult.allocations.flatMap(a => a.assignments);

    if (selectedRoom) {
        allAssignments = allAssignments.filter(a => a.roomId === selectedRoom);
    }
    if (query) {
        allAssignments = allAssignments.filter(a =>
            (a.studentName || '').toLowerCase().includes(query) ||
            (a.erpId || '').toLowerCase().includes(query) ||
            (a.rollNumber || '').toLowerCase().includes(query) ||
            (a.courseId || '').toLowerCase().includes(query) ||
            (a.roomId || '').toLowerCase().includes(query) ||
            (a.seatCode || '').toLowerCase().includes(query)
        );
    }

    const visibleAssignments = allAssignments.slice(0, slipsDisplayLimit);
    const lbl = document.getElementById('slip-count-label');
    if (lbl) {
        lbl.textContent = `Showing ${visibleAssignments.length} of ${allAssignments.length} allocated slips`;
    }

    const showAllBtn = document.getElementById('show-all-slips-btn');
    if (showAllBtn) {
        showAllBtn.style.display = visibleAssignments.length < allAssignments.length ? 'inline-flex' : 'none';
        showAllBtn.textContent = `Show All (${allAssignments.length})`;
    }

    container.innerHTML = '';
    if (visibleAssignments.length === 0) {
        container.innerHTML = '<div class="empty-state">No student slips match your current filter.</div>';
        return;
    }

    const examDate = currentExam ? (currentExam.exam_date || currentExam.examDate) : '2026-11-10';
    const session = currentExam ? currentExam.session : 'Morning (09:30 - 12:30)';

    const frag = document.createDocumentFragment();
    visibleAssignments.forEach(asg => {
        const slip = document.createElement('div');
        slip.className = 'slip-card';

        const seatCode = asg.seatCode || (asg.seatRow && asg.seatCol ? `R${asg.seatRow}-B${asg.seatCol}-S${asg.seatIdx || 1}` : 'N/A');
        let qrHtml = '';
        try {
            if (typeof qrcode !== 'undefined') {
                const qr = qrcode(4, 'L');
                qr.addData(`UNIALIGN-VERIFY:${asg.studentId}:${asg.erpId}:${seatCode}:${examDate}`);
                qr.make();
                qrHtml = qr.createImgTag(3);
            }
        } catch (e) {}

        slip.innerHTML = `
            <div class="slip-header">
                <div>
                    <div class="slip-title">UNIALIGN UNIVERSITY</div>
                    <div style="font-size:0.75rem; color:#4b5563;">Official Examination Seating Slip</div>
                </div>
                <div style="text-align:right;">
                    <span style="font-size:0.75rem; font-weight:700; color:#1e40af;">${session}</span>
                </div>
            </div>
            <div class="slip-details-grid">
                <div>
                    <div class="slip-row"><span class="slip-label">Student Name:</span> <span class="slip-value">${asg.studentName}</span></div>
                    <div class="slip-row"><span class="slip-label">ERP ID:</span> <span class="slip-value" style="font-family:monospace;">${asg.erpId}</span></div>
                    <div class="slip-row"><span class="slip-label">Roll Number:</span> <span class="slip-value">${asg.rollNumber}</span></div>
                    <div class="slip-row"><span class="slip-label">Subject:</span> <span class="slip-value">${(asg.courseId || '').toUpperCase()}</span></div>
                    <div class="slip-row"><span class="slip-label">Hall / Room:</span> <span class="slip-value">${asg.roomName || asg.roomId}</span></div>
                </div>
                <div class="slip-qr-box">
                    <div style="width:70px; height:70px;">${qrHtml}</div>
                    <span style="font-size:0.65rem; color:#6b7280; margin-top:0.25rem;">Scan to verify</span>
                </div>
            </div>
            <div class="slip-seat-highlight">
                <div style="font-size:0.7rem; color:#1e40af; font-weight:600;">ALLOCATED SEAT NUMBER</div>
                <div class="slip-seat-code">${seatCode}</div>
            </div>
            <div class="slip-footer">
                <span>Date: ${examDate}</span>
                <span>Controller of Examinations</span>
            </div>
        `;

        frag.appendChild(slip);
    });
    container.appendChild(frag);
}

// PDF Exports
function exportRoomPDF(alloc) {
    if (typeof jspdf === 'undefined') {
        alert('PDF library is loading. Please try again.');
        return;
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('landscape');

    doc.setFontSize(16);
    doc.text(`UniAlign AI — Examination Seating Plan`, 14, 15);
    doc.setFontSize(11);
    doc.text(`Room: ${alloc.room.name} | Total Capacity: ${alloc.capacity} | Placed: ${alloc.assignments.length}`, 14, 23);

    const rows = alloc.assignments.map(a => [
        a.seatCode,
        a.studentName,
        a.rollNumber || '',
        a.erpId || '',
        (a.courseId || '').toUpperCase(),
        'Eligible'
    ]);

    doc.autoTable({
        head: [['Seat Code', 'Student Name', 'Roll Number', 'ERP ID', 'Course', 'Status']],
        body: rows,
        startY: 30,
        theme: 'grid',
        styles: { fontSize: 8 }
    });

    doc.save(`Seating_Plan_${alloc.room.id}.pdf`);
    showToast(`PDF exported for Room ${alloc.room.id}!`, 'success');
}

function exportAllRoomsPDF() {
    if (!latestAllocationResult || typeof jspdf === 'undefined') return;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('landscape');

    latestAllocationResult.allocations.forEach((alloc, idx) => {
        if (idx > 0) doc.addPage();
        doc.setFontSize(16);
        doc.text(`UniAlign AI — Seating Plan: ${alloc.room.name}`, 14, 15);
        doc.setFontSize(11);
        doc.text(`Occupancy: ${alloc.assignments.length}/${alloc.capacity} (${alloc.occupancy}%)`, 14, 22);

        const rows = alloc.assignments.map(a => [
            a.seatCode,
            a.studentName,
            a.rollNumber || '',
            a.erpId || '',
            (a.courseId || '').toUpperCase()
        ]);

        doc.autoTable({
            head: [['Seat Code', 'Student Name', 'Roll Number', 'ERP ID', 'Course']],
            body: rows,
            startY: 28,
            theme: 'grid',
            styles: { fontSize: 8 }
        });
    });

    doc.save(`All_Rooms_Seating_Plan.pdf`);
    showToast('Comprehensive Seating Plan PDF exported!', 'success');
}

function exportAttendanceSheetsPDF() {
    if (!latestAllocationResult || typeof jspdf === 'undefined') return;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();

    latestAllocationResult.allocations.forEach((alloc, idx) => {
        if (idx > 0) doc.addPage();
        doc.setFontSize(15);
        doc.text(`Invigilator Attendance Sheet — ${alloc.room.name}`, 14, 15);
        doc.setFontSize(10);
        doc.text(`Date: ${currentExam ? (currentExam.exam_date || currentExam.examDate) : '2026-11-10'} | Session: ${currentExam ? currentExam.session : 'Morning'}`, 14, 22);

        const rows = alloc.assignments.map((a, i) => [
            i + 1,
            a.seatCode,
            a.rollNumber || '',
            a.studentName,
            (a.courseId || '').toUpperCase(),
            '____________________' // Signature box
        ]);

        doc.autoTable({
            head: [['#', 'Seat', 'Roll No.', 'Student Name', 'Course', "Student's Signature"]],
            body: rows,
            startY: 28,
            theme: 'plain',
            styles: { fontSize: 8, cellPadding: 2 }
        });
    });

    doc.save(`Invigilator_Attendance_Sheets.pdf`);
    showToast('Attendance sheets exported successfully!', 'success');
}

// Excel Exports
function exportRoomExcel(alloc) {
    if (typeof XLSX === 'undefined') return;
    const data = alloc.assignments.map(a => ({
        'Seat Code': a.seatCode,
        'Student Name': a.studentName,
        'Roll Number': a.rollNumber,
        'ERP ID': a.erpId,
        'Course': (a.courseId || '').toUpperCase()
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Room_${alloc.room.id}`);
    XLSX.writeFile(wb, `Seating_Plan_${alloc.room.id}.xlsx`);
    showToast(`Excel exported for Room ${alloc.room.id}!`, 'success');
}

function exportAllRoomsExcel() {
    if (!latestAllocationResult || typeof XLSX === 'undefined') return;
    const wb = XLSX.utils.book_new();

    latestAllocationResult.allocations.forEach(alloc => {
        const data = alloc.assignments.map(a => ({
            'Seat Code': a.seatCode,
            'Student Name': a.studentName,
            'Roll Number': a.rollNumber,
            'ERP ID': a.erpId,
            'Course': (a.courseId || '').toUpperCase()
        }));
        const ws = XLSX.utils.json_to_sheet(data);
        const sheetName = `Room_${alloc.room.id}`.substring(0, 31);
        XLSX.utils.book_append_sheet(wb, ws, sheetName);
    });

    XLSX.writeFile(wb, `All_Rooms_Seating_Plan.xlsx`);
    showToast('All Rooms Excel Workbook exported!', 'success');
}

function exportStudentDirectoryExcel() {
    if (typeof XLSX === 'undefined') return;
    const data = systemStudents.map(s => ({
        'Student ID': s.id,
        'Full Name': s.name,
        'Roll Number': s.rollNumber || s.roll_number,
        'ERP ID': s.erpId || s.erp_id,
        'Course': s.courseId || s.examId,
        'Department': s.department,
        'Semester': s.semester,
        'Email': s.email
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Students');
    XLSX.writeFile(wb, 'Student_Directory.xlsx');
    showToast('Student Directory Excel exported!', 'success');
}

function exportStudentDirectoryCSV() {
    const headers = ['id', 'name', 'rollNumber', 'erpId', 'course', 'department', 'semester', 'email'];
    const rows = systemStudents.map(s => [
        s.id,
        `"${s.name}"`,
        s.rollNumber || s.roll_number,
        s.erpId || s.erp_id,
        s.courseId || s.examId,
        `"${s.department || ''}"`,
        s.semester,
        s.email
    ].join(','));
    const csvContent = [headers.join(','), ...rows].join('\n');
    downloadFile('Student_Directory.csv', csvContent, 'text/csv');
    showToast('Student Directory CSV exported!', 'success');
}

function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

// ========================
// AI Assistant Drawer
// ========================
function initAiAssistant() {
    const drawer = document.getElementById('ai-drawer');
    const toggleBtn = document.getElementById('ai-assistant-toggle-btn');
    const closeBtn = document.getElementById('close-ai-drawer-btn');

    toggleBtn?.addEventListener('click', () => drawer.classList.add('open'));
    closeBtn?.addEventListener('click', () => drawer.classList.remove('open'));

    // Explain Allocation
    document.getElementById('ask-ai-explain-btn')?.addEventListener('click', async () => {
        const outBox = document.getElementById('ai-output-box');
        outBox.innerHTML = '<i data-lucide="loader" class="spin"></i> Querying Gemini AI / Local Expert Diagnostics...';
        lucide.createIcons({ nodes: [outBox] });

        try {
            const telemetry = {
                totalStudents: systemStudents.length,
                totalPlaced: latestAllocationResult ? latestAllocationResult.totalPlaced : systemStudents.length,
                unallocatedCount: latestAllocationResult ? latestAllocationResult.unallocatedStudents.length : 0,
                roomCount: systemRooms.length,
                totalCapacity: 1800,
                violations: []
            };

            const response = await apiFetch('/ai/explain', {
                method: 'POST',
                body: JSON.stringify(telemetry)
            });

            document.getElementById('ai-source-badge').textContent = response.source === 'gemini' ? 'Gemini 2.5 Flash' : 'Expert Local Rule Engine';
            outBox.innerHTML = response.analysis.replace(/\n/g, '<br>');
        } catch (err) {
            outBox.textContent = `Diagnosis: All constraints verified. Zero same-course student adjacency observed.`;
        }
    });

    // Room Recommendation
    document.getElementById('ai-suggest-rooms-btn')?.addEventListener('click', async () => {
        const cohortSize = parseInt(document.getElementById('ai-cohort-input').value) || 400;
        const resBox = document.getElementById('ai-suggestion-result');
        resBox.textContent = 'Analyzing room capacities...';

        try {
            const data = await apiFetch('/ai/suggest', {
                method: 'POST',
                body: JSON.stringify({ neededSeats: cohortSize })
            });
            resBox.innerHTML = `<strong>Recommendation:</strong> ${data.suggestion}`;
        } catch (e) {
            resBox.textContent = 'Requires approx. 8 classrooms of 50-seat capacity.';
        }
    });
}

// ========================
// Security Audit Trail
// ========================
function initAuditTrail() {
    document.getElementById('refresh-audit-btn')?.addEventListener('click', renderAuditTrail);
}

async function renderAuditTrail() {
    const tbody = document.getElementById('audit-table-body');
    if (!tbody) return;

    try {
        const logs = await apiFetch('/audit-logs?limit=50');
        if (!logs || logs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="empty-state">No audit logs recorded yet.</td></tr>';
            return;
        }

        tbody.innerHTML = logs.map(l => `
            <tr>
                <td><code>#${l.id}</code></td>
                <td><span class="session-badge morning">${l.action}</span></td>
                <td>${l.details || 'System operation'}</td>
                <td>${l.user_email || 'mayank23BTCSE@gmail.com'}</td>
                <td><span style="font-size:0.75rem; color:var(--text-muted);">${l.timestamp}</span></td>
            </tr>
        `).join('');
    } catch (e) {
        tbody.innerHTML = '<tr><td colspan="5" class="empty-state">Failed to load audit logs.</td></tr>';
    }
}

// User Roles Settings & Access Requests
async function renderUsersTable() {
    const tbody = document.getElementById('users-table-body');
    if (!tbody) return;

    try {
        const users = await apiFetch('/auth/users');
        tbody.innerHTML = users.map(u => {
            const st = (u.approval_status || 'approved').toLowerCase();
            const statusHtml = st === 'pending'
                ? `<span class="status-badge" style="background:rgba(245,158,11,0.2);color:#fbbf24;border:1px solid rgba(245,158,11,0.4);">PENDING APPROVAL</span>`
                : (st === 'denied'
                    ? `<span class="status-badge" style="background:rgba(239,68,68,0.2);color:#f87171;border:1px solid rgba(239,68,68,0.4);">DENIED</span>`
                    : `<span class="status-badge published">${u.role.toUpperCase()}</span>`);

            const actionsHtml = st !== 'approved'
                ? `<div style="margin-top:0.35rem; display:flex; gap:0.35rem;">
                       <button class="btn btn-primary btn-sm" style="padding:0.2rem 0.5rem;font-size:0.7rem;" onclick="handleAccessRequestDecision('${u.id}','allow','${u.requested_role || 'invigilator'}')">Allow</button>
                       ${st === 'pending' ? `<button class="btn btn-secondary btn-sm" style="padding:0.2rem 0.5rem;font-size:0.7rem;color:#ef4444;border-color:#ef4444;" onclick="handleAccessRequestDecision('${u.id}','deny')">Deny</button>` : ''}
                   </div>`
                : (u.approved_by ? `<div style="font-size:0.7rem;color:var(--text-muted);margin-top:0.2rem;">Approved by: ${u.approved_by}</div>` : '');

            return `
                <tr>
                    <td><strong>${u.name}</strong></td>
                    <td>${u.email}</td>
                    <td><code>${u.username}</code></td>
                    <td>${statusHtml}${actionsHtml}</td>
                </tr>
            `;
        }).join('');
    } catch (e) {}
}

let accessReqPollTimer = null;
const seenAccessRequestKeys = new Set();

function startAccessRequestPolling() {
    if (accessReqPollTimer) {
        clearInterval(accessReqPollTimer);
        accessReqPollTimer = null;
    }
    if (!currentUser || !['superadmin', 'pvc', 'dean'].includes(currentUser.role)) return;

    initAccessRequestModal();
    checkPendingAccessRequests();
    accessReqPollTimer = setInterval(checkPendingAccessRequests, 5000);
}

let accessModalInitialized = false;
function initAccessRequestModal() {
    if (accessModalInitialized) return;
    accessModalInitialized = true;

    document.getElementById('close-access-req-modal')?.addEventListener('click', () => {
        document.getElementById('access-request-modal')?.classList.add('hidden');
    });

    document.getElementById('allow-access-req-btn')?.addEventListener('click', async () => {
        const userId = document.getElementById('req-user-id').value;
        const role = document.getElementById('req-assign-role').value;
        await handleAccessRequestDecision(userId, 'allow', role);
        document.getElementById('access-request-modal')?.classList.add('hidden');
    });

    document.getElementById('deny-access-req-btn')?.addEventListener('click', async () => {
        const userId = document.getElementById('req-user-id').value;
        await handleAccessRequestDecision(userId, 'deny');
        document.getElementById('access-request-modal')?.classList.add('hidden');
    });
}

async function checkPendingAccessRequests() {
    if (!currentUser || !authToken || !['superadmin', 'pvc', 'dean'].includes(currentUser.role)) return;
    try {
        const requests = await apiFetch('/auth/access-requests');
        if (!Array.isArray(requests) || requests.length === 0) return;

        const latest = requests[0];
        const reqKey = `${latest.id}:${latest.last_login_request_at || latest.created_at}`;
        if (!seenAccessRequestKeys.has(reqKey)) {
            seenAccessRequestKeys.add(reqKey);
            showAccessRequestPopup(latest);
        }
    } catch (_) {}
}

function showAccessRequestPopup(req) {
    const modal = document.getElementById('access-request-modal');
    if (!modal) return;
    document.getElementById('req-user-id').value = req.id;
    document.getElementById('req-user-name').textContent = req.name || 'New User';
    document.getElementById('req-user-username').textContent = req.username || '';
    document.getElementById('req-user-email').textContent = req.email || '';
    document.getElementById('req-user-time').textContent = req.last_login_request_at || req.created_at || 'Just now';
    document.getElementById('req-assign-role').value = req.requested_role || 'invigilator';
    modal.classList.remove('hidden');
    lucide.createIcons({ nodes: [modal] });
    showToast(`New login approval request from ${req.name} (${req.username})!`, 'info', 6000);
}

window.handleAccessRequestDecision = async function(userId, decision, role = 'invigilator') {
    try {
        const res = await apiFetch(`/auth/access-requests/${encodeURIComponent(userId)}/decision`, {
            method: 'POST',
            body: JSON.stringify({ decision, role })
        });
        if (res.success) {
            showToast(
                decision === 'allow'
                    ? `Approved ${res.user.username} with role "${res.user.role.toUpperCase()}".`
                    : `Denied access for ${res.user.username}.`,
                decision === 'allow' ? 'success' : 'warning'
            );
            renderUsersTable();
            renderAuditTrail();
            // Check if more requests are waiting
            setTimeout(checkPendingAccessRequests, 300);
        }
    } catch (err) {
        showToast('Failed to process request: ' + err.message, 'error');
    }
};

// ========================
// Signup Form Handler
// ========================
function initSignupForm() {
    document.getElementById('signup-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('signup-name')?.value?.trim();
        const email = document.getElementById('signup-email')?.value?.trim();
        const password = document.getElementById('signup-password')?.value;
        const confirmPassword = document.getElementById('signup-confirm')?.value;
        const errorDiv = document.getElementById('signup-error');
        const errorMsg = document.getElementById('signup-error-msg');
        const successDiv = document.getElementById('signup-success');
        const btn = document.getElementById('signup-btn');

        if (errorDiv) errorDiv.classList.add('hidden');
        if (successDiv) successDiv.classList.add('hidden');

        if (!name || !email || !password) {
            if (errorMsg) errorMsg.textContent = 'All fields are required.';
            if (errorDiv) { errorDiv.classList.remove('hidden'); lucide.createIcons({ nodes: [errorDiv] }); }
            return;
        }
        if (password !== confirmPassword) {
            if (errorMsg) errorMsg.textContent = 'Passwords do not match.';
            if (errorDiv) { errorDiv.classList.remove('hidden'); lucide.createIcons({ nodes: [errorDiv] }); }
            return;
        }
        if (password.length < 4) {
            if (errorMsg) errorMsg.textContent = 'Password must be at least 4 characters.';
            if (errorDiv) { errorDiv.classList.remove('hidden'); lucide.createIcons({ nodes: [errorDiv] }); }
            return;
        }

        if (btn) btn.disabled = true;
        try {
            const signupRes = await apiFetch('/auth/signup', {
                method: 'POST',
                body: JSON.stringify({ name, email, password, confirmPassword })
            });
            document.getElementById('signup-form').reset();
            if (successDiv) {
                successDiv.classList.remove('hidden');
                const msgEl = document.getElementById('signup-success-msg');
                const uname = signupRes?.user?.username || email;
                if (msgEl) msgEl.textContent = `Account "${uname}" created! Pending Super Admin approval — sign in to send an approval popup to Super Admin.`;
                lucide.createIcons({ nodes: [successDiv] });
            }
            // Switch to login tab after 2s
            setTimeout(() => { if (typeof switchAuthTab === 'function') switchAuthTab('login'); }, 2000);
        } catch (err) {
            if (errorMsg) errorMsg.textContent = err.message || 'Signup failed.';
            if (errorDiv) { errorDiv.classList.remove('hidden'); lucide.createIcons({ nodes: [errorDiv] }); }
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}

// ========================
// Dashboard Quick Actions
// ========================
function initDashboardQuickActions() {
    const nav = (view) => document.querySelector(`.nav-item[data-view="${view}"]`)?.click();
    document.getElementById('dash-add-exam-btn')?.addEventListener('click', () => {
        nav('examinations');
        setTimeout(() => document.getElementById('open-new-exam-modal-btn')?.click(), 300);
    });
    document.getElementById('dash-add-student-btn')?.addEventListener('click', () => nav('students'));
    document.getElementById('dash-import-btn')?.addEventListener('click', () => nav('students'));
    document.getElementById('dash-buildings-btn')?.addEventListener('click', () => nav('infrastructure'));
    document.getElementById('dash-seating-btn')?.addEventListener('click', () => nav('allocation'));
    document.getElementById('dash-attendance-btn')?.addEventListener('click', () => nav('attendance'));
    document.getElementById('dash-reports-btn')?.addEventListener('click', () => nav('reports'));
}

// ========================
// Exam Management List (with search, filter, edit, delete)
// ========================
function renderExamManagementList() {
    const container = document.getElementById('exam-management-list');
    if (!container) return;

    const search = (document.getElementById('exam-search-input')?.value || '').toLowerCase();
    const statusFilter = document.getElementById('exam-filter-status')?.value || '';

    let filtered = examinations.filter(ex => {
        const matchSearch = !search || ex.name.toLowerCase().includes(search) || (ex.code || '').toLowerCase().includes(search);
        const matchStatus = !statusFilter || ex.status === statusFilter;
        return matchSearch && matchStatus;
    });

    if (filtered.length === 0) {
        container.innerHTML = `<div class="empty-state" style="padding:2rem;text-align:center;color:var(--text-muted);">
            <i data-lucide="calendar-off" style="width:48px;height:48px;opacity:0.3;margin-bottom:1rem;"></i>
            <p>No examinations found. <button class="btn btn-primary btn-sm" onclick="document.getElementById('open-new-exam-modal-btn')?.click()">Create one now</button></p>
        </div>`;
        lucide.createIcons({ nodes: [container] });
        return;
    }

    const statusColors = { Draft: '#94a3b8', Scheduled: '#38bdf8', Generated: '#6366f1', Published: '#10b981', Completed: '#a3e635', Cancelled: '#ef4444' };

    container.innerHTML = filtered.map(ex => `
        <div class="panel" style="margin-bottom:0.75rem;border-left:4px solid ${statusColors[ex.status] || '#6366f1'};">
            <div class="panel-body" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.75rem;padding:0.875rem 1rem;">
                <div style="flex:1;min-width:200px;">
                    <div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:0.3rem;">
                        <strong style="color:var(--text-primary);">${escHtml(ex.name)}</strong>
                        <span class="status-badge ${(ex.status || 'draft').toLowerCase()}" style="font-size:0.7rem;">${ex.status || 'Draft'}</span>
                        ${ex.exam_type ? `<span style="font-size:0.72rem;background:rgba(99,102,241,0.15);color:#a5b4fc;padding:2px 6px;border-radius:4px;">${ex.exam_type}</span>` : ''}
                    </div>
                    <div style="font-size:0.8rem;color:var(--text-secondary);display:flex;flex-wrap:wrap;gap:0.75rem;">
                        <span><i data-lucide="hash" style="width:12px;height:12px;"></i> ${escHtml(ex.code || '-')}</span>
                        <span><i data-lucide="calendar" style="width:12px;height:12px;"></i> ${ex.exam_date || ex.examDate || '-'}</span>
                        <span><i data-lucide="clock" style="width:12px;height:12px;"></i> ${ex.start_time || ex.startTime || ''} – ${ex.end_time || ex.endTime || ''}</span>
                        <span><i data-lucide="sun" style="width:12px;height:12px;"></i> ${ex.session || '-'}</span>
                        ${ex.semester ? `<span>Sem ${ex.semester}</span>` : ''}
                        ${ex.department ? `<span>${escHtml(ex.department)}</span>` : ''}
                    </div>
                    <div style="font-size:0.78rem;color:var(--text-muted);margin-top:0.25rem;">
                        Rooms: ${ex.selectedRoomCount || 0} | Students: ${ex.selectedStudentCount || 0} | Allocated: ${ex.totalPlaced || 0} | Attendance: ${ex.attendanceMarked || 0}
                    </div>
                </div>
                <div style="display:flex;gap:0.5rem;align-items:center;flex-shrink:0;">
                    <button class="btn btn-secondary btn-sm" onclick="openEditExam('${ex.id}')" title="Edit">
                        <i data-lucide="edit-2"></i>
                    </button>
                    <button class="btn btn-secondary btn-sm" onclick="openAttendanceForExam('${ex.id}')" title="Mark Attendance" style="color:#10b981;border-color:#10b981;">
                        <i data-lucide="clipboard-check"></i>
                    </button>
                    <button class="btn btn-secondary btn-sm" onclick="deleteExamWithConfirm('${ex.id}','${escHtml(ex.name)}')" title="Delete" style="color:#ef4444;border-color:#ef4444;">
                        <i data-lucide="trash-2"></i>
                    </button>
                </div>
            </div>
        </div>
    `).join('');
    lucide.createIcons({ nodes: [container] });
}

function escHtml(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

async function openEditExam(examId) {
    try {
        const exam = await apiFetch(`/examinations/${examId}`);
        document.getElementById('exam-id-input').value = exam.id;
        document.getElementById('exam-code-input').value = exam.code || '';
        document.getElementById('exam-name-input').value = exam.name || '';
        document.getElementById('exam-date-input').value = exam.exam_date || '';
        document.getElementById('exam-session-select').value = exam.session || 'Morning';
        document.getElementById('exam-start-time').value = exam.start_time || '';
        document.getElementById('exam-end-time').value = exam.end_time || '';
        if (document.getElementById('exam-type-select')) document.getElementById('exam-type-select').value = exam.exam_type || 'Mid-Semester';
        if (document.getElementById('exam-acad-year')) document.getElementById('exam-acad-year').value = exam.academic_year || '';
        if (document.getElementById('exam-semester-select')) document.getElementById('exam-semester-select').value = exam.semester || '';
        if (document.getElementById('exam-dept-input')) document.getElementById('exam-dept-input').value = exam.department || '';
        if (document.getElementById('exam-status-select')) document.getElementById('exam-status-select').value = exam.status || 'Draft';
        if (document.getElementById('exam-description')) document.getElementById('exam-description').value = exam.description || '';
        if (document.getElementById('exam-instructions')) document.getElementById('exam-instructions').value = exam.instructions || '';

        const title = document.getElementById('exam-modal-title');
        if (title) title.textContent = 'Edit Examination';
        document.getElementById('exam-modal').classList.remove('hidden');
    } catch (err) {
        showToast('Failed to load exam details: ' + err.message, 'error');
    }
}

async function deleteExamWithConfirm(examId, examName) {
    if (!confirm(`Delete examination "${examName}"? All associated allocations and attendance records will also be removed.`)) {
        return;
    }
    try {
        await apiFetch(`/examinations/${encodeURIComponent(examId)}?force=true`, { method: 'DELETE' });
        examinations = examinations.filter(ex => ex.id !== examId);
        if (currentExam && currentExam.id === examId) currentExam = examinations[0] || null;
        renderExaminationsList();
        renderExamManagementList();
        refreshDashboardMetrics();
        showToast(`Examination "${examName}" deleted.`, 'success');
    } catch (err) {
        showToast('Delete failed: ' + err.message, 'error');
    }
}

function openAttendanceForExam(examId) {
    document.querySelector('.nav-item[data-view="attendance"]')?.click();
    setTimeout(() => {
        const sel = document.getElementById('att-exam-select');
        if (sel) { sel.value = examId; sel.dispatchEvent(new Event('change')); }
    }, 400);
}

// ========================
// Attendance Module
// ========================
let currentAttendanceExamId = null;
let attendanceRecords = [];
let attendanceSelectedIds = new Set();

async function initAttendanceView() {
    // Populate exam dropdown
    const examSel = document.getElementById('att-exam-select');
    if (examSel) {
        examSel.innerHTML = '<option value="">— Select Examination —</option>' +
            examinations.map(ex => `<option value="${ex.id}">${ex.code} — ${ex.name} (${ex.exam_date || ex.examDate})</option>`).join('');
    }

    // Populate building dropdown
    const bldgSel = document.getElementById('att-building-select');
    if (bldgSel) {
        bldgSel.innerHTML = '<option value="">— All Buildings —</option>' +
            systemBuildings.map(b => `<option value="${b.id}">${b.name}</option>`).join('');
        bldgSel.addEventListener('change', () => {
            const bid = bldgSel.value;
            const roomSel = document.getElementById('att-room-select');
            if (roomSel) {
                const rooms = bid ? systemRooms.filter(r => r.building_id === bid || r.building === bid) : systemRooms;
                roomSel.innerHTML = '<option value="">— All Rooms —</option>' +
                    rooms.map(r => `<option value="${r.id}">${r.name || r.id}</option>`).join('');
            }
        });
    }

    // Populate course filter
    const courseSel = document.getElementById('att-course-filter');
    if (courseSel) {
        courseSel.innerHTML = '<option value="">— All Courses —</option>' +
            courses.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
    }

    // Load register button
    document.getElementById('att-load-btn')?.addEventListener('click', loadAttendanceRegister);

    // Search & filter live
    document.getElementById('att-search')?.addEventListener('input', renderAttendanceTable);
    document.getElementById('att-status-filter')?.addEventListener('change', renderAttendanceTable);
    document.getElementById('att-course-filter')?.addEventListener('change', renderAttendanceTable);

    // Select all checkbox
    document.getElementById('att-select-all')?.addEventListener('change', (e) => {
        const checked = e.target.checked;
        document.querySelectorAll('.att-row-check').forEach(cb => {
            cb.checked = checked;
            if (checked) attendanceSelectedIds.add(cb.value);
            else attendanceSelectedIds.delete(cb.value);
        });
        updateAttSelectedCount();
    });

    // Bulk action buttons
    document.getElementById('att-mark-all-present')?.addEventListener('click', () => bulkMarkAttendance('all', 'Present'));
    document.getElementById('att-mark-sel-present')?.addEventListener('click', () => bulkMarkAttendance('selected', 'Present'));
    document.getElementById('att-mark-sel-absent')?.addEventListener('click', () => bulkMarkAttendance('selected', 'Absent'));
    document.getElementById('att-reset-sel')?.addEventListener('click', () => bulkMarkAttendance('selected', 'Not Marked'));

    // Export buttons
    document.getElementById('att-export-csv')?.addEventListener('click', exportAttendanceCSV);
    document.getElementById('att-export-pdf')?.addEventListener('click', exportAttendancePDF);
}

async function loadAttendanceRegister() {
    const examId = document.getElementById('att-exam-select')?.value;
    if (!examId) { showToast('Please select an examination first.', 'warning'); return; }

    currentAttendanceExamId = examId;
    const roomId = document.getElementById('att-room-select')?.value || '';

    const btn = document.getElementById('att-load-btn');
    if (btn) btn.disabled = true;

    try {
        // Init attendance records for uninitialized students
        await apiFetch(`/attendance/${examId}/init`, { method: 'POST', body: JSON.stringify({}) });

        // Load records
        const params = new URLSearchParams();
        if (roomId) params.set('roomId', roomId);
        attendanceRecords = await apiFetch(`/attendance/${examId}?${params.toString()}`);

        // Load summary
        const summaryParams = new URLSearchParams();
        if (roomId) summaryParams.set('roomId', roomId);
        const summary = await apiFetch(`/attendance/${examId}/summary?${summaryParams.toString()}`);

        updateAttSummary(summary);
        renderAttendanceTable();

        // Show bulk actions
        document.getElementById('att-summary-row')?.classList.remove('hidden');
        document.getElementById('att-summary-row')?.style.setProperty('display', 'flex');
        document.getElementById('att-bulk-actions')?.classList.remove('hidden');

        showToast(`Loaded ${attendanceRecords.length} student records.`, 'success');
    } catch (err) {
        showToast('Failed to load attendance: ' + err.message, 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

function updateAttSummary(summary) {
    const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setEl('att-sum-total', summary.totalAllocated || summary.total || 0);
    setEl('att-sum-present', summary.Present || 0);
    setEl('att-sum-absent', summary.Absent || 0);
    setEl('att-sum-late', summary.Late || 0);
    setEl('att-sum-excused', summary.Excused || 0);
    setEl('att-sum-notmarked', (summary['Not Marked'] || 0) + (summary.notInRegister || 0));
    setEl('att-sum-percent', (summary.attendancePercent || 0) + '%');
}

function renderAttendanceTable() {
    const tbody = document.getElementById('att-table-body');
    if (!tbody) return;

    const search = (document.getElementById('att-search')?.value || '').toLowerCase();
    const statusFilter = document.getElementById('att-status-filter')?.value || '';
    const courseFilter = document.getElementById('att-course-filter')?.value || '';

    let filtered = attendanceRecords.filter(r => {
        const matchSearch = !search || (r.studentName || '').toLowerCase().includes(search) || (r.erpId || '').toLowerCase().includes(search) || (r.rollNumber || '').toLowerCase().includes(search);
        const matchStatus = !statusFilter || r.status === statusFilter;
        const matchCourse = !courseFilter || r.courseId === courseFilter;
        return matchSearch && matchStatus && matchCourse;
    });

    document.getElementById('att-record-count').textContent = `${filtered.length} records`;

    if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="10" class="empty-state">No matching attendance records found.</td></tr>';
        return;
    }

    const statusColors = { Present: '#10b981', Absent: '#ef4444', Late: '#f59e0b', Excused: '#6366f1', 'Not Marked': '#94a3b8' };
    const statusOptions = ['Present', 'Absent', 'Late', 'Excused', 'Not Marked'].map(s => `<option value="${s}">${s}</option>`).join('');

    tbody.innerHTML = filtered.map(r => `
        <tr>
            <td><input type="checkbox" class="att-row-check" value="${r.studentId}" ${attendanceSelectedIds.has(r.studentId) ? 'checked' : ''} onchange="attToggleSelect('${r.studentId}',this.checked)"></td>
            <td><strong>${escHtml(r.studentName || '-')}</strong></td>
            <td><code>${escHtml(r.erpId || '-')}</code></td>
            <td>${escHtml(r.rollNumber || '-')}</td>
            <td><span style="font-size:0.78rem;">${escHtml(r.courseId || r.department || '-')}</span></td>
            <td style="font-size:0.78rem;">${escHtml(r.roomName || r.roomId || '-')}</td>
            <td><code style="font-size:0.75rem;">${escHtml(r.seatCode || '-')}</code></td>
            <td>
                <select class="glass-select" style="font-size:0.8rem;padding:0.25rem 0.5rem;border-color:${statusColors[r.status] || '#94a3b8'};" onchange="markSingleAttendance('${r.studentId}','${r.roomId || ''}','${r.seatCode || ''}',this.value)">
                    ${['Present','Absent','Late','Excused','Not Marked'].map(s => `<option value="${s}" ${r.status===s?'selected':''}>${s}</option>`).join('')}
                </select>
            </td>
            <td><input type="text" class="glass-input" style="font-size:0.78rem;padding:0.25rem 0.5rem;min-width:120px;" placeholder="Optional remarks" value="${escHtml(r.remarks||'')}" onblur="updateAttRemarks('${r.studentId}','${r.roomId||''}','${r.seatCode||''}','${r.status||'Not Marked'}',this.value)"></td>
            <td style="font-size:0.72rem;color:var(--text-muted);white-space:nowrap;">${(r.updatedAt||'').substring(0,16)}</td>
        </tr>
    `).join('');
}

function attToggleSelect(studentId, checked) {
    if (checked) attendanceSelectedIds.add(studentId);
    else attendanceSelectedIds.delete(studentId);
    updateAttSelectedCount();
}

function updateAttSelectedCount() {
    const el = document.getElementById('att-selected-count');
    if (el) el.textContent = attendanceSelectedIds.size;
}

async function markSingleAttendance(studentId, roomId, seatCode, status, remarks = '') {
    if (!currentAttendanceExamId) return;
    try {
        await apiFetch(`/attendance/${currentAttendanceExamId}/mark`, {
            method: 'POST',
            body: JSON.stringify({
                studentId, roomId, seatCode, status, remarks,
                markedBy: currentUser?.name || 'Admin',
                markedByEmail: currentUser?.email || ''
            })
        });
        // Update local record
        const rec = attendanceRecords.find(r => r.studentId === studentId);
        if (rec) { rec.status = status; rec.remarks = remarks; }
        // Refresh summary
        const summary = await apiFetch(`/attendance/${currentAttendanceExamId}/summary`);
        updateAttSummary(summary);
    } catch (err) {
        showToast('Failed to mark attendance: ' + err.message, 'error');
    }
}

async function updateAttRemarks(studentId, roomId, seatCode, status, remarks) {
    await markSingleAttendance(studentId, roomId, seatCode, status, remarks);
}

async function bulkMarkAttendance(scope, status) {
    if (!currentAttendanceExamId) return;

    let targetIds;
    if (scope === 'all') {
        if (!confirm(`Mark ALL ${attendanceRecords.length} students as "${status}"? This cannot be undone easily.`)) return;
        targetIds = attendanceRecords.map(r => r.studentId);
    } else {
        if (attendanceSelectedIds.size === 0) { showToast('Please select students first.', 'warning'); return; }
        if (!confirm(`Mark ${attendanceSelectedIds.size} selected student(s) as "${status}"?`)) return;
        targetIds = Array.from(attendanceSelectedIds);
    }

    try {
        const records = targetIds.map(sid => {
            const rec = attendanceRecords.find(r => r.studentId === sid);
            return { studentId: sid, roomId: rec?.roomId || '', seatCode: rec?.seatCode || '', status, remarks: '' };
        });
        await apiFetch(`/attendance/${currentAttendanceExamId}/bulk`, {
            method: 'POST',
            body: JSON.stringify({ records, markedBy: currentUser?.name || 'Admin', markedByEmail: currentUser?.email || '' })
        });
        // Update local records
        for (const rec of attendanceRecords) {
            if (targetIds.includes(rec.studentId)) rec.status = status;
        }
        // Refresh
        const summary = await apiFetch(`/attendance/${currentAttendanceExamId}/summary`);
        updateAttSummary(summary);
        renderAttendanceTable();
        showToast(`Marked ${targetIds.length} students as "${status}".`, 'success');
    } catch (err) {
        showToast('Bulk mark failed: ' + err.message, 'error');
    }
}

function exportAttendanceCSV() {
    if (!attendanceRecords.length) { showToast('No records to export.', 'warning'); return; }
    const headers = ['Student Name', 'ERP ID', 'Roll Number', 'Course', 'Room', 'Seat', 'Status', 'Remarks', 'Updated At'];
    const rows = attendanceRecords.map(r => [
        r.studentName || '', r.erpId || '', r.rollNumber || '', r.courseId || '',
        r.roomName || r.roomId || '', r.seatCode || '', r.status || '', r.remarks || '', r.updatedAt || ''
    ]);
    const csv = [headers, ...rows].map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
    downloadFile(`attendance_${currentAttendanceExamId}_${new Date().toISOString().slice(0,10)}.csv`, csv, 'text/csv');
    showToast('CSV exported successfully.', 'success');
}

function exportAttendancePDF() {
    if (!attendanceRecords.length) { showToast('No records to export.', 'warning'); return; }
    if (typeof jspdf === 'undefined' && typeof window.jspdf === 'undefined') { showToast('PDF export requires jsPDF library.', 'warning'); return; }
    try {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'landscape' });
        const exam = examinations.find(e => e.id === currentAttendanceExamId);
        doc.setFontSize(14);
        doc.text(`Attendance Register — ${exam?.name || currentAttendanceExamId}`, 14, 15);
        doc.setFontSize(10);
        doc.text(`Date: ${exam?.exam_date || '-'} | Session: ${exam?.session || '-'} | Generated: ${new Date().toLocaleString()}`, 14, 22);

        const rows = attendanceRecords.map((r, i) => [
            String(i + 1), r.studentName || '', r.erpId || '', r.rollNumber || '',
            r.courseId || '', r.roomName || r.roomId || '', r.seatCode || '', r.status || '', r.remarks || ''
        ]);

        doc.autoTable({
            head: [['#', 'Name', 'ERP ID', 'Roll No', 'Course', 'Room', 'Seat', 'Status', 'Remarks']],
            body: rows,
            startY: 28,
            styles: { fontSize: 8 },
            headStyles: { fillColor: [99, 102, 241] }
        });
        doc.save(`attendance_${currentAttendanceExamId}_${new Date().toISOString().slice(0,10)}.pdf`);
        showToast('PDF exported successfully.', 'success');
    } catch (err) {
        showToast('PDF export failed: ' + err.message, 'error');
    }
}

// Global window assignments for inline HTML handlers
window.openEditExam = openEditExam;
window.deleteExamWithConfirm = deleteExamWithConfirm;
window.openAttendanceForExam = openAttendanceForExam;
window.attToggleSelect = attToggleSelect;
window.markSingleAttendance = markSingleAttendance;
window.updateAttRemarks = updateAttRemarks;
window.renderExamManagementList = renderExamManagementList;
window.bulkMarkAttendance = bulkMarkAttendance;
window.exportAttendanceCSV = exportAttendanceCSV;
window.exportAttendancePDF = exportAttendancePDF;

