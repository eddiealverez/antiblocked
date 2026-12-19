import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set,
  update,
  onValue,
  remove,
  push,
  query,
  orderByChild,
  equalTo,
  onDisconnect
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { firebaseConfig, apiBaseUrl } from "./firebase-config.js";
import { normalizeSlug, slugProblem, suggestSlug, slugFromLocation, districtUrl } from "./district-address.js";
import { createEngage } from "./engage/index.js";
import { AI_TOOL_BY_ID } from "./engage/ai-tool-catalog.js";
import { initDistrictFinder, rememberDistrict, forgetDistrict } from "./district-finder.js";
import { createSchools } from "./schools.js";
import { createDistrictSettings, helpHtml } from "./district-settings.js";
import { createCoTeachers, watchCoClasses, listSelfAsTeacher, listDistrictTeachers } from "./co-teachers.js";
import { emoji } from "./ab-emoji.js";
import { studentJoinUrl, shortJoinUrl, createStudentInvite, syncInviteName } from "./student-invite.js";

// Render caches for the live views (see renderScreensGrid / renderClassroomViews).
let lastListSig = "";
const screenCardsByKey = new Map();
const screenEntriesByKey = new Map();

const SUPER_ADMIN_EMAIL = "antonkrupinski0@gmail.com";
// Must match LOCKED_REDIRECT_URL in the extension.
const LOCKED_SCREEN_URL = `https://blocked.antiblocked.com/?reason=${encodeURIComponent("Screen locked by your teacher")}`;
const RESTRICTED_DISTRICT_DOMAIN = "antonkrupinski.com";
const RESTRICTED_DISTRICT_DOMAIN_ERROR = "Error, this link has restrictions for districts, blocking is not avaliable for this domain.";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
// Chat and Class Tools (engage/). Created once the page's helpers exist.
let engage = { setClass() {}, setRoster() {}, onTab() {}, openChat() {} };
// Schools (admins): created the same way.
let schools = { setDistrict() {}, setPeople() {} };
let districtSettings = { setDistrict() {} };
// Co-teachers panel on the Students page.
let coTeachersUi = { setClass() {} };
queueMicrotask(() => {
  engage = createEngage({
    db, toast: showToast, askText,
    getUid: () => currentUser?.uid,
    getTeacherName: () => userProfile?.displayName || "",
    getIdToken: () => currentUser?.getIdToken() || null,
    apiBase: String(apiBaseUrl || (/^https?:$/.test(location.protocol) ? location.origin : "")).replace(/\/+$/, ""),
    openTab: (tab) => document.querySelector(`#teacher-nav [data-tab="${tab}"]`)?.click(),
    // Tests send Lock, Unlock and Message to students of one class.
    sendCommand: (classId, studentIds, type, extra = {}) => sendCommandToEntries(
      studentIds.map((studentId) => ({ classId, studentId, student: classroomData?.students?.[studentId] || {} })), type, extra),
    // Tests open a student's live screen in the same popup the Screens page uses.
    openScreen: (classId, studentId) => {
      const student = classroomData?.students?.[studentId];
      if (student) openScreenModal(studentId, classId, student);
    }
  });
  schools = createSchools({ db, root: document.getElementById("schools-root"), toast: showToast, askText });
  coTeachersUi = createCoTeachers({
    db,
    root: document.getElementById("co-teachers-root"),
    toast: showToast,
    getUid: () => currentUser?.uid,
    getProfile: () => userProfile,
    onLeaving: async () => { await stopTeacherHeartbeat(); },
    // Left a co-taught class: back to the class picker.
    onLeft: () => { classRefPath = ""; classroomData = null; coTeachersUi.setClass("", null); showClassPicker(); }
  });
  districtSettings = createDistrictSettings({ db, root: document.getElementById("district-settings-root"), toast: showToast, getUid: () => currentUser?.uid, onSaved: onDistrictProfileSaved });
});

// On a district's own address (crsd.antiblocked.com) the sign-in page carries the
// district's name, and only that district's teachers and admins can sign in there.
const hostSlug = slugFromLocation();
if (!hostSlug) document.documentElement.classList.remove("district-host");
const districtBrandReady = hostSlug ? loadDistrictBrand(hostSlug) : Promise.resolve(null);

const authView = document.getElementById("auth-view");
const appView = document.getElementById("app-view");
const classPickerPage = document.getElementById("class-picker-page");
const welcomeOverlay = document.getElementById("welcome-overlay");
const welcomeTitle = document.getElementById("welcome-title");
const welcomeSubtitle = document.getElementById("welcome-subtitle");
const authTopSigninBtn = document.getElementById("auth-top-signin-btn");
const authEmailInput = document.getElementById("auth-email-input");
const authPasswordInput = document.getElementById("auth-password-input");
const authLoginBtn = document.getElementById("auth-login-btn");
const authStatus = document.getElementById("auth-status");
const logoutBtn = document.getElementById("logout-btn");
const statusBanner = document.getElementById("status-banner");
const pendingView = document.getElementById("pending-view");
const userPill = document.getElementById("user-pill");
const topbarRole = document.getElementById("topbar-role");
const classViewLabel = document.getElementById("class-view-label");
const classCodeDisplay = document.getElementById("class-code-display");
const copyClassLinkBtn = document.getElementById("copy-class-code-btn");
const openTestModeBtn = document.getElementById("open-test-mode-btn");
const chooseClassroomBtn = document.getElementById("choose-classroom-btn");
const screensGrid = document.getElementById("screens-grid");
const studentsList = document.getElementById("students-list");
const settingsClassNameInput = document.getElementById("settings-class-name");
const settingsClassTypeInput = document.getElementById("settings-class-type");
const teacherWatchVisibilityToggle = document.getElementById("teacher-watch-visibility-toggle");
const blockedDomainsInput = document.getElementById("blocked-domains");
const alwaysAllowedLinksInput = document.getElementById("always-allowed-links");
const blockedCategoriesSelect = document.getElementById("blocked-categories");
const saveSettingsBtn = document.getElementById("save-settings-btn");
const pendingTeachers = document.getElementById("pending-teachers");
const districtList = document.getElementById("district-list");
const districtClassrooms = document.getElementById("district-classrooms");
const districtBlockedDomainsInput = document.getElementById("district-blocked-domains");
const districtBlockedCategoriesSelect = document.getElementById("district-blocked-categories");
const districtAllowlistToggle = document.getElementById("district-allowlist-toggle");
const districtBlockGoogleLoginToggle = document.getElementById("district-block-google-login-toggle");
const districtBlockMicrosoftLoginToggle = document.getElementById("district-block-microsoft-login-toggle");
const districtAllowlistLinksWrap = document.getElementById("district-allowlist-links-wrap");
const districtAllowedLinksInput = document.getElementById("district-allowed-links");
const saveDistrictSettingsBtn = document.getElementById("save-district-settings-btn");
const adminTabBtn = document.getElementById("admin-tab-btn");
const logsTabBtn = document.getElementById("logs-tab-btn");
const adminSidebarLinks = document.getElementById("admin-sidebar-links");
const adminSidebarButtons = document.querySelectorAll(".admin-nav-btn");
const superAdminKicker = document.getElementById("super-admin-kicker");
const adminPanelTitle = document.getElementById("admin-panel-title");
const adminPanelDescription = document.getElementById("admin-panel-description");
const superAdminConsole = document.getElementById("super-admin-console");
const superAdminConsoleStats = document.getElementById("super-admin-console-stats");
const districtRequestsPanel = document.getElementById("district-requests-panel");
const districtRequestsList = document.getElementById("district-requests-list");
const districtLogsList = document.getElementById("district-logs-list");
const districtScopeText = document.getElementById("district-scope");
const districtDashboardTabBtn = document.getElementById("district-dashboard-tab-btn");
const districtScreentimeTabBtn = document.getElementById("district-screentime-tab-btn");
const districtDashboardPanel = document.getElementById("district-dashboard-panel");
const districtScreentimePanel = document.getElementById("district-screentime-panel");
const districtActivitySummary = document.getElementById("district-activity-summary");
const districtTopSitesList = document.getElementById("district-top-sites-list");
const districtTopStudentsList = document.getElementById("district-top-students-list");
const districtScreentimeSummary = document.getElementById("district-screentime-summary");
const districtScreentimeChart = document.getElementById("district-screentime-chart");
const districtScreentimeSearch = document.getElementById("district-screentime-search");
const districtStudentsList = document.getElementById("district-students-list");
const districtStudentDetail = document.getElementById("district-student-detail");
const districtStudentDetailTitle = document.getElementById("district-student-detail-title");
const districtStudentDetailSummary = document.getElementById("district-student-detail-summary");
const districtStudentScreentimeChart = document.getElementById("district-student-screentime-chart");
const districtStudentWebsiteTimes = document.getElementById("district-student-website-times");
const districtRosterSearch = document.getElementById("district-roster-search");
const districtRosterList = document.getElementById("district-roster-list");
const districtInviteRole = document.getElementById("district-invite-role");
const districtInviteEmail = document.getElementById("district-invite-email");
const createDistrictInviteBtn = document.getElementById("create-district-invite-btn");
const districtInviteLinks = document.getElementById("district-invite-links");
const adminDistrictCount = document.getElementById("admin-district-count");
const adminPendingCount = document.getElementById("admin-pending-count");
const adminTeacherCount = document.getElementById("admin-teacher-count");
const adminClassroomCount = document.getElementById("admin-classroom-count");
const openCreateDistrictBtn = document.getElementById("open-create-district-btn");
const districtNameInput = document.getElementById("district-name-input");
const createDistrictBtn = document.getElementById("create-district-btn");
const createDistrictModal = document.getElementById("create-district-modal");
const cancelCreateDistrictBtn = document.getElementById("cancel-create-district-btn");
const studentLinkBar = document.getElementById("district-code-bar");
const studentLinkLabel = document.getElementById("district-code-label");
const copyStudentLinkBtn = document.getElementById("copy-district-code-btn");
const newStudentLinkBtn = document.getElementById("regenerate-district-code-btn");
const districtTeachersModal = document.getElementById("district-teachers-modal");
const districtTeachersTitle = document.getElementById("district-teachers-title");
const districtTeachersList = document.getElementById("district-teachers-list");
const closeDistrictTeachersBtn = document.getElementById("close-district-teachers-btn");
const managedClassroomBar = document.getElementById("managed-classroom-bar");
const managedClassroomLabel = document.getElementById("managed-classroom-label");
const closeManagedClassroomBtn = document.getElementById("close-managed-classroom-btn");
const setupModal = document.getElementById("setup-modal");
const teacherNameInput = document.getElementById("teacher-name");
const classTypeInput = document.getElementById("class-type");
const completeSetupBtn = document.getElementById("complete-setup-btn");
const classPickerList = document.getElementById("class-picker-list");
const newClassBtn = document.getElementById("new-class-btn");
const viewAllClassesBtn = document.getElementById("view-all-classes-btn");
const closeClassPickerBtn = document.getElementById("close-class-picker-btn");
const classCreateModal = document.getElementById("class-create-modal");
const newClassNameInput = document.getElementById("new-class-name");
const newClassTypeInput = document.getElementById("new-class-type");
const classStudentsList = document.getElementById("class-students-list");
const createClassBtn = document.getElementById("create-class-btn");
const cancelClassCreateBtn = document.getElementById("cancel-class-create-btn");
const openAddStudentsBtn = document.getElementById("open-add-students-btn");
const addStudentsModal = document.getElementById("add-students-modal");
const addStudentsList = document.getElementById("add-students-list");
const cancelAddStudentsBtn = document.getElementById("cancel-add-students-btn");
const confirmAddStudentsBtn = document.getElementById("confirm-add-students-btn");
const refreshScreensBtn = document.getElementById("refresh-screens-btn");
const screenModal = document.getElementById("screen-modal");
const screenModalImage = document.getElementById("screen-modal-image");
const screenModalOfflinePlaceholder = document.getElementById("screen-modal-offline-placeholder");
const screenModalTitle = document.getElementById("screen-modal-title");
const screenModalTabs = document.getElementById("screen-modal-tabs");
const tabsCount = document.getElementById("tabs-count");
const toggleHistoryBtn = document.getElementById("toggle-history-btn");
const historyControls = document.getElementById("history-controls");
const historyFilterSelect = document.getElementById("history-filter-select");
const historySearchInput = document.getElementById("history-search-input");
const closeScreenModal = document.getElementById("close-screen-modal");
const settingsToggles = document.querySelectorAll("[data-settings-toggle]");

const screensTabBtn = document.querySelector('[data-tab="screens"]');
const studentsTabBtn = document.querySelector('[data-tab="students"]');
const settingsTabBtn = document.querySelector('[data-tab="settings"]');
const screensTab = document.getElementById("screens-tab");
const studentsTab = document.getElementById("students-tab");
const settingsTab = document.getElementById("settings-tab");
const adminTab = document.getElementById("admin-tab");
const logsTab = document.getElementById("logs-tab");
const appLayout = document.querySelector(".layout");
const teacherNav = document.getElementById("teacher-nav");
const teacherOnlyTabButtons = document.querySelectorAll(".tab-btn.teacher-only");
const tabsTab = document.getElementById("tabs-tab");
const controlTab = document.getElementById("control-tab");
const blockingTab = document.getElementById("blocking-tab");
const historyTab = document.getElementById("history-tab");
const TEACHER_EXTRA_TABS = [tabsTab, controlTab, blockingTab, historyTab, document.getElementById("chat-tab"), document.getElementById("classtools-tab"), document.getElementById("lessons-tab"), document.getElementById("aitools-tab"), document.getElementById("tests-tab")];
const topbarClock = document.getElementById("topbar-clock");
const userAvatar = document.getElementById("user-avatar");
const welcomeProgressBar = document.getElementById("welcome-progress-bar");
const welcomeProgressText = document.getElementById("welcome-progress-text");
const welcomeStars = document.getElementById("welcome-stars");
const navOnlineBadge = document.getElementById("nav-online-badge");
const navTabsBadge = document.getElementById("nav-tabs-badge");
const navOnlyAllowedBadge = document.getElementById("nav-only-allowed-badge");
const statOnline = document.getElementById("stat-online");
const statOnlineSub = document.getElementById("stat-online-sub");
const statTabs = document.getElementById("stat-tabs");
const statLocked = document.getElementById("stat-locked");
const statMode = document.getElementById("stat-mode");
const statModeSub = document.getElementById("stat-mode-sub");
const screensSearchInput = document.getElementById("screens-search");
const screensFilterSeg = document.getElementById("screens-filter");
const quickLockAllBtn = document.getElementById("quick-lock-all-btn");
const quickUnlockAllBtn = document.getElementById("quick-unlock-all-btn");
const quickMessageBtn = document.getElementById("quick-message-btn");
const studentsSearchInput = document.getElementById("students-search");
const tabMgmtSearch = document.getElementById("tab-mgmt-search");
const tabMgmtDomains = document.getElementById("tab-mgmt-domains");
const tabMgmtList = document.getElementById("tab-mgmt-list");
const controlStudentList = document.getElementById("control-student-list");
const controlSelectedCount = document.getElementById("control-selected-count");
const controlOpenUrlInput = document.getElementById("control-open-url");
const controlMessageInput = document.getElementById("control-message");
const onlyAllowedToggle = document.getElementById("only-allowed-toggle");
const onlyAllowedSitesInput = document.getElementById("only-allowed-sites");
const onlyAllowedCard = document.getElementById("only-allowed-card");
const blockAiOverviewToggle = document.getElementById("block-ai-overview-toggle");
const enforceSafeSearchToggle = document.getElementById("enforce-safesearch-toggle");
const blockedKeywordsInput = document.getElementById("blocked-keywords");
const categoryChips = document.getElementById("category-chips");
const saveBlockingBtn = document.getElementById("save-blocking-btn");
const historyEventSeg = document.getElementById("history-event-filter");
const historyStudentFilter = document.getElementById("history-student-filter");
const historyGlobalSearch = document.getElementById("history-search");
const historyList = document.getElementById("history-list");
const historyStatVisits = document.getElementById("history-stat-visits");
const historyStatDeleted = document.getElementById("history-stat-deleted");
const historyStatDomains = document.getElementById("history-stat-domains");
const promptModal = document.getElementById("prompt-modal");
const promptModalTitle = document.getElementById("prompt-modal-title");
const promptModalHelp = document.getElementById("prompt-modal-help");
const promptModalInput = document.getElementById("prompt-modal-input");
const promptModalOk = document.getElementById("prompt-modal-ok");
const promptModalCancel = document.getElementById("prompt-modal-cancel");
const toastStack = document.getElementById("toast-stack");
let lastViewEntries = [];
let screensFilter = "all";
let historyEventFilter = "all";
let settingsFormDirty = false;
const controlSelection = new Set();

let currentUser = null;
let userProfile = null;
let classRefPath = "";
let classroomData = null;
let selectedStudentContext = null;
let adminContext = null;
let districtsCache = {};
let pendingCache = {};
let classroomsCache = {};
let managedClassroomId = null;
let pendingStudentsCache = {};
let teacherClassesCache = {};
let usersCache = {};

let stopUserWatcher = null;
let stopClassroomWatcher = null;
let stopPendingWatcher = null;
let stopDistrictsWatcher = null;
let stopAdminClassroomsWatcher = null;
let stopPendingStudentsWatcher = null;
let stopTeacherClassesWatcher = null;
let stopTeacherDistrictWatcher = null;
let stopUsersWatcher = null;
let stopDistrictLogsWatcher = null;
let stopDistrictInvitesWatcher = null;
let stopDistrictRequestsWatcher = null;
let lastApprovedState = false;
let teacherHeartbeatTimer = null;
let activeTeacherClassId = null;
let viewingAllClassrooms = false;
let allClassroomSelection = new Set();
let lastWelcomeEmail = "";
let showingStudentHistory = false;
let districtLogsCache = {};
let districtInvitesCache = {};
let districtRequestsCache = {};
let adminInsightsTab = "dashboard";
let districtScreenTimeCache = [];
let selectedDistrictStudentKey = null;
let districtStudentsCache = {};
let stopDistrictStudentsWatcher = null;
const STUDENT_OFFLINE_TIMEOUT_MS = 20000;

const tabs = document.querySelectorAll(".tab-btn");

tabs.forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.classList.contains("hidden")) return;
    activateTab(btn.dataset.tab);
  });
});

settingsToggles.forEach((toggle) => {
  toggle.addEventListener("click", () => {
    const group = toggle.closest(".settings-group");
    if (group) {
      group.classList.toggle("collapsed");
    }
  });
});

// Main site: Sign in finds your district (or goes straight to the one you used).
// District pages show their own sign-in form.
const districtFinder = hostSlug ? null : initDistrictFinder({ db, openButton: authTopSigninBtn });
document.querySelectorAll("[data-open-finder]").forEach((link) => link.addEventListener("click", (event) => {
  event.preventDefault();
  districtFinder?.open();
}));
if (hostSlug) {
  authTopSigninBtn?.addEventListener("click", () => {
    document.getElementById("auth-login-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
    authEmailInput?.focus();
  });
}
authLoginBtn?.addEventListener("click", handleEmailPasswordLogin);
authPasswordInput?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    handleEmailPasswordLogin();
  }
});
logoutBtn.addEventListener("click", async () => {
  // Signing out on purpose: the main site stops sending you to your district.
  forgetDistrict();
  await signOut(auth);
});
completeSetupBtn.addEventListener("click", createClassroomForTeacher);
saveSettingsBtn.addEventListener("click", saveClassroomSettings);
refreshScreensBtn.addEventListener("click", renderClassroomViews);
copyClassLinkBtn.addEventListener("click", copyClassLink);
openTestModeBtn.addEventListener("click", () => activateTab("tests"));
chooseClassroomBtn.addEventListener("click", showClassPicker);
openCreateDistrictBtn.addEventListener("click", () => {
  createDistrictModal.classList.remove("hidden");
});
cancelCreateDistrictBtn.addEventListener("click", () => {
  createDistrictModal.classList.add("hidden");
});
createDistrictBtn.addEventListener("click", createDistrict);
document.getElementById("district-address-save")?.addEventListener("click", saveDistrictAddress);
document.getElementById("district-address-copy")?.addEventListener("click", copyDistrictAddress);
document.getElementById("district-address-input")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") saveDistrictAddress();
});
districtNameInput?.addEventListener("input", () => {
  const slugInput = document.getElementById("district-slug-input");
  if (slugInput && !slugInput.dataset.edited) slugInput.value = suggestSlug(districtNameInput.value);
});
document.getElementById("district-slug-input")?.addEventListener("input", (event) => {
  event.target.dataset.edited = event.target.value ? "1" : "";
});
copyStudentLinkBtn.addEventListener("click", copyStudentLink);
newStudentLinkBtn.addEventListener("click", makeStudentLink);
saveDistrictSettingsBtn.addEventListener("click", saveDistrictGlobalSettings);
districtAllowlistToggle.addEventListener("change", () => {
  districtAllowlistLinksWrap.classList.remove("hidden");
});
closeManagedClassroomBtn.addEventListener("click", closeManagedClassroom);
closeDistrictTeachersBtn.addEventListener("click", () => {
  districtTeachersModal.classList.add("hidden");
});
closeScreenModal.addEventListener("click", () => {
  selectedStudentContext = null;
  showingStudentHistory = false;
  if (historyFilterSelect) historyFilterSelect.value = "all";
  if (historySearchInput) historySearchInput.value = "";
  updateHistoryControlsVisibility();
  if (toggleHistoryBtn) {
    toggleHistoryBtn.textContent = "View History";
    toggleHistoryBtn.classList.remove("active");
  }
  screenModal.classList.add("hidden");
});

toggleHistoryBtn?.addEventListener("click", () => {
  if (!selectedStudentContext) return;
  showingStudentHistory = !showingStudentHistory;
  toggleHistoryBtn.textContent = showingStudentHistory ? "View Open Tabs" : "View History";
  toggleHistoryBtn.classList.toggle("active", showingStudentHistory);
  updateHistoryControlsVisibility();

  const focusedStudent = viewingAllClassrooms
    ? teacherClassesCache
        .find((room) => room.classId === selectedStudentContext.classId)
        ?.students?.[selectedStudentContext.studentId]
    : classroomData?.students?.[selectedStudentContext.studentId];

  if (focusedStudent) {
    renderStudentModalPanel(focusedStudent);
  }
});

historyFilterSelect?.addEventListener("change", () => {
  if (!showingStudentHistory || !selectedStudentContext) return;
  rerenderFocusedStudentModalPanel();
});

historySearchInput?.addEventListener("input", () => {
  if (!showingStudentHistory || !selectedStudentContext) return;
  rerenderFocusedStudentModalPanel();
});

districtDashboardTabBtn?.addEventListener("click", () => {
  setAdminInsightsTab("dashboard");
});

districtScreentimeTabBtn?.addEventListener("click", () => {
  setAdminInsightsTab("screentime");
});

districtScreentimeSearch?.addEventListener("input", () => {
  renderDistrictStudentScreenTimeList();
});

districtRosterSearch?.addEventListener("input", () => {
  renderDistrictStudentRoster();
});

// ---- District admin views (Overview, People, Classrooms, Students, Policies, Districts)
const ADMIN_VIEWS = ["overview", "people", "schools", "classrooms", "students", "policies", "settings", "districts"];
let currentAdminView = "overview";
try {
  const saved = sessionStorage.getItem("antiblocked.adminView");
  if (ADMIN_VIEWS.includes(saved)) currentAdminView = saved;
} catch { /* storage blocked */ }

function isAdminViewAllowed(view) {
  if (!ADMIN_VIEWS.includes(view)) return false;
  return view !== "districts" || adminContext?.role === "super_admin";
}

function showAdminView(view, { scroll = true } = {}) {
  if (!isAdminViewAllowed(view)) view = "overview";
  currentAdminView = view;
  try { sessionStorage.setItem("antiblocked.adminView", view); } catch { /* ignore */ }
  document.querySelectorAll("[data-admin-view-panel]").forEach((panel) => {
    panel.classList.toggle("hidden", panel.dataset.adminViewPanel !== view);
  });
  document.querySelectorAll(".admin-view-tab").forEach((tab) => {
    const on = tab.dataset.adminView === view;
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", String(on));
  });
  updateAdminNavActive("admin");
  if (scroll) document.querySelector("#admin-tab .admin-views-nav")?.scrollIntoView({ block: "nearest" });
}

function updateAdminNavActive(tabName) {
  adminSidebarButtons.forEach((btn) => {
    const on = btn.dataset.tab
      ? btn.dataset.tab === tabName
      : tabName === "admin" && btn.dataset.adminView === currentAdminView;
    btn.classList.toggle("active", on);
  });
}

adminSidebarButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const tabTarget = btn.getAttribute("data-tab");
    if (tabTarget) {
      activateTab(tabTarget);
      return;
    }
    activateTab("admin");
    showAdminView(btn.dataset.adminView);
  });
});
document.querySelectorAll(".admin-view-tab").forEach((tab) => {
  tab.addEventListener("click", () => showAdminView(tab.dataset.adminView, { scroll: false }));
});
document.getElementById("admin-tab")?.addEventListener("click", (event) => {
  const target = event.target.closest("[data-admin-goto]");
  if (target) showAdminView(target.dataset.adminGoto);
});

// ---- Category chips (drive the hidden multi-select the save code reads)
const districtCategoryChips = document.getElementById("district-category-chips");
function renderCategoryChips() {
  if (!districtCategoryChips || !districtBlockedCategoriesSelect) return;
  districtCategoryChips.innerHTML = "";
  Array.from(districtBlockedCategoriesSelect.options).forEach((option) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `category-chip${option.selected ? " on" : ""}`;
    chip.setAttribute("aria-pressed", String(option.selected));
    chip.disabled = districtBlockedCategoriesSelect.disabled;
    chip.innerHTML = '<span class="category-chip-box" aria-hidden="true"></span><span></span>';
    chip.lastChild.textContent = option.textContent;
    chip.addEventListener("click", () => {
      option.selected = !option.selected;
      renderCategoryChips();
      markPoliciesDirty();
    });
    districtCategoryChips.appendChild(chip);
  });
}

const policyDirtyNote = document.getElementById("policy-dirty-note");
function markPoliciesDirty(dirty = true) {
  if (!policyDirtyNote) return;
  policyDirtyNote.textContent = dirty ? "You have unsaved changes." : "Changes apply to every classroom after you save.";
  policyDirtyNote.classList.toggle("dirty", dirty);
}
document.getElementById("district-settings-panel")?.addEventListener("input", () => markPoliciesDirty());
document.getElementById("district-settings-panel")?.addEventListener("change", (event) => {
  if (event.target.matches("input[type=checkbox]")) markPoliciesDirty();
});

// ---- Needs attention + nav counts
function setAdminCount(key, count) {
  document.querySelectorAll(`[data-admin-count="${key}"]`).forEach((el) => {
    el.textContent = count > 99 ? "99+" : String(count);
    el.classList.toggle("hidden", !count);
  });
}

function renderAdminAttention() {
  const list = document.getElementById("admin-attention-list");
  if (!list || !adminContext) return;
  const isOwner = adminContext.role === "super_admin";
  const scopeDistrictId = getAdminScopeDistrictId();

  const pendingTeachers = Object.keys(pendingCache || {}).length;
  const waitingStudents = Object.values(districtStudentsCache || {})
    .filter((student) => !getDistrictClassroomById(student?.assignedClassId)).length;
  const districtRequests = isOwner
    ? Object.values(districtRequestsCache || {}).filter((r) => (r?.status || "pending") === "pending").length
    : 0;
  const classrooms = Object.values(classroomsCache || {})
    .filter((room) => !scopeDistrictId || room?.districtId === scopeDistrictId).length;

  setAdminCount("people", pendingTeachers);
  setAdminCount("students", waitingStudents);
  setAdminCount("districts", districtRequests);

  const items = [];
  if (isOwner && districtRequests) {
    items.push({ tone: "warn", count: districtRequests, text: `district subscription${districtRequests === 1 ? "" : "s"} waiting for review`, action: "Review", view: "districts" });
  }
  if (isOwner && !scopeDistrictId) {
    items.push({ tone: "info", text: "Open a district to manage its people, classrooms and policies.", action: "Choose district", view: "districts" });
  }
  if (pendingTeachers) {
    items.push({ tone: "warn", count: pendingTeachers, text: `teacher${pendingTeachers === 1 ? "" : "s"} waiting for approval`, action: "Review", view: "people" });
  }
  if (scopeDistrictId && waitingStudents) {
    items.push({ tone: "info", count: waitingStudents, text: `student${waitingStudents === 1 ? "" : "s"} joined but not in a classroom yet`, action: "View students", view: "students" });
  }
  if (scopeDistrictId && !classrooms) {
    items.push({ tone: "info", text: "No classrooms yet. Invite teachers; they create classrooms from their dashboard.", action: "Invite teachers", view: "people" });
  }

  list.innerHTML = "";
  if (!items.length) {
    list.innerHTML = '<div class="attention-row ok"><span class="attention-dot"></span><span class="attention-text">You’re all caught up.</span></div>';
    return;
  }
  items.forEach((item) => {
    const row = document.createElement("div");
    row.className = `attention-row ${item.tone}`;
    row.innerHTML = '<span class="attention-dot"></span><span class="attention-text"></span>';
    const text = row.querySelector(".attention-text");
    if (item.count) {
      const strong = document.createElement("strong");
      strong.textContent = `${item.count} `;
      text.appendChild(strong);
    }
    text.appendChild(document.createTextNode(item.text));
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn";
    btn.textContent = item.action;
    btn.dataset.adminGoto = item.view;
    row.appendChild(btn);
    list.appendChild(row);
  });
}

createDistrictInviteBtn?.addEventListener("click", createDistrictInvite);
window.addEventListener("beforeunload", () => {
  stopTeacherHeartbeat();
});
newClassBtn.addEventListener("click", () => {
  classCreateModal.classList.remove("hidden");
  renderClassStudentsPicker();
});
viewAllClassesBtn.addEventListener("click", openAllClassroomsView);
closeClassPickerBtn.addEventListener("click", () => {
  if (!activeTeacherClassId && !viewingAllClassrooms) {
    statusBanner.textContent = "Select a classroom or open an all-classrooms view to continue.";
    return;
  }
  hideClassPickerPage();
});
cancelClassCreateBtn.addEventListener("click", () => {
  classCreateModal.classList.add("hidden");
});
createClassBtn.addEventListener("click", createClassFromPicker);
openAddStudentsBtn.addEventListener("click", () => {
  addStudentsList.innerHTML = "";
  const search = document.getElementById("add-students-search");
  search.value = "";
  renderAddStudentsPicker();
  addStudentsModal.classList.remove("hidden");
  setTimeout(() => search.focus(), 30);
});
document.getElementById("add-students-search").addEventListener("input", renderAddStudentsPicker);
document.getElementById("class-students-search").addEventListener("input", renderClassStudentsPicker);
addStudentsList.addEventListener("change", updateAddStudentsCount);
document.getElementById("add-students-all").addEventListener("change", (event) => {
  addStudentsList.querySelectorAll("input[type=checkbox]").forEach((box) => { box.checked = event.target.checked; });
  updateAddStudentsCount();
});
cancelAddStudentsBtn.addEventListener("click", () => {
  addStudentsModal.classList.add("hidden");
});
confirmAddStudentsBtn.addEventListener("click", addSelectedStudentsToCurrentClass);

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  cleanupAllWatchers();
  stopTeacherHeartbeat();
  classRefPath = "";
  classroomData = null;
  userProfile = null;
  adminContext = null;
  managedClassroomId = null;
  lastApprovedState = false;
  activeTeacherClassId = null;
  viewingAllClassrooms = false;
  allClassroomSelection = new Set();
  selectedStudentContext = null;

  if (!user) {
    authView.classList.remove("hidden");
    appView.classList.add("hidden");
    welcomeOverlay.classList.add("hidden");
    topbarRole.textContent = "";
    lastWelcomeEmail = "";
    return;
  }

  if (hostSlug && !(await allowedOnDistrictPage(user))) return;
  // Remembered: the main site's Sign in sends you back here, and this page
  // signs you in by itself (the session is kept on this device).
  if (hostSlug && readRememberChoice()) rememberDistrict(hostSlug);

  // Signed in from the district search's email form: close it, or the page
  // stays scroll-locked behind it.
  districtFinder?.close();
  document.body.classList.remove("lp-modal-open");
  authView.classList.add("hidden");
  appView.classList.remove("hidden");
  userPill.textContent = user.email;
  if (userAvatar) userAvatar.textContent = String(user.displayName || user.email || "A").trim().charAt(0).toUpperCase();
  teacherNameInput.value = user.displayName || "";
  await playWelcomeSequence(user);

  if (normalizeEmail(user.email) === normalizeEmail(SUPER_ADMIN_EMAIL)) {
    await ensureSuperAdminRecord(user);
    await showSuperAdminPanel();
    return;
  }

  await mountUserFlow(user);
});

async function handleEmailPasswordLogin() {
  const email = normalizeEmail(authEmailInput?.value || "");
  const password = String(authPasswordInput?.value || "");

  if (!email || !password) {
    setAuthMessage("Enter both email and password.");
    return;
  }

  setAuthMessage("Signing in...");
  const remember = document.getElementById("auth-remember")?.checked !== false;
  saveRememberChoice(remember);
  try {
    // Remembered sign-ins last on this device; otherwise until the browser closes.
    await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
    await signInWithEmailAndPassword(auth, email, password);
    setAuthMessage("");
  } catch (error) {
    setAuthError(error);
  }
}

function formatWelcomeName(user) {
  const raw = String(user?.displayName || "").trim();
  if (!raw) {
    const fallback = String(user?.email || "Teacher").split("@")[0];
    return `Welcome, ${fallback}`;
  }

  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return `Welcome, ${parts[0]}`;
  }

  const firstName = parts[0];
  const lastName = parts[parts.length - 1];
  return `Welcome, ${lastName}, ${firstName}`;
}

async function playWelcomeSequence(user) {
  const email = normalizeEmail(user?.email || "");
  if (!email || lastWelcomeEmail === email) return;

  lastWelcomeEmail = email;
  welcomeTitle.textContent = formatWelcomeName(user);
  await runLoadingSequence();
}

function delay(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function ensureSuperAdminRecord(user) {
  await set(ref(db, `users/${user.uid}`), {
    email: user.email,
    displayName: user.displayName || "Super Admin",
    role: "super_admin",
    approved: true,
    districtId: null,
    districtName: "All districts",
    updatedAt: Date.now()
  });
}

function setPendingCopy(profile) {
  const title = pendingView?.querySelector("h3");
  const text = pendingView?.querySelector("p");
  if (!title || !text) return;
  pendingView.querySelector(".pending-billing-link")?.remove();
  const status = profile?.billingStatus;
  let link = null;
  if (status === "checkout") {
    title.textContent = "Finish your subscription";
    text.textContent = "Your account is created, but checkout wasn't completed. Finish paying to set up your district or classroom.";
    link = "Finish checkout";
  } else if (["canceled", "unpaid", "incomplete_expired"].includes(status)) {
    title.textContent = "Your subscription has ended";
    text.textContent = "Renew your plan to get back into the dashboard. Your classrooms and settings are kept.";
    link = "Renew plan";
  } else if (status === "active" && profile?.role === "admin") {
    title.textContent = "Your district is under review";
    text.textContent = "Payment received. AntiBlocked is reviewing your district, usually within one business day. This page opens on its own once it's approved.";
  } else {
    title.textContent = "Account pending approval";
    text.textContent = "Your account is waiting for a district administrator to assign you and approve access. This page updates on its own.";
  }
  if (link) {
    const a = document.createElement("a");
    a.className = "btn primary pending-billing-link";
    a.href = "./subscription.html";
    a.textContent = link;
    a.style.marginTop = "16px";
    a.style.display = "inline-flex";
    pendingView.appendChild(a);
  }
}

async function mountUserFlow(user) {
  const userRef = ref(db, `users/${user.uid}`);
  let snap;
  try {
    snap = await get(userRef);
  } catch (error) {
    handleDatabasePermissionError(error);
    return;
  }

  if (!snap.exists()) {
    try {
      await set(userRef, {
        email: user.email,
        displayName: user.displayName || "",
        role: "teacher",
        approved: false,
        districtId: null,
        districtName: "",
        updatedAt: Date.now()
      });

      await set(ref(db, `pendingTeachers/${user.uid}`), {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || "",
        requestedAt: Date.now()
      });
    } catch (error) {
      handleDatabasePermissionError(error);
      return;
    }
  }

  stopUserWatcher = onValue(userRef, async (profileSnap) => {
    userProfile = profileSnap.val() || {};
    const justApproved = !lastApprovedState && Boolean(userProfile.approved);
    lastApprovedState = Boolean(userProfile.approved);

    if (userProfile.role === "super_admin") {
      await showSuperAdminPanel();
      return;
    }

    const billingBlocked = ["checkout", "canceled", "unpaid", "incomplete_expired"].includes(userProfile.billingStatus);
    if (!userProfile.approved || billingBlocked) {
      resetMainPanels();
      setPendingCopy(userProfile);
      topbarRole.textContent = billingBlocked ? "Role: Subscription needed" : "Role: Pending Approval";
      statusBanner.textContent = billingBlocked
        ? "Finish or renew your subscription to open the dashboard."
        : "Waiting for district assignment and approval.";
      setupModal.classList.add("hidden");
      hideClassPickerPage();
      classCreateModal.classList.add("hidden");
      addStudentsModal.classList.add("hidden");
      setRoleUI("pending");
      return;
    }

    if (userProfile.role === "admin") {
      topbarRole.textContent = `Role: District Admin (${userProfile.districtName || "No district"})`;
      statusBanner.textContent = "Open a district classroom to manage Screens, Students, and Settings.";
      setupModal.classList.add("hidden");
      setRoleUI("admin");
      await mountAdminPanel(userProfile);
      return;
    }

    topbarRole.textContent = `Role: Teacher (${userProfile.districtName || "No district"})`;
    statusBanner.textContent = "Approved.";
    setRoleUI("teacher");
    cleanupAdminWatchers();
    watchPendingStudents();
    watchTeacherClasses();
    watchTeacherDistrict();
    listSelfAsTeacher(db, currentUser.uid, userProfile);

    if (viewingAllClassrooms && allClassroomSelection.size) {
      classRefPath = "";
      classroomData = null;
      stopTeacherHeartbeat();
      renderCurrentViewLabel();
      renderClassroomViews();
      return;
    }

    if (!activeTeacherClassId) {
      if (justApproved) {
        statusBanner.textContent = "Approved. Select or create a classroom to continue.";
      }
      showClassPicker();
      stopTeacherHeartbeat();
      return;
    }

    classRefPath = `classrooms/${activeTeacherClassId}`;
    startTeacherHeartbeat(activeTeacherClassId);
    renderCurrentViewLabel();
    watchClassroom();
  });
}

function setRoleUI(role) {
  resetMainPanels();
  const showTeacherTabs = role === "teacher" || role === "admin_manage";
  const showAdminTab = role === "admin" || role === "admin_manage";
  const showLogsTab = role === "admin" || role === "admin_manage";

  screensTabBtn.classList.toggle("hidden", !showTeacherTabs);
  studentsTabBtn.classList.toggle("hidden", !showTeacherTabs);
  settingsTabBtn.classList.toggle("hidden", !showTeacherTabs);
  adminTabBtn.classList.toggle("hidden", !showAdminTab);
  logsTabBtn.classList.toggle("hidden", !showLogsTab);
  forceSectionVisibility(role);

  if (role === "teacher" || role === "admin_manage") {
    if (document.querySelector(".tab-btn.active")?.dataset.tab === "admin") {
      activateTab("screens");
    }
    if (!document.querySelector(".tab-btn.active") || document.querySelector(".tab-btn.active").classList.contains("hidden")) {
      activateTab("screens");
    }
  } else if (role === "admin") {
    activateTab("admin");
  } else {
    document.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("active"));
    statusBanner.textContent = "Waiting for approval.";
  }
}

function resetMainPanels() {
  pendingView.classList.add("hidden");
  screensTab.classList.add("hidden");
  studentsTab.classList.add("hidden");
  settingsTab.classList.add("hidden");
  adminTab.classList.add("hidden");
  logsTab.classList.add("hidden");
  screensTabBtn.classList.add("hidden");
  studentsTabBtn.classList.add("hidden");
  settingsTabBtn.classList.add("hidden");
  adminTabBtn.classList.add("hidden");
  logsTabBtn.classList.add("hidden");
  adminSidebarLinks?.classList.add("hidden");
  teacherNav?.classList.add("hidden");
  teacherOnlyTabButtons.forEach((btn) => btn.classList.add("hidden"));
  TEACHER_EXTRA_TABS.forEach((tab) => tab?.classList.add("hidden"));
  document.querySelectorAll(".tab-btn").forEach((btn) => btn.classList.remove("active"));
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("active"));
}

function forceSectionVisibility(role) {
  const showTeacher = role === "teacher" || role === "admin_manage";
  const showAdmin = role === "admin" || role === "admin_manage";
  const showLogs = role === "admin" || role === "admin_manage";
  const showPending = role === "pending";

  screensTab.classList.toggle("hidden", !showTeacher);
  studentsTab.classList.toggle("hidden", !showTeacher);
  settingsTab.classList.toggle("hidden", !showTeacher);
  adminTab.classList.toggle("hidden", !showAdmin);
  logsTab.classList.toggle("hidden", !showLogs);
  pendingView.classList.toggle("hidden", !showPending);
  adminSidebarLinks?.classList.toggle("hidden", !showAdmin);
  teacherNav?.classList.toggle("hidden", !showTeacher);
  teacherOnlyTabButtons.forEach((btn) => btn.classList.toggle("hidden", !showTeacher));
  TEACHER_EXTRA_TABS.forEach((tab) => tab?.classList.toggle("hidden", !showTeacher));
}

function activateTab(tabName) {
  document.querySelectorAll(".tab-btn").forEach((btn) => btn.classList.remove("active"));
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("active"));

  const targetBtn = document.querySelector(`.tab-btn[data-tab="${tabName}"]`);
  const targetTab = document.getElementById(`${tabName}-tab`);

  if (targetBtn && !targetBtn.classList.contains("hidden")) targetBtn.classList.add("active");
  if (targetTab) targetTab.classList.add("active");
  updateAdminNavActive(tabName);
  engage.onTab(tabName);
}

async function showSuperAdminPanel() {
  resetMainPanels();
  topbarRole.textContent = "AntiBlocked Owner";
  statusBanner.textContent = "Owner console enabled.";
  forceSectionVisibility("admin");
  setupModal.classList.add("hidden");
  hideClassPickerPage();
  classCreateModal.classList.add("hidden");
  addStudentsModal.classList.add("hidden");
  adminTabBtn.classList.remove("hidden");
  logsTabBtn.classList.remove("hidden");
  activateTab("admin");
  await mountAdminPanel({ role: "super_admin", districtId: null, districtName: "All districts" });
}

async function mountAdminPanel(profile) {
  adminContext = {
    role: profile.role,
    districtId: profile.role === "super_admin" ? null : profile.districtId || null,
    districtName: profile.role === "super_admin" ? "All districts" : profile.districtName || "Unknown district",
    activeDistrictId: profile.role === "super_admin" ? null : profile.districtId || null
  };

  openCreateDistrictBtn.classList.toggle("hidden", adminContext.role !== "super_admin");
  const isSuperAdmin = adminContext.role === "super_admin";
  superAdminKicker?.classList.toggle("hidden", !isSuperAdmin);
  superAdminConsole?.classList.toggle("hidden", !isSuperAdmin);
  districtRequestsPanel?.classList.toggle("hidden", !isSuperAdmin);
  document.querySelectorAll(".owner-only").forEach((el) => el.classList.toggle("hidden", !isSuperAdmin));
  showAdminView(isSuperAdmin && !adminContext.activeDistrictId && currentAdminView === "overview" ? "districts" : currentAdminView, { scroll: false });
  if (adminPanelTitle) {
    adminPanelTitle.textContent = isSuperAdmin ? "Anton’s District Console" : "District Administrator Panel";
  }
  if (adminPanelDescription) {
    adminPanelDescription.textContent = isSuperAdmin
      ? "Review incoming district subscriptions, accept districts, and manage every AntiBlocked organization."
      : "Manage users, approvals, and district-wide access policies across your AntiBlocked organization.";
  }
  managedClassroomBar.classList.toggle("hidden", !managedClassroomId);
  studentLinkBar.classList.add("hidden");

  cleanupAdminWatchers();

  // Database rules only let the super admin read every district, classroom and user.
  // A district admin reads their own district's records.
  const ownDistrictId = adminContext.districtId || "";
  const districtsSource = isSuperAdminContext() ? ref(db, "districts") : ref(db, `districts/${ownDistrictId || "_none"}`);
  stopDistrictsWatcher = onValue(districtsSource, (snapshot) => {
    districtsCache = isSuperAdminContext()
      ? snapshot.val() || {}
      : (snapshot.exists() ? { [ownDistrictId]: snapshot.val() } : {});
    if (adminContext.role === "super_admin" && !adminContext.activeDistrictId) {
      const firstDistrictId = Object.keys(districtsCache)[0] || null;
      if (firstDistrictId) adminContext.activeDistrictId = firstDistrictId;
    }
    renderDistrictList();
    renderPendingApprovals();
    renderDistrictClassrooms();
    renderStudentLink();
    renderAdminStats();
    renderDistrictSettingsPanel();
    watchDistrictLogs();
    watchDistrictInvites();
    watchDistrictRequests();
    watchDistrictStudents();
    renderDistrictInsights();
    renderSuperAdminConsole();
  });

  stopPendingWatcher = onValue(ref(db, "pendingTeachers"), (snapshot) => {
    pendingCache = snapshot.val() || {};
    renderPendingApprovals();
    renderAdminStats();
    renderDistrictInsights();
    renderSuperAdminConsole();
  });

  stopAdminClassroomsWatcher = onValue(districtScopedRef("classrooms"), (snapshot) => {
    classroomsCache = snapshot.val() || {};
    renderDistrictClassrooms();
    renderDistrictStudentRoster();
    renderAdminStats();
    renderDistrictInsights();
    renderSuperAdminConsole();
  });

  watchDistrictStudents();

  stopUsersWatcher = onValue(districtScopedRef("users"), (snapshot) => {
    usersCache = snapshot.val() || {};
    schools.setPeople(usersCache);
    listTeachersOnce();
    renderAdminStats();
    renderDistrictInsights();
    renderSuperAdminConsole();
  });

  setAdminInsightsTab("dashboard");
  renderDistrictInsights();

  setupModal.classList.add("hidden");
  if (!managedClassroomId) {
    classRefPath = "";
    classroomData = null;
    if (stopClassroomWatcher) {
      stopClassroomWatcher();
      stopClassroomWatcher = null;
    }
    stopTeacherHeartbeat();
  }
}

function renderAdminStats() {
  if (!adminDistrictCount || !adminPendingCount || !adminTeacherCount || !adminClassroomCount) return;

  const districtEntries = Object.entries(districtsCache || {});
  const pendingCount = Object.keys(pendingCache || {}).length;
  const scopeDistrictId = getAdminScopeDistrictId();
  schools.setDistrict(scopeDistrictId || "");
  districtSettings.setDistrict(scopeDistrictId || "", scopeDistrictId ? districtsCache[scopeDistrictId] : null);

  const teacherCount = Object.values(usersCache || {}).filter((user) => {
    if (!(user?.approved && user?.role === "teacher")) return false;
    if (!scopeDistrictId) return true;
    return user?.districtId === scopeDistrictId;
  }).length;

  const classroomCount = Object.values(classroomsCache || {}).filter((room) => {
    if (!scopeDistrictId) return true;
    return room?.districtId === scopeDistrictId;
  }).length;

  // Owners see how many districts there are; a district admin sees its students instead.
  const firstCard = adminDistrictCount.closest(".stat-card");
  if (adminContext?.role === "super_admin") {
    adminDistrictCount.textContent = String(districtEntries.length);
    firstCard?.querySelector(".stat-label")?.replaceChildren("Districts");
    firstCard?.querySelector(".stat-sub")?.replaceChildren("active");
    if (firstCard) firstCard.dataset.adminGoto = "districts";
  } else {
    adminDistrictCount.textContent = String(Object.keys(districtStudentsCache || {}).length);
    firstCard?.querySelector(".stat-label")?.replaceChildren("Students");
    firstCard?.querySelector(".stat-sub")?.replaceChildren("joined this district");
    if (firstCard) firstCard.dataset.adminGoto = "students";
  }
  adminPendingCount.textContent = String(pendingCount);
  adminTeacherCount.textContent = String(teacherCount);
  adminClassroomCount.textContent = String(classroomCount);
  renderAdminAttention();
}

function watchDistrictRequests() {
  if (stopDistrictRequestsWatcher) {
    stopDistrictRequestsWatcher();
    stopDistrictRequestsWatcher = null;
  }

  if (adminContext?.role !== "super_admin") {
    districtRequestsCache = {};
    renderDistrictRequests();
    return;
  }

  stopDistrictRequestsWatcher = onValue(ref(db, "districtRequests"), (snapshot) => {
    districtRequestsCache = snapshot.val() || {};
    renderDistrictRequests();
    renderSuperAdminConsole();
  });
}

function renderSuperAdminConsole() {
  if (adminContext?.role !== "super_admin" || !superAdminConsoleStats) return;

  const districts = Object.values(districtsCache || {});
  const pendingRequests = Object.values(districtRequestsCache || {})
    .filter((request) => request?.status === "pending").length;
  const activeDistricts = districts.filter((district) => district?.status !== "pending" && district?.status !== "declined").length;
  const totalStudents = Object.values(classroomsCache || {})
    .reduce((count, classroom) => count + Object.values(classroom?.students || {}).filter((student) => student?.active).length, 0);

  superAdminConsoleStats.innerHTML = "";
  [
    ["Active districts", activeDistricts],
    ["Awaiting review", pendingRequests],
    ["Classrooms", Object.keys(classroomsCache || {}).length],
    ["Students monitored", totalStudents]
  ].forEach(([label, value]) => {
    const stat = document.createElement("div");
    stat.className = "super-admin-console-stat";
    stat.innerHTML = `<span>${label}</span><strong>${value}</strong>`;
    superAdminConsoleStats.appendChild(stat);
  });
}

function renderDistrictRequests() {
  if (!districtRequestsList) return;
  renderAdminAttention();
  districtRequestsList.innerHTML = "";

  if (adminContext?.role !== "super_admin") return;
  const requests = Object.entries(districtRequestsCache || {})
    .map(([requestId, request]) => ({ requestId, ...request }))
    .sort((a, b) => (b?.createdAt || 0) - (a?.createdAt || 0));

  if (!requests.length) {
    districtRequestsList.innerHTML = '<p class="admin-empty">No district requests yet.</p>';
    return;
  }

  requests.forEach((request) => {
    const row = document.createElement("div");
    row.className = "admin-row district-request-row";
    const status = request?.status || "pending";
    const studentCount = Number(request?.subscription?.students || 0);
    const amount = Number(request?.subscription?.amount || 0).toLocaleString(undefined, {
      style: "currency",
      currency: "USD"
    });

    const left = document.createElement("div");
    left.className = "admin-row-main";
    left.innerHTML = `
      <div class="admin-row-title">${sanitizeText(request?.districtName || "Unnamed District")}</div>
      <div class="admin-row-subtitle">${sanitizeText(request?.adminEmail || "No admin email")} · ${studentCount} students · ${amount}</div>
      <div class="admin-row-subtitle">Status: ${status} · ${request?.createdAt ? new Date(request.createdAt).toLocaleString() : "Unknown time"}</div>
    `;

    const controls = document.createElement("div");
    controls.className = "approval-controls admin-row-actions";

    if (status === "pending") {
      const acceptBtn = document.createElement("button");
      acceptBtn.className = "btn primary";
      acceptBtn.textContent = "Accept district";
      acceptBtn.addEventListener("click", () => acceptDistrictRequest(request));

      const declineBtn = document.createElement("button");
      declineBtn.className = "btn danger";
      declineBtn.textContent = "Decline";
      declineBtn.addEventListener("click", () => declineDistrictRequest(request));

      controls.appendChild(acceptBtn);
      controls.appendChild(declineBtn);
    } else {
      const state = document.createElement("span");
      state.className = `district-request-state ${status}`;
      state.textContent = status;
      controls.appendChild(state);
    }

    row.appendChild(left);
    row.appendChild(controls);
    districtRequestsList.appendChild(row);
  });
}

async function acceptDistrictRequest(request) {
  if (!request?.districtId || !request?.requestId) return;
  const district = districtsCache?.[request.districtId] || {};

  await update(ref(db, `districts/${request.districtId}`), {
    status: "active",
    acceptedAt: Date.now(),
    acceptedBy: currentUser?.uid || "",
    updatedAt: Date.now()
  });
  await update(ref(db, `districtRequests/${request.requestId}`), {
    status: "accepted",
    acceptedAt: Date.now(),
    acceptedBy: currentUser?.uid || ""
  });
  if (request.adminUid) {
    await update(ref(db, `users/${request.adminUid}`), {
      approved: true,
      role: "admin",
      districtId: request.districtId,
      districtName: district.name || request.districtName || "District",
      updatedAt: Date.now()
    });
  }

  statusBanner.textContent = `Accepted district: ${district.name || request.districtName || "District"}.`;
}

async function declineDistrictRequest(request) {
  if (!request?.districtId || !request?.requestId) return;
  await update(ref(db, `districts/${request.districtId}`), {
    status: "declined",
    declinedAt: Date.now(),
    declinedBy: currentUser?.uid || "",
    updatedAt: Date.now()
  });
  await update(ref(db, `districtRequests/${request.requestId}`), {
    status: "declined",
    declinedAt: Date.now(),
    declinedBy: currentUser?.uid || ""
  });
  if (request.adminUid) {
    await update(ref(db, `users/${request.adminUid}`), {
      approved: false,
      updatedAt: Date.now()
    });
  }
  statusBanner.textContent = `Declined district: ${request.districtName || "District"}.`;
}

function watchDistrictLogs() {
  const scopeDistrictId = getAdminScopeDistrictId();
  if (stopDistrictLogsWatcher) {
    stopDistrictLogsWatcher();
    stopDistrictLogsWatcher = null;
  }

  if (!scopeDistrictId) {
    districtLogsCache = {};
    renderDistrictLogs();
    return;
  }

  stopDistrictLogsWatcher = onValue(ref(db, `districtLogs/${scopeDistrictId}`), (snapshot) => {
    districtLogsCache = snapshot.val() || {};
    renderDistrictLogs();
  });
}

function renderDistrictLogs() {
  if (!districtLogsList) return;
  districtLogsList.innerHTML = "";

  const entries = Object.values(districtLogsCache || {}).sort((a, b) => (b?.createdAt || 0) - (a?.createdAt || 0));
  if (!entries.length) {
    districtLogsList.innerHTML = '<p class="admin-empty">No logs yet.</p>';
    return;
  }

  entries.slice(0, 300).forEach((entry) => {
    const row = document.createElement("div");
    row.className = "admin-row";
    const when = entry?.createdAt ? new Date(entry.createdAt).toLocaleString() : "Unknown time";
    const REQUEST_TAGS = {
      ai_unblock: ["AI unblocked", "ok"],
      ai_unblock_denied: ["AI denied", "no"],
      ai_unblock_recommended: ["AI → teacher", "ok"],
      teacher_unblock: ["Teacher approved", "ok"],
      teacher_unblock_denied: ["Teacher denied", "no"],
      teacher_unblock_revoked: ["Teacher revoked", "no"]
    };
    const tag = REQUEST_TAGS[entry?.action];
    if (entry?.action === "teacher_ai") {
      // Teacher AI tool use: which tool and who, never the text.
      row.classList.add("ai-log-row");
      row.innerHTML = `
      <div class="admin-row-main">
        <div class="admin-row-title"><span class="ai-log-tag ok">Teacher AI</span>${esc(AI_TOOL_BY_ID[entry.tool]?.name || entry.tool || "AI tool")}</div>
        <div class="admin-row-subtitle">Teacher: ${esc(entry.teacherName || "Teacher")} · ${esc(when)}${entry.redacted ? ` · ${Number(entry.redacted)} contact detail${entry.redacted === 1 ? "" : "s"} removed before sending` : ""}</div>
      </div>
    `;
    } else if (tag) {
      const granted = entry.action === "ai_unblock" || entry.action === "teacher_unblock";
      const until = granted && entry.expiresAt ? ` · until ${new Date(entry.expiresAt).toLocaleDateString()}` : "";
      const proof = entry.proofImages ? ` · ${entry.proofImages} proof image${entry.proofImages === 1 ? "" : "s"}` : "";
      row.classList.add("ai-log-row");
      row.innerHTML = `
      <div class="admin-row-main">
        <div class="admin-row-title"><span class="ai-log-tag ${tag[1]}">${tag[0]}</span>${esc(entry.domain || "unknown-domain")}</div>
        <div class="admin-row-subtitle">Student: ${esc(entry.studentName || "Student")} (${esc(entry.studentEmail || "no-email")}) · ${esc(when)}${esc(until)}${esc(proof)}</div>
        ${entry.studentReason ? `<div class="admin-row-subtitle">Reason given: “${esc(entry.studentReason)}”</div>` : ""}
        ${entry.aiSummary ? `<div class="admin-row-subtitle">${entry.action === "teacher_unblock_denied" ? "Teacher's note" : "AI decision"}: ${esc(entry.aiSummary)}</div>` : ""}
        ${entry.teacherName && entry.action.startsWith("teacher_") ? `<div class="admin-row-subtitle">Teacher: ${esc(entry.teacherName)}</div>` : ""}
      </div>
    `;
    } else {
      const action = entry?.action === "unblock_domain" ? "Unblocked" : "Blocked";
      row.innerHTML = `
      <div class="admin-row-main">
        <div class="admin-row-title">${action}: ${esc(entry?.domain || "unknown-domain")}</div>
        <div class="admin-row-subtitle">Teacher: ${esc(entry?.teacherName || "Unknown")} (${esc(entry?.teacherEmail || "no-email")})</div>
        <div class="admin-row-subtitle">Class: ${esc(entry?.className || "Class")} · ${esc(when)}</div>
      </div>
    `;
    }
    districtLogsList.appendChild(row);
  });
}

function watchDistrictInvites() {
  const scopeDistrictId = getAdminScopeDistrictId();
  if (stopDistrictInvitesWatcher) {
    stopDistrictInvitesWatcher();
    stopDistrictInvitesWatcher = null;
  }

  if (!scopeDistrictId) {
    districtInvitesCache = {};
    renderDistrictInviteLinks();
    return;
  }

  stopDistrictInvitesWatcher = onValue(ref(db, `districtInvites/${scopeDistrictId}`), (snapshot) => {
    districtInvitesCache = snapshot.val() || {};
    renderDistrictInviteLinks();
  });
}

function renderDistrictInviteLinks() {
  if (!districtInviteLinks) return;
  districtInviteLinks.innerHTML = "";

  const invites = Object.entries(districtInvitesCache || {})
    .map(([token, invite]) => ({ token, ...invite }))
    .sort((a, b) => (b?.createdAt || 0) - (a?.createdAt || 0));

  if (!invites.length) {
    districtInviteLinks.innerHTML = '<p class="admin-empty">No invite links yet.</p>';
    return;
  }

  const now = Date.now();
  invites.forEach((invite) => {
    const row = document.createElement("div");
    row.className = "admin-row";
    const expired = Number(invite?.expiresAt || 0) <= now;
    const basePath = window.location.pathname.endsWith("index.html")
      ? window.location.pathname.slice(0, -"index.html".length)
      : window.location.pathname;
    const url = `${window.location.origin}${basePath}invite.html?token=${encodeURIComponent(invite.token)}`;

    row.innerHTML = `
      <div class="admin-row-main">
        <div class="admin-row-title">${invite?.role === "admin" ? "District Administrator" : "Teacher"} · ${invite?.email || "no-email"}</div>
        <div class="admin-row-subtitle">${expired ? "Expired" : "Expires"}: ${invite?.expiresAt ? new Date(invite.expiresAt).toLocaleString() : "Unknown"}</div>
      </div>
      <div class="approval-controls admin-row-actions">
        <button class="btn" data-copy-invite="${sanitizeText(url)}">Copy link</button>
      </div>
    `;

    const copyBtn = row.querySelector("[data-copy-invite]");
    copyBtn?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(url);
        statusBanner.textContent = "Invite link copied.";
      } catch {
        statusBanner.textContent = url;
      }
    });

    districtInviteLinks.appendChild(row);
  });
}

async function createDistrictInvite() {
  const districtId = getAdminScopeDistrictId();
  if (!districtId) {
    statusBanner.textContent = "Select a district first.";
    return;
  }

  const role = districtInviteRole?.value === "admin" ? "admin" : "teacher";
  const email = normalizeEmail(districtInviteEmail?.value || "");
  if (!email) {
    statusBanner.textContent = "Enter an email for the invite.";
    return;
  }

  const token = crypto.randomUUID().replaceAll("-", "");
  const district = districtsCache[districtId] || {};
  const expiresAt = Date.now() + (24 * 60 * 60 * 1000);

  await set(ref(db, `districtInvites/${districtId}/${token}`), {
    token,
    districtId,
    districtName: district?.name || "District",
    role,
    email,
    invitedByUid: currentUser?.uid || "",
    invitedByName: userProfile?.displayName || currentUser?.displayName || "Admin",
    createdAt: Date.now(),
    expiresAt,
    used: false
  });

  await set(ref(db, `inviteTokens/${token}`), {
    token,
    districtId,
    districtName: district?.name || "District",
    role,
    email,
    invitedByUid: currentUser?.uid || "",
    invitedByName: userProfile?.displayName || currentUser?.displayName || "Admin",
    createdAt: Date.now(),
    expiresAt,
    used: false
  });

  districtInviteEmail.value = "";
  statusBanner.textContent = "Invite link created.";
}

function setAdminInsightsTab(tabName) {
  adminInsightsTab = tabName === "screentime" ? "screentime" : "dashboard";
  districtDashboardTabBtn?.classList.toggle("active", adminInsightsTab === "dashboard");
  districtScreentimeTabBtn?.classList.toggle("active", adminInsightsTab === "screentime");
  districtDashboardPanel?.classList.toggle("hidden", adminInsightsTab !== "dashboard");
  districtScreentimePanel?.classList.toggle("hidden", adminInsightsTab !== "screentime");
}

function getScopedDistrictClassrooms() {
  const scopeDistrictId = getAdminScopeDistrictId();
  if (!scopeDistrictId) return [];
  return Object.values(classroomsCache || {}).filter((room) => room?.districtId === scopeDistrictId);
}

function getScopedDistrictStudents() {
  const rooms = getScopedDistrictClassrooms();
  const students = [];

  rooms.forEach((room) => {
    const roomStudents = room?.students || {};
    Object.entries(roomStudents).forEach(([studentId, student]) => {
      if (!student || student.active === false) return;
      students.push({
        key: `${room.classId}:${studentId}`,
        studentId,
        classId: room.classId,
        className: room.className || room.classType || "Class",
        districtId: room.districtId,
        displayName: student.displayName || "Student",
        email: student.email || "",
        student
      });
    });
  });

  return students;
}

function normalizeDomainFromUrl(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function summarizeStudentActivity(studentRecord) {
  const student = studentRecord?.student || {};
  const history = Array.isArray(student.tabHistory) ? student.tabHistory : [];
  const openTabs = Array.isArray(student.openTabs) ? student.openTabs : [];
  const domainCounts = {};

  history.forEach((entry) => {
    const host = normalizeDomainFromUrl(entry?.url || "");
    if (!host) return;
    domainCounts[host] = (domainCounts[host] || 0) + 1;
  });

  openTabs.forEach((tab) => {
    const host = normalizeDomainFromUrl(tab?.url || "");
    if (!host) return;
    domainCounts[host] = (domainCounts[host] || 0) + 1;
  });

  const currentHost = normalizeDomainFromUrl(student.currentUrl || "");
  if (currentHost) {
    domainCounts[currentHost] = (domainCounts[currentHost] || 0) + 1;
  }

  const interactions = Object.values(domainCounts).reduce((sum, count) => sum + count, 0);
  return {
    domainCounts,
    interactions
  };
}

function estimateStudentScreenTime(studentRecord) {
  const student = studentRecord?.student || {};
  const history = Array.isArray(student.tabHistory) ? [...student.tabHistory] : [];
  history.sort((a, b) => (a?.at || 0) - (b?.at || 0));

  const byWebsiteMs = {};
  const now = Date.now();
  const hardCapMs = 15 * 60 * 1000;

  for (let i = 0; i < history.length; i += 1) {
    const current = history[i];
    const next = history[i + 1];
    const start = Number(current?.at || 0);
    if (!start) continue;

    const fallbackEnd = Math.min(now, Number(student?.lastSeen || now));
    const end = Number(next?.at || fallbackEnd);
    const delta = Math.max(0, Math.min(end - start, hardCapMs));
    if (!delta) continue;

    const host = normalizeDomainFromUrl(current?.url || "");
    if (!host) continue;
    byWebsiteMs[host] = (byWebsiteMs[host] || 0) + delta;
  }

  if (!Object.keys(byWebsiteMs).length) {
    const fallbackHost = normalizeDomainFromUrl(student?.currentUrl || "");
    if (fallbackHost) {
      const lastSeen = Number(student?.lastSeen || 0);
      const joinedAt = Number(student?.joinedAt || 0);
      const start = lastSeen || joinedAt;
      if (start) {
        const delta = Math.max(0, Math.min(now - start, 30 * 60 * 1000));
        if (delta) byWebsiteMs[fallbackHost] = delta;
      }
    }
  }

  const totalMs = Object.values(byWebsiteMs).reduce((sum, value) => sum + value, 0);
  return {
    totalMs,
    byWebsiteMs
  };
}

function formatDuration(ms) {
  const safe = Math.max(0, Number(ms || 0));
  const totalMinutes = Math.round(safe / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

function renderSummaryStat(container, label, value) {
  const box = document.createElement("div");
  box.className = "district-summary-stat";
  box.innerHTML = `
    <span>${label}</span>
    <strong>${value}</strong>
  `;
  container.appendChild(box);
}

function renderBarsList(container, items, formatter) {
  container.innerHTML = "";
  if (!items.length) {
    container.innerHTML = '<p class="admin-empty">No data available for this scope.</p>';
    return;
  }

  const maxValue = Math.max(...items.map((item) => Number(item.value || 0)), 1);
  items.forEach((item) => {
    const row = document.createElement("div");
    row.className = "district-bar-row";
    const width = Math.max(4, Math.round((Number(item.value || 0) / maxValue) * 100));
    row.innerHTML = `
      <div class="district-bar-head">
        <strong>${item.label}</strong>
        <span>${formatter(item.value)}</span>
      </div>
      <div class="district-bar-track"><div class="district-bar-fill" style="width:${width}%"></div></div>
    `;
    container.appendChild(row);
  });
}

function renderDistrictInsights() {
  if (!adminContext) return;
  if (adminContext.role === "super_admin" && !adminContext.activeDistrictId) {
    districtActivitySummary.innerHTML = '<p class="admin-empty">Select an active district to view activity.</p>';
    districtTopSitesList.innerHTML = "";
    districtTopStudentsList.innerHTML = "";
    districtScreentimeSummary.innerHTML = "";
    districtScreentimeChart.innerHTML = "";
    districtStudentsList.innerHTML = "";
    districtStudentDetail?.classList.add("hidden");
    return;
  }
  const students = getScopedDistrictStudents();

  const siteCounts = {};
  const studentActivityRows = [];

  students.forEach((entry) => {
    const activity = summarizeStudentActivity(entry);
    Object.entries(activity.domainCounts).forEach(([host, count]) => {
      siteCounts[host] = (siteCounts[host] || 0) + count;
    });
    studentActivityRows.push({
      key: entry.key,
      label: `${entry.displayName} · ${entry.className}`,
      value: activity.interactions,
      email: entry.email
    });
  });

  const topSites = Object.entries(siteCounts)
    .map(([host, count]) => ({ label: host, value: count }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);

  const topStudents = studentActivityRows
    .sort((a, b) => b.value - a.value)
    .slice(0, 12);

  const onlineStudents = students.filter((entry) => !isStudentOffline(entry.student)).length;
  districtActivitySummary.innerHTML = "";
  renderSummaryStat(districtActivitySummary, "Students", students.length);
  renderSummaryStat(districtActivitySummary, "Online", onlineStudents);
  renderSummaryStat(
    districtActivitySummary,
    "Tracked Sites",
    Object.keys(siteCounts).length
  );

  renderBarsList(districtTopSitesList, topSites, (value) => `${value} visits`);
  renderBarsList(districtTopStudentsList, topStudents, (value) => `${value} actions`);

  districtScreenTimeCache = students.map((entry) => {
    const screenTime = estimateStudentScreenTime(entry);
    return {
      key: entry.key,
      className: entry.className,
      studentId: entry.studentId,
      displayName: entry.displayName,
      email: entry.email,
      lastSeen: Number(entry.student?.lastSeen || 0),
      totalMs: screenTime.totalMs,
      byWebsiteMs: screenTime.byWebsiteMs
    };
  }).sort((a, b) => b.totalMs - a.totalMs);

  renderDistrictScreenTimeOverview();
  renderDistrictStudentScreenTimeList();
  renderSelectedDistrictStudentDetail();
}

function renderDistrictScreenTimeOverview() {
  if (!districtScreentimeSummary || !districtScreentimeChart) return;

  const totalMs = districtScreenTimeCache.reduce((sum, item) => sum + item.totalMs, 0);
  const activeStudents = districtScreenTimeCache.filter((item) => item.totalMs > 0).length;
  const avgMs = districtScreenTimeCache.length ? Math.round(totalMs / districtScreenTimeCache.length) : 0;

  districtScreentimeSummary.innerHTML = "";
  renderSummaryStat(districtScreentimeSummary, "Total Screen Time", formatDuration(totalMs));
  renderSummaryStat(districtScreentimeSummary, "Avg Per Student", formatDuration(avgMs));
  renderSummaryStat(districtScreentimeSummary, "Students With Activity", String(activeStudents));

  const top = districtScreenTimeCache
    .filter((item) => item.totalMs > 0)
    .slice(0, 12)
    .map((item) => ({ label: item.displayName, value: item.totalMs }));
  renderBarsList(districtScreentimeChart, top, (value) => formatDuration(value));
}

function renderDistrictStudentScreenTimeList() {
  if (!districtStudentsList) return;
  const query = String(districtScreentimeSearch?.value || "").trim().toLowerCase();

  const rows = districtScreenTimeCache.filter((item) => {
    if (!query) return true;
    return item.displayName.toLowerCase().includes(query) || item.email.toLowerCase().includes(query);
  });

  districtStudentsList.innerHTML = "";
  if (!rows.length) {
    districtStudentsList.innerHTML = '<p class="admin-empty">No students match this search.</p>';
    return;
  }

  rows.forEach((item) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `district-student-row ${selectedDistrictStudentKey === item.key ? "active" : ""}`;
    row.innerHTML = `
      <div class="district-student-row-main">
        <strong>${item.displayName}</strong>
        <span>${item.email || "No email"} · ${item.className}</span>
      </div>
      <span class="district-student-row-time">${formatDuration(item.totalMs)}</span>
    `;
    row.addEventListener("click", () => {
      selectedDistrictStudentKey = item.key;
      renderDistrictStudentScreenTimeList();
      renderSelectedDistrictStudentDetail();
    });
    districtStudentsList.appendChild(row);
  });
}

function renderSelectedDistrictStudentDetail() {
  if (!districtStudentDetail || !districtStudentDetailTitle || !districtStudentDetailSummary || !districtStudentScreentimeChart || !districtStudentWebsiteTimes) {
    return;
  }

  if (!selectedDistrictStudentKey) {
    districtStudentDetail.classList.add("hidden");
    return;
  }

  const selected = districtScreenTimeCache.find((item) => item.key === selectedDistrictStudentKey);
  if (!selected) {
    districtStudentDetail.classList.add("hidden");
    return;
  }

  districtStudentDetail.classList.remove("hidden");
  districtStudentDetailTitle.textContent = `${selected.displayName} · Screen Time`;
  districtStudentDetailSummary.innerHTML = "";
  renderSummaryStat(districtStudentDetailSummary, "Total", formatDuration(selected.totalMs));
  renderSummaryStat(districtStudentDetailSummary, "Last Seen", selected.lastSeen ? new Date(selected.lastSeen).toLocaleString() : "Unknown");
  renderSummaryStat(districtStudentDetailSummary, "Websites", String(Object.keys(selected.byWebsiteMs).length));

  const siteRows = Object.entries(selected.byWebsiteMs)
    .map(([host, ms]) => ({ label: host, value: ms }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 20);

  renderBarsList(districtStudentScreentimeChart, siteRows, (value) => formatDuration(value));

  districtStudentWebsiteTimes.innerHTML = "";
  if (!siteRows.length) {
    districtStudentWebsiteTimes.innerHTML = '<p class="admin-empty">No website screen-time data yet.</p>';
    return;
  }

  siteRows.forEach((row) => {
    const item = document.createElement("div");
    item.className = "district-website-time-row";
    item.innerHTML = `<span>${row.label}</span><strong>${formatDuration(row.value)}</strong>`;
    districtStudentWebsiteTimes.appendChild(item);
  });
}

function getAdminScopeDistrictId() {
  if (!adminContext) return null;
  return adminContext.role === "super_admin" ? adminContext.activeDistrictId : adminContext.districtId;
}

function normalizeDistrictSettings(settings = {}) {
  const blockedDomains = Array.isArray(settings.blockedDomains)
    ? settings.blockedDomains
      .map((d) => normalizeDomainEntry(d))
      .filter((d) => d && !isRestrictedDistrictDomain(d))
    : [];
  const blockedCategories = Array.isArray(settings.blockedCategories)
    ? settings.blockedCategories.map((c) => String(c || "").trim()).filter(Boolean)
    : [];
  const allowedLinks = Array.isArray(settings.allowedLinks)
    ? Array.from(new Set(settings.allowedLinks
      .map((link) => normalizeAllowedLinkEntry(link))
      .filter(Boolean)))
    : [];

  const strictAllowlistEnabled = Boolean(settings.strictAllowlistEnabled);
  const blockGoogleLoginMethods = Boolean(settings.blockGoogleLoginMethods);
  const blockMicrosoftLoginMethods = Boolean(settings.blockMicrosoftLoginMethods);

  return {
    blockedDomains,
    blockedCategories,
    strictAllowlistEnabled,
    blockGoogleLoginMethods,
    blockMicrosoftLoginMethods,
    allowedLinks: Array.from(new Set([...allowedLinks, RESTRICTED_DISTRICT_DOMAIN]))
  };
}

function isRestrictedDistrictDomain(value) {
  const domain = extractDomainFromEntry(value);
  if (!domain) return false;
  return domain === RESTRICTED_DISTRICT_DOMAIN || domain.endsWith(`.${RESTRICTED_DISTRICT_DOMAIN}`);
}

function normalizeAllowedLinkEntry(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return raw;
}

function normalizeDomainEntry(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "";

  try {
    const parsed = raw.includes("://") ? new URL(raw) : new URL(`https://${raw}`);
    return parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^\*\./, "").replace(/^\./, "");
  } catch {
    return raw
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/^\*\./, "")
      .replace(/^\./, "")
      .split(/[/?#]/)[0]
      .trim();
  }
}

function extractDomainFromEntry(value) {
  return normalizeDomainEntry(value);
}

function splitSettingsEntries(value) {
  return String(value || "")
    .split(/[\n,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function setDistrictSettingsControlsDisabled(disabled) {
  districtBlockedDomainsInput.disabled = disabled;
  districtBlockedCategoriesSelect.disabled = disabled;
  districtAllowlistToggle.disabled = disabled;
  districtBlockGoogleLoginToggle.disabled = disabled;
  districtBlockMicrosoftLoginToggle.disabled = disabled;
  districtAllowedLinksInput.disabled = disabled;
  saveDistrictSettingsBtn.disabled = disabled;
  renderCategoryChips();
}

function renderDistrictSettingsPanel() {
  const scopeDistrictId = getAdminScopeDistrictId();
  if (!scopeDistrictId || !districtsCache[scopeDistrictId]) {
    districtBlockedDomainsInput.value = "";
    districtAllowedLinksInput.value = RESTRICTED_DISTRICT_DOMAIN;
    districtAllowlistToggle.checked = false;
    districtBlockGoogleLoginToggle.checked = false;
    districtBlockMicrosoftLoginToggle.checked = false;
    districtAllowlistLinksWrap.classList.remove("hidden");
    Array.from(districtBlockedCategoriesSelect.options).forEach((option) => {
      option.selected = false;
    });
    setDistrictSettingsControlsDisabled(true);
    return;
  }

  setDistrictSettingsControlsDisabled(false);
  const settings = normalizeDistrictSettings(districtsCache[scopeDistrictId]?.settings || {});
  districtBlockedDomainsInput.value = settings.blockedDomains.join(", ");
  districtAllowedLinksInput.value = settings.allowedLinks.join("\n");
  districtAllowlistToggle.checked = settings.strictAllowlistEnabled;
  districtBlockGoogleLoginToggle.checked = settings.blockGoogleLoginMethods;
  districtBlockMicrosoftLoginToggle.checked = settings.blockMicrosoftLoginMethods;
  districtAllowlistLinksWrap.classList.remove("hidden");

  const selectedCategories = new Set(settings.blockedCategories);
  Array.from(districtBlockedCategoriesSelect.options).forEach((option) => {
    option.selected = selectedCategories.has(option.value);
  });
  renderCategoryChips();
  markPoliciesDirty(false);
}

async function saveDistrictGlobalSettings() {
  const scopeDistrictId = getAdminScopeDistrictId();
  if (!scopeDistrictId) {
    statusBanner.textContent = "Select a district first.";
    return;
  }

  const blockedDomains = districtBlockedDomainsInput.value
    .split(/[\n,;]+/)
    .map((d) => normalizeDomainEntry(d))
    .filter(Boolean);
  if (blockedDomains.some((domain) => isRestrictedDistrictDomain(domain))) {
    statusBanner.textContent = RESTRICTED_DISTRICT_DOMAIN_ERROR;
    return;
  }
  const blockedCategories = Array.from(districtBlockedCategoriesSelect.selectedOptions).map((option) => option.value);
  const strictAllowlistEnabled = Boolean(districtAllowlistToggle.checked);
  const blockGoogleLoginMethods = Boolean(districtBlockGoogleLoginToggle.checked);
  const blockMicrosoftLoginMethods = Boolean(districtBlockMicrosoftLoginToggle.checked);
  const allowedLinks = Array.from(new Set(districtAllowedLinksInput.value
    .split(/[\n,;]+/)
    .map((link) => normalizeAllowedLinkEntry(link))
    .filter(Boolean)
    .concat(RESTRICTED_DISTRICT_DOMAIN)));

  await update(ref(db, `districts/${scopeDistrictId}/settings`), {
    blockedDomains,
    blockedCategories,
    strictAllowlistEnabled,
    blockGoogleLoginMethods,
    blockMicrosoftLoginMethods,
    allowedLinks,
    policyUpdatedAt: Date.now(),
    updatedAt: Date.now(),
    updatedBy: currentUser?.uid || null
  });

  await propagateDistrictSettingsToClassrooms(scopeDistrictId, {
    blockedDomains,
    blockedCategories,
    allowedLinks,
    strictAllowlistEnabled,
    blockGoogleLoginMethods,
    blockMicrosoftLoginMethods
  });

  statusBanner.textContent = "District global settings saved.";
}

async function propagateDistrictSettingsToClassrooms(districtId, settings) {
  if (!districtId) return;

  const districtBlockedDomains = Array.isArray(settings?.blockedDomains)
    ? settings.blockedDomains.map((d) => String(d || "").trim().toLowerCase()).filter(Boolean)
    : [];
  const districtBlockedCategories = Array.isArray(settings?.blockedCategories)
    ? settings.blockedCategories.map((c) => String(c || "").trim()).filter(Boolean)
    : [];
  const districtAllowedLinks = Array.isArray(settings?.allowedLinks)
    ? settings.allowedLinks.map((link) => normalizeAllowedLinkEntry(link)).filter(Boolean)
    : [];
  const districtStrictAllowlistEnabled = settings?.strictAllowlistEnabled === undefined
    ? Boolean(normalizeDistrictSettings(districtsCache?.[districtId]?.settings || {}).strictAllowlistEnabled)
    : Boolean(settings.strictAllowlistEnabled);
  const districtBlockGoogleLoginMethods = settings?.blockGoogleLoginMethods === undefined
    ? Boolean(normalizeDistrictSettings(districtsCache?.[districtId]?.settings || {}).blockGoogleLoginMethods)
    : Boolean(settings.blockGoogleLoginMethods);
  const districtBlockMicrosoftLoginMethods = settings?.blockMicrosoftLoginMethods === undefined
    ? Boolean(normalizeDistrictSettings(districtsCache?.[districtId]?.settings || {}).blockMicrosoftLoginMethods)
    : Boolean(settings.blockMicrosoftLoginMethods);

  const snapshot = await get(query(ref(db, "classrooms"), orderByChild("districtId"), equalTo(districtId)));
  const allClassrooms = snapshot.val() || {};
  const updates = Object.entries(allClassrooms)
    .filter(([, room]) => room?.districtId === districtId)
    .map(([classId]) => update(ref(db, `classrooms/${classId}/settings`), {
      blockedDomains: districtBlockedDomains,
      blockedCategories: districtBlockedCategories,
      allowedLinks: Array.from(new Set([...districtAllowedLinks, RESTRICTED_DISTRICT_DOMAIN])),
      strictAllowlistEnabled: districtStrictAllowlistEnabled,
      blockGoogleLoginMethods: districtBlockGoogleLoginMethods,
      blockMicrosoftLoginMethods: districtBlockMicrosoftLoginMethods,
      policyUpdatedAt: Date.now(),
      updatedAt: Date.now(),
      updatedBy: currentUser?.uid || null
    }));

  await Promise.all(updates);
}

function renderPendingApprovals() {
  pendingTeachers.innerHTML = "";
  if (!adminContext) return;

  const pendingList = Object.values(pendingCache || {});
  if (!pendingList.length) {
    pendingTeachers.innerHTML = '<p class="admin-empty">No pending users.</p>';
    return;
  }

  pendingList.forEach((pendingUser) => {
    const row = document.createElement("div");
    row.className = "admin-row";

    const left = document.createElement("div");
    left.className = "admin-row-main";
    left.innerHTML = `
      <div class="admin-row-title">${pendingUser.displayName || "Unknown"}</div>
      <div class="admin-row-subtitle">${pendingUser.email || "No email"}</div>
    `;

    const controls = document.createElement("div");
    controls.className = "approval-controls admin-row-actions";

    const districtSelect = document.createElement("select");
    districtSelect.className = "approve-select";

    if (adminContext.role === "super_admin") {
      districtSelect.innerHTML = '<option value="">Select district</option>';
      if (!Object.keys(districtsCache).length) {
        const autoOption = document.createElement("option");
        autoOption.value = "__auto__";
        autoOption.textContent = "Create General District";
        districtSelect.appendChild(autoOption);
        districtSelect.value = "__auto__";
      }
      Object.entries(districtsCache).forEach(([id, district]) => {
        const option = document.createElement("option");
        option.value = id;
        option.textContent = district.name;
        districtSelect.appendChild(option);
      });
      if (adminContext.activeDistrictId) {
        districtSelect.value = adminContext.activeDistrictId;
      }
    } else {
      const option = document.createElement("option");
      option.value = adminContext.districtId || "";
      option.textContent = adminContext.districtName;
      districtSelect.appendChild(option);
      districtSelect.disabled = true;
    }

    const approveBtn = document.createElement("button");
    approveBtn.className = "btn primary";
    approveBtn.textContent = "Approve";
    approveBtn.addEventListener("click", async () => {
      let districtId = districtSelect.value;
      if (!districtId) {
        statusBanner.textContent = "Select a district before approving.";
        return;
      }

      if (districtId === "__auto__") {
        districtId = push(ref(db, "districts")).key;
        await set(ref(db, `districts/${districtId}`), {
          districtId,
          name: "General District",
          createdBy: currentUser.uid,
          createdAt: Date.now()
        });
      }

      const districtName = districtsCache[districtId]?.name || "General District";
      await update(ref(db, `users/${pendingUser.uid}`), {
        approved: true,
        role: "teacher",
        districtId,
        districtName,
        deniedAt: null,
        updatedAt: Date.now()
      });

      await remove(ref(db, `pendingTeachers/${pendingUser.uid}`));
      statusBanner.textContent = `Approved ${pendingUser.email} in ${districtName}.`;
    });

    const denyBtn = document.createElement("button");
    denyBtn.className = "btn danger";
    denyBtn.textContent = "Deny";
    denyBtn.addEventListener("click", async () => {
      await update(ref(db, `users/${pendingUser.uid}`), {
        approved: false,
        deniedAt: Date.now(),
        updatedAt: Date.now()
      });
      await remove(ref(db, `pendingTeachers/${pendingUser.uid}`));
      statusBanner.textContent = `Denied ${pendingUser.email}.`;
    });

    controls.appendChild(districtSelect);
    controls.appendChild(approveBtn);
    controls.appendChild(denyBtn);

    row.appendChild(left);
    row.appendChild(controls);
    pendingTeachers.appendChild(row);
  });
}

function renderDistrictList() {
  districtList.innerHTML = "";
  if (!adminContext) return;

  const entries = Object.entries(districtsCache || {})
    .filter(([, district]) => adminContext.role !== "super_admin" || district?.status !== "pending");
  if (adminContext.role !== "super_admin" && adminContext.districtId && !districtsCache[adminContext.districtId]) {
    entries.push([adminContext.districtId, { name: adminContext.districtName }]);
  }
  if (!entries.length) {
    districtList.innerHTML = '<p class="admin-empty">No districts created yet.</p>';
    districtScopeText.textContent = "Scope: no district selected";
    renderAdminStats();
    return;
  }

  entries
    .sort((a, b) => (a[1]?.name || "").localeCompare(b[1]?.name || ""))
    .forEach(([districtId, district]) => {
      if (adminContext.role !== "super_admin" && districtId !== adminContext.districtId) return;

      const row = document.createElement("div");
      row.className = "admin-row";

      const left = document.createElement("div");
      left.className = "admin-row-main";
      left.innerHTML = `
        <div class="admin-row-title">${district.name}</div>
        <div class="admin-row-subtitle">ID: ${districtId} · ${district?.status === "declined" ? "Declined" : "Active"}</div>
      `;

      const controls = document.createElement("div");
      controls.className = "approval-controls admin-row-actions";

      const teachersBtn = document.createElement("button");
      teachersBtn.className = "btn";
      teachersBtn.textContent = "View Teachers";
      teachersBtn.addEventListener("click", () => {
        openDistrictTeachers(districtId, district.name);
      });

      const openBtn = document.createElement("button");
      openBtn.className = "btn";
      openBtn.textContent = adminContext.activeDistrictId === districtId ? "Opened" : "Open district";
      openBtn.disabled = adminContext.activeDistrictId === districtId;
      openBtn.addEventListener("click", () => {
        adminContext.activeDistrictId = districtId;
        selectedDistrictStudentKey = null;
        managedClassroomId = null;
        classRefPath = "";
        classroomData = null;
        managedClassroomBar.classList.add("hidden");
        studentLinkBar.classList.add("hidden");
        if (stopClassroomWatcher) {
          stopClassroomWatcher();
          stopClassroomWatcher = null;
        }
        setRoleUI("admin");
        renderDistrictList();
        renderDistrictClassrooms();
        renderPendingApprovals();
        renderStudentLink();
        renderDistrictSettingsPanel();
        watchDistrictLogs();
        watchDistrictInvites();
        renderDistrictInsights();
        showAdminView("overview");
      });

      controls.appendChild(teachersBtn);
      controls.appendChild(openBtn);
      row.appendChild(left);
      row.appendChild(controls);
      districtList.appendChild(row);
    });

  const scopeDistrict = adminContext.activeDistrictId ? districtsCache[adminContext.activeDistrictId]?.name : null;
  districtScopeText.textContent = scopeDistrict
    ? `Scope: ${scopeDistrict}`
    : "Scope: select a district";
  renderAdminStats();
}

function openDistrictTeachers(districtId, districtName) {
  const teachers = Object.values(usersCache || {}).filter((user) => {
    return user?.approved && user?.role === "teacher" && user?.districtId === districtId;
  });

  districtTeachersTitle.textContent = `${districtName} Teachers`;
  districtTeachersList.innerHTML = "";

  if (!teachers.length) {
    districtTeachersList.innerHTML = '<p class="admin-empty">No approved teachers in this district.</p>';
  } else {
    teachers
      .sort((a, b) => (a.displayName || "").localeCompare(b.displayName || ""))
      .forEach((teacher) => {
        const row = document.createElement("div");
        row.className = "admin-row";
        row.innerHTML = `
          <div class="admin-row-main">
            <div class="admin-row-title">${teacher.displayName || "Unknown"}</div>
            <div class="admin-row-subtitle">${teacher.email || "No email"}</div>
          </div>
        `;
        districtTeachersList.appendChild(row);
      });
  }

  districtTeachersModal.classList.remove("hidden");
}

function renderStudentLink() {
  if (!adminContext) return;
  renderDistrictAddress();
  const scopeDistrictId = getAdminScopeDistrictId();
  if (!scopeDistrictId) {
    studentLinkBar.classList.add("hidden");
    return;
  }
  const district = districtsCache[scopeDistrictId];
  if (!district) {
    studentLinkBar.classList.add("hidden");
    return;
  }
  studentLinkBar.classList.remove("hidden");
  const token = district.studentInvite || "";
  studentLinkLabel.textContent = token ? `Student link: ${shortJoinUrl(token)}` : "No student link yet";
  studentLinkLabel.title = token ? studentJoinUrl(token) : "Make a link students open to sign in with Google";
  copyStudentLinkBtn.classList.toggle("hidden", !token);
  newStudentLinkBtn.lastChild.textContent = token ? "New link" : "Make student link";
  newStudentLinkBtn.classList.toggle("ghost", Boolean(token));
  newStudentLinkBtn.classList.toggle("primary", !token);
  if (token && district.name) syncInviteName(db, scopeDistrictId, token, district.name);
}

function renderDistrictClassrooms() {
  districtClassrooms.innerHTML = "";
  if (!adminContext) return;

  const scopeDistrictId = getAdminScopeDistrictId();
  if (!scopeDistrictId) {
    districtClassrooms.innerHTML = '<p class="admin-empty">Select a district to manage classrooms.</p>';
    renderAdminStats();
    return;
  }

  const classrooms = Object.values(classroomsCache || {}).filter((room) => {
    return room.districtId && room.districtId === scopeDistrictId;
  });

  if (!classrooms.length) {
    districtClassrooms.innerHTML = '<p class="admin-empty">No classrooms found for this scope.</p>';
    renderAdminStats();
    return;
  }

  classrooms
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .forEach((room) => {
      const row = document.createElement("div");
      row.className = "admin-row";
      const left = document.createElement("div");
      left.className = "admin-row-main";
      left.innerHTML = `
        <div class="admin-row-title">${room.className || room.classType || "Class"}</div>
        <div class="admin-row-subtitle">${room.teacherName || "Unknown Teacher"} · Code: ${room.classCode || "N/A"}</div>
        <div class="admin-row-subtitle">${esc(schoolOfTeacher(room.teacherId) || room.districtName || "No district")}</div>
      `;
      const openBtn = document.createElement("button");
      openBtn.className = "btn primary";
      openBtn.textContent = "Open classroom";
      openBtn.addEventListener("click", () => openManagedClassroom(room));
      row.appendChild(left);
      row.appendChild(openBtn);
      districtClassrooms.appendChild(row);
    });

  renderAdminStats();
}

function watchDistrictStudents() {
  const districtId = getAdminScopeDistrictId();
  if (stopDistrictStudentsWatcher) {
    stopDistrictStudentsWatcher();
    stopDistrictStudentsWatcher = null;
  }
  districtStudentsCache = {};
  if (!districtId) {
    renderDistrictStudentRoster();
    return;
  }

  stopDistrictStudentsWatcher = onValue(ref(db, `districtPending/${districtId}`), (snapshot) => {
    districtStudentsCache = snapshot.val() || {};
    renderDistrictStudentRoster();
  });
}

function getDistrictClassroomById(classId) {
  return Object.values(classroomsCache || {}).find((room) => room?.classId === classId) || null;
}

function renderDistrictStudentRoster() {
  if (!districtRosterList) return;
  renderAdminStats();
  const districtId = getAdminScopeDistrictId();
  districtRosterList.innerHTML = "";
  if (!districtId) {
    districtRosterList.innerHTML = '<p class="admin-empty">Select a district to manage students.</p>';
    return;
  }

  const query = String(districtRosterSearch?.value || "").trim().toLowerCase();
  const students = Object.entries(districtStudentsCache || {})
    .map(([studentId, student]) => ({ studentId, ...student }))
    .filter((student) => {
      const text = `${student.displayName || ""} ${student.email || ""}`.toLowerCase();
      return !query || text.includes(query);
    })
    .sort((a, b) => (a.displayName || "").localeCompare(b.displayName || ""));

  if (!students.length) {
    districtRosterList.innerHTML = '<p class="admin-empty">No students have joined this district yet.</p>';
    return;
  }

  students.forEach((student) => {
    const classroom = getDistrictClassroomById(student.assignedClassId);
    const row = document.createElement("div");
    row.className = "admin-row";
    const status = classroom
      ? `Enrolled · ${classroom.className || classroom.classType || "Class"}`
      : "Waiting for classroom assignment";
    row.innerHTML = `
      <div class="admin-row-main">
        <div class="admin-row-title">${sanitizeText(student.displayName || "Student")}</div>
        <div class="admin-row-subtitle">${sanitizeText(student.email || "No email")}</div>
        <div class="admin-row-subtitle">${sanitizeText(status)}</div>
      </div>
    `;
    const controls = document.createElement("div");
    controls.className = "approval-controls";
    if (classroom) {
      const removeBtn = document.createElement("button");
      removeBtn.className = "btn danger";
      removeBtn.textContent = "Remove from classroom";
      removeBtn.addEventListener("click", () => removeStudentFromClassroom(student.studentId, classroom.classId));
      controls.appendChild(removeBtn);
    }
    const removeDistrictBtn = document.createElement("button");
    removeDistrictBtn.className = "btn danger";
    removeDistrictBtn.textContent = "Remove from district";
    removeDistrictBtn.addEventListener("click", () => removeStudentFromDistrict(student.studentId));
    controls.appendChild(removeDistrictBtn);
    row.appendChild(controls);
    districtRosterList.appendChild(row);
  });
}

async function removeStudentFromClassroom(studentId, classId) {
  const districtId = userProfile?.districtId || getAdminScopeDistrictId();
  if (!studentId || !classId || !districtId) return;
  await update(ref(db, `classrooms/${classId}/students/${studentId}`), {
    active: false,
    removedAt: Date.now(),
    removedBy: currentUser?.uid || null
  });
  // The student may still be in other classes: point them at one of those.
  const classesSnap = await get(ref(db, `studentAccounts/${studentId}/classes`)).catch(() => null);
  const remaining = Object.keys(classesSnap?.val() || {}).filter((id) => id !== classId);
  const nextClassId = remaining[0] || null;
  await update(ref(db, `districtPending/${districtId}/${studentId}`), {
    assignedClassId: nextClassId,
    status: nextClassId ? "assigned" : "pending",
    unassignedAt: Date.now(),
    updatedAt: Date.now()
  });
  await update(ref(db, `studentAccounts/${studentId}`), {
    [`classes/${classId}`]: null,
    ...(nextClassId ? {} : { classId: null, studentId: null, classCode: null, classType: "", teacherName: "" }),
    updatedAt: Date.now()
  });
  statusBanner.textContent = remaining.length
    ? `Student removed from this classroom. They're still in ${remaining.length} other class${remaining.length === 1 ? "" : "es"}.`
    : "Student removed from the classroom.";
}

async function removeStudentFromDistrict(studentId) {
  const districtId = getAdminScopeDistrictId();
  if (!studentId || !districtId) return;
  const student = districtStudentsCache?.[studentId] || {};
  // Take them out of every class they're in.
  const classesSnap = await get(ref(db, `studentAccounts/${studentId}/classes`)).catch(() => null);
  const classIds = new Set(Object.keys(classesSnap?.val() || {}));
  if (student.assignedClassId) classIds.add(student.assignedClassId);
  await Promise.all([...classIds].map((id) => update(ref(db, `classrooms/${id}/students/${studentId}`), {
    active: false,
    removedAt: Date.now(),
    removedBy: currentUser?.uid || null
  }).catch(() => {})));
  await remove(ref(db, `districtPending/${districtId}/${studentId}`));
  await update(ref(db, `studentAccounts/${studentId}`), {
    districtId: null,
    districtName: "",
    pendingId: studentId,
    classes: null,
    classId: null,
    studentId: null,
    classCode: null,
    classType: "",
    teacherName: "",
    updatedAt: Date.now()
  });
  statusBanner.textContent = "Student removed from the district.";
}

async function createDistrict() {
  if (!adminContext || adminContext.role !== "super_admin") return;

  const name = districtNameInput.value.trim();
  if (!name) {
    statusBanner.textContent = "Enter a district name.";
    return;
  }

  const districtId = push(ref(db, "districts")).key;
  await set(ref(db, `districts/${districtId}`), {
    districtId,
    name,
    createdBy: currentUser.uid,
    createdAt: Date.now()
  });
  await createStudentInvite(db, { districtId, districtName: name, uid: currentUser.uid }).catch(() => {});

  const slugInput = document.getElementById("district-slug-input");
  const slug = normalizeSlug(slugInput?.value || "");
  if (slug) {
    const problem = slugProblem(slug);
    const taken = problem ? null : (await get(ref(db, `districtSlugs/${slug}`))).val();
    if (problem || taken) {
      statusBanner.textContent = `District created, but its address wasn't saved: ${problem || `${slug}.antiblocked.com is taken`}. Set one under Policies.`;
    } else {
      await update(ref(db), {
        [`districtSlugs/${slug}`]: { districtId, name, ownerUid: currentUser.uid, createdAt: Date.now() },
        [`districtDirectory/${slug}`]: { districtId, name },
        [`districts/${districtId}/slug`]: slug
      });
    }
  }
  if (slugInput) { slugInput.value = ""; slugInput.dataset.edited = ""; }

  adminContext.activeDistrictId = districtId;
  districtNameInput.value = "";
  createDistrictModal.classList.add("hidden");
  statusBanner.textContent = `District created: ${name}`;
}

// A new student link: the old one stops working for new students. Students who joined stay.
async function makeStudentLink() {
  if (!adminContext) return;
  const scopeDistrictId = getAdminScopeDistrictId();
  if (!scopeDistrictId) return;
  const district = districtsCache[scopeDistrictId] || {};
  const oldToken = district.studentInvite || "";
  if (oldToken && !window.confirm("Make a new student link?\n\nThe current link stops working. Students who already joined stay in the district.")) return;
  try {
    const token = await createStudentInvite(db, { districtId: scopeDistrictId, districtName: district.name, uid: currentUser?.uid, oldToken });
    districtsCache[scopeDistrictId] = { ...district, studentInvite: token };
    renderStudentLink();
    await copyText(studentJoinUrl(token));
    showToast(oldToken ? "New student link made and copied. The old link no longer works." : "Student link made and copied. Share it with your teachers and students.");
  } catch (error) {
    statusBanner.textContent = `Couldn't make the student link: ${error?.message || "try again"}.`;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function copyStudentLink() {
  if (!adminContext) return;
  const token = districtsCache[getAdminScopeDistrictId()]?.studentInvite;
  if (!token) {
    statusBanner.textContent = "Make a student link first.";
    return;
  }
  const url = studentJoinUrl(token);
  if (await copyText(url)) showToast("Student link copied. Students open it and sign in with Google.");
  else statusBanner.textContent = `Copy failed. Student link: ${url}`;
}

function openManagedClassroom(room) {
  if (!room?.classId) return;
  managedClassroomId = room.classId;
  selectedStudentContext = null;
  classRefPath = `classrooms/${room.classId}`;
  managedClassroomLabel.textContent = `Managing ${room.teacherName || "Teacher"} · ${room.classCode || "N/A"}`;
  managedClassroomBar.classList.remove("hidden");
  statusBanner.textContent = `Managing classroom ${room.classCode || "N/A"} in ${room.districtName || "district"}.`;
  setRoleUI("admin_manage");
  activateTab("screens");
  watchClassroom();
}

function closeManagedClassroom() {
  managedClassroomId = null;
  selectedStudentContext = null;
  classRefPath = "";
  classroomData = null;
  screensGrid.innerHTML = "";
  screensGrid.dataset.state = "";
  screenCardsByKey.clear();
  screenEntriesByKey.clear();
  studentsList.innerHTML = "";
  classCodeDisplay.textContent = "------";
  managedClassroomBar.classList.add("hidden");
  if (stopClassroomWatcher) {
    stopClassroomWatcher();
    stopClassroomWatcher = null;
  }
  stopTeacherHeartbeat();
  statusBanner.textContent = "Returned to district admin controls.";
  setRoleUI("admin");
  activateTab("admin");
}

async function createClassroomForTeacher() {
  // Deprecated by class picker flow; kept for legacy compatibility.
  return;
}

function watchClassroom() {
  if (!classRefPath) return;
  if (stopClassroomWatcher) {
    stopClassroomWatcher();
    stopClassroomWatcher = null;
  }
  stopClassroomWatcher = onValue(ref(db, classRefPath), (snapshot) => {
    classroomData = snapshot.val();
    coTeachersUi.setClass(classRefPath.split("/").pop(), classroomData ? { ...classroomData, classId: classRefPath.split("/").pop() } : null);
    renderClassroomViews();
  });
  watchPulseData(classRefPath.split("/").pop());
  engage.setClass(classRefPath.split("/").pop());
}

function isStudentOffline(student) {
  const lastSeen = Number(student?.lastSeen || 0);
  if (!lastSeen) return true;
  return (Date.now() - lastSeen) > STUDENT_OFFLINE_TIMEOUT_MS;
}

function getScreenPreviewMarkup(student, fallbackLabel = "Preview unavailable for this tab.") {
  if (isStudentOffline(student)) {
    return '<div class="screen-offline-box">Student Offline</div>';
  }

  if (student.lastScreenshot) {
    return `<img src="${student.lastScreenshot}" alt="${student.displayName || "Student"}">`;
  }

  return `
    <div class="screen-unavailable">
      <strong>${student.screenshotReason || fallbackLabel}</strong>
      <span>${student.currentUrl || "Protected or internal Chrome tab"}</span>
    </div>
  `;
}

function setScreenModalPreview(student) {
  if (isStudentOffline(student)) {
    screenModalImage.src = "";
    screenModalImage.alt = "Student Offline";
    screenModalImage.classList.add("preview-unavailable", "preview-offline");
    if (screenModalOfflinePlaceholder) screenModalOfflinePlaceholder.textContent = "Student Offline";
    screenModalOfflinePlaceholder?.classList.remove("hidden");
    return;
  }

  screenModalOfflinePlaceholder?.classList.add("hidden");
  screenModalImage.classList.remove("preview-offline");

  if (student.lastScreenshot) {
    if (screenModalImage.getAttribute("src") !== student.lastScreenshot) screenModalImage.src = student.lastScreenshot;
    screenModalImage.alt = student.displayName || "Student screen";
    screenModalImage.classList.remove("preview-unavailable");
    return;
  }

  screenModalImage.src = "";
  screenModalImage.alt = student.screenshotReason || "Preview unavailable";
  screenModalImage.classList.add("preview-unavailable");
  if (screenModalOfflinePlaceholder) {
    screenModalOfflinePlaceholder.textContent = student.screenshotReason || "Live preview unavailable for this tab";
    screenModalOfflinePlaceholder.classList.remove("hidden");
  }
}

function renderClassroomViews() {
  const entries = [];
  let settings = { blockedDomains: [], blockedCategories: [], allowedLinks: [] };

  if (viewingAllClassrooms) {
    teacherClassesCache
      .filter((room) => allClassroomSelection.has(room.classId))
      .forEach((room) => {
        Object.entries(room.students || {})
          .filter(([, student]) => student?.active)
          .forEach(([studentId, student]) => {
            entries.push({
              renderId: `${room.classId}:${studentId}`,
              classId: room.classId,
              className: room.className || room.classType || "Class",
              studentId,
              student
            });
          });
      });
  } else {
    if (!classroomData) return;
    settings = classroomData.settings || settings;
    const currentClassId = classRefPath.split("/").pop();
    Object.entries(classroomData.students || {})
      .filter(([, student]) => student?.active)
      .forEach(([studentId, student]) => {
        entries.push({
          renderId: studentId,
          classId: currentClassId,
          className: classroomData.className || classroomData.classType || "Class",
          studentId,
          student
        });
      });
  }

  lastViewEntries = entries;
  renderScreensGrid(entries);
  renderSessionStats(entries, settings);
  renderPulse(entries, settings);
  engage.setRoster(
    viewingAllClassrooms ? null : entries.map((e) => ({ id: e.studentId, name: e.student.displayName || "Student", online: !isStudentOffline(e.student) })),
    viewingAllClassrooms ? null : classroomData
  );
  // Heartbeats change lastSeen every second. Redraw these lists only when
  // something they show changes, so their buttons don't lose clicks.
  const listSig = JSON.stringify([
    viewingAllClassrooms,
    settings,
    entries.map((e) => {
      const { lastSeen, lastScreenshot, ...rest } = e.student || {};
      return [e.classId, e.studentId, e.className, entryStatus(e.student), rest];
    })
  ]);
  if (listSig !== lastListSig) {
    lastListSig = listSig;
    renderStudentsTable(entries);
    renderTabManagement(entries);
    renderControlTargets(entries);
    renderHistoryView(entries);
  }

  if (!screenModal.classList.contains("hidden") && selectedStudentContext) {
    const focusedStudent = viewingAllClassrooms
      ? teacherClassesCache
          .find((room) => room.classId === selectedStudentContext.classId)
          ?.students?.[selectedStudentContext.studentId]
      : classroomData?.students?.[selectedStudentContext.studentId];

    if (focusedStudent?.active) {
      const activeClassName = viewingAllClassrooms
        ? teacherClassesCache.find((room) => room.classId === selectedStudentContext.classId)?.className
          || teacherClassesCache.find((room) => room.classId === selectedStudentContext.classId)?.classType
          || "Class"
        : classroomData?.className || classroomData?.classType || "Class";

      screenModalTitle.textContent = viewingAllClassrooms
        ? `${focusedStudent.displayName || "Student screen"} · ${activeClassName}`
        : focusedStudent.displayName || "Student screen";
      safeRender("screen preview", () => setScreenModalPreview(focusedStudent));
      safeRender("tabs panel", () => renderStudentModalPanel(focusedStudent));
    } else {
      screenModal.classList.add("hidden");
      selectedStudentContext = null;
    }
  }

  const isTeacher = userProfile?.role === "teacher";
  const districtBlockedDomains = Array.isArray(districtsCache?.[userProfile?.districtId]?.settings?.blockedDomains)
    ? districtsCache[userProfile.districtId].settings.blockedDomains
    : null;
  const districtBlockedCategories = Array.isArray(districtsCache?.[userProfile?.districtId]?.settings?.blockedCategories)
    ? districtsCache[userProfile.districtId].settings.blockedCategories
    : null;
  const districtAllowedLinks = Array.isArray(districtsCache?.[userProfile?.districtId]?.settings?.allowedLinks)
    ? districtsCache[userProfile.districtId].settings.allowedLinks
    : null;

  blockedDomainsInput.disabled = viewingAllClassrooms;
  teacherWatchVisibilityToggle.disabled = viewingAllClassrooms;
  alwaysAllowedLinksInput.disabled = viewingAllClassrooms;
  blockedCategoriesSelect.disabled = viewingAllClassrooms;
  settingsClassNameInput.disabled = viewingAllClassrooms;
  settingsClassTypeInput.disabled = viewingAllClassrooms;
  saveSettingsBtn.disabled = viewingAllClassrooms;
  openTestModeBtn.disabled = viewingAllClassrooms || !classRefPath;
  const testModeOn = !viewingAllClassrooms && Boolean(settings.testModeEnabled);
  openTestModeBtn.classList.toggle("is-on", testModeOn);
  openTestModeBtn.innerHTML = `<svg class="ico"><use href="#i-test"/></svg>${testModeOn ? "Test running" : "Start a test"}`;
  [onlyAllowedToggle, onlyAllowedSitesInput, blockAiOverviewToggle, enforceSafeSearchToggle, blockedKeywordsInput, saveBlockingBtn]
    .forEach((el) => { if (el) el.disabled = viewingAllClassrooms; });
  navOnlyAllowedBadge?.classList.toggle("hidden", viewingAllClassrooms || !settings.onlyAllowedSitesEnabled);
  if (settingsFormDirty) {
    syncCategoryChips();
    return;
  }
  settingsClassNameInput.value = viewingAllClassrooms ? "" : (classroomData?.className || "");
  settingsClassTypeInput.value = viewingAllClassrooms ? "Other" : (classroomData?.classType || "Other");
  teacherWatchVisibilityToggle.checked = viewingAllClassrooms ? false : Boolean(settings.showScreenWatchStatus);
  const visibleDomains = isTeacher && districtBlockedDomains
    ? districtBlockedDomains
    : (settings.blockedDomains || []);
  const visibleCategories = isTeacher && districtBlockedCategories
    ? districtBlockedCategories
    : (settings.blockedCategories || []);
  const visibleAllowedLinks = isTeacher && districtAllowedLinks
    ? districtAllowedLinks
    : (settings.allowedLinks || []);

  blockedDomainsInput.value = viewingAllClassrooms ? "" : visibleDomains.join(", ");
  alwaysAllowedLinksInput.value = viewingAllClassrooms
    ? ""
    : Array.from(new Set([...(visibleAllowedLinks || []), RESTRICTED_DISTRICT_DOMAIN])).join("\n");
  const selectedCategories = new Set(viewingAllClassrooms ? [] : visibleCategories);
  Array.from(blockedCategoriesSelect.options).forEach((option) => {
    option.selected = selectedCategories.has(option.value);
  });

  onlyAllowedToggle.checked = !viewingAllClassrooms && Boolean(settings.onlyAllowedSitesEnabled);
  onlyAllowedSitesInput.value = viewingAllClassrooms ? "" : (settings.onlyAllowedSites || []).join("\n");
  blockAiOverviewToggle.checked = viewingAllClassrooms ? true : settings.blockAiOverview !== false;
  enforceSafeSearchToggle.checked = !viewingAllClassrooms && Boolean(settings.enforceSafeSearch);
  blockedKeywordsInput.value = viewingAllClassrooms ? "" : (settings.blockedKeywords || []).join("\n");
  onlyAllowedCard?.classList.toggle("is-on", onlyAllowedToggle.checked);
  syncCategoryChips();
}

function watchPendingStudents() {
  if (!userProfile?.districtId) return;
  if (stopPendingStudentsWatcher) {
    stopPendingStudentsWatcher();
    stopPendingStudentsWatcher = null;
  }
  stopPendingStudentsWatcher = onValue(ref(db, `districtPending/${userProfile.districtId}`), (snapshot) => {
    pendingStudentsCache = snapshot.val() || {};
  });
}

function watchTeacherDistrict() {
  if (!userProfile?.districtId) return;
  if (stopTeacherDistrictWatcher) {
    stopTeacherDistrictWatcher();
    stopTeacherDistrictWatcher = null;
  }
  stopTeacherDistrictWatcher = onValue(ref(db, `districts/${userProfile.districtId}`), (snapshot) => {
    const district = snapshot.val();
    const inviteToken = district?.studentInvite || "";
    classCodeDisplay.textContent = inviteToken ? shortJoinUrl(inviteToken) : "Not made yet";
    classCodeDisplay.classList.toggle("empty", !inviteToken);
    classCodeDisplay.dataset.url = inviteToken ? studentJoinUrl(inviteToken) : "";
    classCodeDisplay.title = inviteToken ? studentJoinUrl(inviteToken) : "Your district admin makes the student link";
    if (district) {
      districtsCache[userProfile.districtId] = district;
    }
    applyDistrictFeatures(district?.features || {});
    if (classroomData && !viewingAllClassrooms) {
      renderClassroomViews();
    }
  });
}

// Features the district turned off disappear from the teacher dashboard too.
function applyDistrictFeatures(features) {
  document.body.classList.toggle("feat-no-lessons", features.lessons === false);
  document.body.classList.toggle("feat-no-chat", features.studentChat === false);
  document.body.classList.toggle("feat-no-ai", features.teacherAi === false);
  if (features.teacherAi === false && document.querySelector('[data-tab="aitools"].active')) {
    document.querySelector('[data-tab="screens"], .tab-btn:not(.hidden)')?.click();
  }
  if (features.lessons === false && document.querySelector('[data-tab="lessons"].active')) {
    document.querySelector('[data-tab="screens"], .tab-btn:not(.hidden)')?.click();
  }
}

function watchTeacherClasses() {
  if (!currentUser) return;
  if (stopTeacherClassesWatcher) {
    stopTeacherClassesWatcher();
    stopTeacherClassesWatcher = null;
  }
  // Classes this teacher owns, plus classes another teacher added them to.
  let ownRooms = [];
  let coRooms = [];
  const merge = () => {
    const ownIds = new Set(ownRooms.map((room) => room.classId));
    teacherClassesCache = [...ownRooms, ...coRooms.filter((room) => !ownIds.has(room.classId))];
    renderClassPicker();
    renderCurrentViewLabel();
    if (viewingAllClassrooms) renderClassroomViews();
  };
  const ownClasses = query(ref(db, "classrooms"), orderByChild("teacherId"), equalTo(currentUser.uid));
  const stopOwn = onValue(ownClasses, (snapshot) => {
    const all = snapshot.val() || {};
    ownRooms = Object.values(all).filter((room) => room.teacherId === currentUser.uid);
    merge();
  });
  const stopCo = watchCoClasses(db, currentUser.uid, (rooms) => { coRooms = rooms; merge(); });
  stopTeacherClassesWatcher = () => { stopOwn(); stopCo(); };
}

function showClassPicker() {
  classPickerPage.classList.remove("hidden");
  appLayout.classList.add("hidden");
  renderClassPicker();
}

function hideClassPickerPage() {
  classPickerPage.classList.add("hidden");
  appLayout.classList.remove("hidden");
}

function renderClassPicker() {
  if (!classPickerList) return;
  viewAllClassesBtn.disabled = !teacherClassesCache.length;
  // Student heartbeats update the classrooms node every second; only rebuild when
  // something on these cards changes, or the fade-in restarts and cards flicker.
  const pickerRooms = Array.isArray(teacherClassesCache) ? teacherClassesCache : [];
  const pickerSig = JSON.stringify(pickerRooms.map((room) => [
    room.classId, room.className, room.classType, room.classCode,
    Object.values(room.students || {}).filter((st) => st?.active).length,
    allClassroomSelection.has(room.classId)
  ]));
  if (classPickerList.__sig === pickerSig) return;
  classPickerList.__sig = pickerSig;
  classPickerList.innerHTML = "";

  if (!teacherClassesCache.length) {
    classPickerList.innerHTML = "<div class=\"card\">No classes yet. Click + to create one.</div>";
    return;
  }

  teacherClassesCache.forEach((room) => {
    const card = document.createElement("div");
    card.className = "class-card";
    const studentCount = Object.values(room.students || {}).filter((s) => s?.active).length;
    const head = document.createElement("div");
    head.className = "class-card-head";

    const title = document.createElement("div");
    title.innerHTML = `<strong>${sanitizeText(room.className || room.classType || "Class")}</strong>${room.coTeaching ? `<span class="class-card-co">Co-teaching · ${sanitizeText(room.teacherName || "another teacher")}</span>` : ""}`;

    const checkbox = document.createElement("input");
    checkbox.className = "class-card-checkbox";
    checkbox.type = "checkbox";
    checkbox.checked = allClassroomSelection.has(room.classId);
    checkbox.addEventListener("click", (event) => event.stopPropagation());
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        allClassroomSelection.add(room.classId);
      } else {
        allClassroomSelection.delete(room.classId);
      }
    });

    head.appendChild(title);
    head.appendChild(checkbox);

    const meta = document.createElement("div");
    meta.className = "class-card-meta";
    meta.innerHTML = `
      <div>${studentCount} students</div>
      <div>${room.classType || "Class"}</div>
      <div>${room.classCode || "No class code"}</div>
    `;

    card.appendChild(head);
    card.appendChild(meta);
    card.addEventListener("click", () => selectClassroom(room.classId));
    classPickerList.appendChild(card);
  });
}

function renderCurrentViewLabel() {
  if (viewingAllClassrooms) {
    const selectedRooms = teacherClassesCache.filter((room) => allClassroomSelection.has(room.classId));
    classViewLabel.textContent = selectedRooms.length
      ? `Viewing all students across ${selectedRooms.length} classrooms.`
      : "Select classrooms to view all screens.";
    return;
  }

  const activeRoom = teacherClassesCache.find((room) => room.classId === activeTeacherClassId);
  classViewLabel.textContent = activeRoom
    ? `${activeRoom.className || activeRoom.classType || "Class"}`
    : "Select a classroom to continue.";
}

async function selectClassroom(classId) {
  if (!currentUser || !classId) return;
  viewingAllClassrooms = false;
  activeTeacherClassId = classId;
  settingsFormDirty = false;
  allClassroomSelection.add(classId);
  selectedStudentContext = null;
  await update(ref(db, `users/${currentUser.uid}`), {
    activeClassId: classId,
    updatedAt: Date.now()
  });
  classRefPath = `classrooms/${classId}`;
  hideClassPickerPage();
  renderCurrentViewLabel();
  startTeacherHeartbeat(classId);
  watchClassroom();
}

function openAllClassroomsView() {
  if (!allClassroomSelection.size) {
    statusBanner.textContent = "Select at least one classroom first.";
    return;
  }

  viewingAllClassrooms = true;
  settingsFormDirty = false;
  activeTeacherClassId = null;
  selectedStudentContext = null;
  classRefPath = "";
  classroomData = null;
  engage.setClass("");
  coTeachersUi.setClass("", null);
  if (stopClassroomWatcher) {
    stopClassroomWatcher();
    stopClassroomWatcher = null;
  }
  stopTeacherHeartbeat();
  hideClassPickerPage();
  activateTab("screens");
  renderCurrentViewLabel();
  renderClassroomViews();
}

function renderClassStudentsPicker() {
  renderStudentPicker(classStudentsList, document.getElementById("class-students-search"));
}

async function createClassFromPicker() {
  if (!userProfile || userProfile.role !== "teacher") return;
  const className = newClassNameInput.value.trim();
  const classType = newClassTypeInput.value || "Other";
  if (!className) {
    statusBanner.textContent = "Enter a class name.";
    return;
  }

  const classId = push(ref(db, "classrooms")).key;
  const classCode = generateClassCode();
  const selectedIds = Array.from(classStudentsList.querySelectorAll("input[type=\"checkbox\"]:checked"))
    .map((input) => input.value);

  await set(ref(db, `classrooms/${classId}`), {
    classId,
    classCode,
    className,
    classType,
    teacherId: currentUser.uid,
    teacherName: userProfile.displayName || "",
    districtId: userProfile.districtId || null,
    districtName: userProfile.districtName || "",
    createdAt: Date.now(),
    settings: {
      blockedDomains: [],
      blockedCategories: [],
      allowedLinks: [RESTRICTED_DISTRICT_DOMAIN],
      // The district's defaults for new classes.
      chatEnabled: districtsCache[userProfile.districtId]?.classDefaults?.chatEnabled !== false,
      showScreenWatchStatus: districtsCache[userProfile.districtId]?.classDefaults?.showScreenWatchStatus === true,
      testModeEnabled: false,
      testModeAllowedLinks: []
    },
    commands: {}
  });

  await Promise.all(selectedIds.map((studentId) => assignStudentToClassroom(studentId, classId)));

  await update(ref(db, `users/${currentUser.uid}`), {
    activeClassId: classId,
    updatedAt: Date.now()
  });

  activeTeacherClassId = classId;
  viewingAllClassrooms = false;
  allClassroomSelection.add(classId);
  newClassNameInput.value = "";
  classCreateModal.classList.add("hidden");
  hideClassPickerPage();
  classRefPath = `classrooms/${classId}`;
  renderCurrentViewLabel();
  startTeacherHeartbeat(classId);
  watchClassroom();
}

function openScreenModal(studentId, classId, student, className = "") {
  selectedStudentContext = { studentId, classId };
  showingStudentHistory = false;
  if (historyFilterSelect) historyFilterSelect.value = "all";
  if (historySearchInput) historySearchInput.value = "";
  updateHistoryControlsVisibility();
  if (toggleHistoryBtn) {
    toggleHistoryBtn.textContent = "View History";
    toggleHistoryBtn.classList.remove("active");
  }
  screenModalTitle.textContent = className
    ? `${student?.displayName || "Student screen"} · ${className}`
    : student?.displayName || "Student screen";
  // Show the popup first: a bad field in one student's data must never stop it opening.
  screenModal.classList.remove("hidden");
  screenModalTabs.__sig = "";
  safeRender("screen preview", () => setScreenModalPreview(student || {}));
  safeRender("tabs panel", () => renderStudentModalPanel(student || {}));
}

function safeRender(label, fn) {
  try {
    fn();
  } catch (error) {
    console.error(`[AntiBlocked] Could not render ${label}:`, error);
  }
}

function updateHistoryControlsVisibility() {
  historyControls?.classList.toggle("hidden", !showingStudentHistory);
}

function getFocusedStudent() {
  if (!selectedStudentContext) return null;
  return viewingAllClassrooms
    ? teacherClassesCache
        .find((room) => room.classId === selectedStudentContext.classId)
        ?.students?.[selectedStudentContext.studentId]
    : classroomData?.students?.[selectedStudentContext.studentId];
}

function rerenderFocusedStudentModalPanel() {
  const focusedStudent = getFocusedStudent();
  if (focusedStudent) {
    renderStudentModalPanel(focusedStudent);
  }
}

function renderStudentModalPanel(student) {
  if (showingStudentHistory) {
    renderStudentHistoryPanel(student);
  } else {
    renderStudentTabsPanel(student);
  }
}

function renderStudentTabsPanel(student) {
  const tabs = (Array.isArray(student.openTabs) ? student.openTabs : Object.values(student.openTabs || {})).filter(Boolean);
  const tabsSig = JSON.stringify([selectedStudentContext?.studentId, tabs.map((t) => [t.id, t.title, t.url, t.active, isDomainBlockedForClass(getDomainFromUrl(t.url || ""), selectedStudentContext?.classId)])]);
  if (screenModalTabs.__sig === tabsSig && screenModalTabs.__mode === "tabs") return;
  screenModalTabs.__sig = tabsSig;
  screenModalTabs.__mode = "tabs";
  tabsCount.textContent = tabs.length ? `${tabs.length} open` : "";
  screenModalTabs.innerHTML = "";
  if (!tabs.length) {
    screenModalTabs.innerHTML = "<div class=\"tab-row\">No tab data yet.</div>";
    return;
  }

  tabs.forEach((tab) => {
    const row = document.createElement("div");
    row.className = tab.active ? "tab-row active-tab" : "tab-row";

    const title = document.createElement("div");
    title.className = "tab-title";
    title.textContent = tab.title || "Untitled";

    const url = document.createElement("div");
    url.className = "tab-url";
    url.textContent = tab.url || "";

    const domain = getDomainFromUrl(tab.url || "");
    const blocked = isDomainBlockedForClass(domain, selectedStudentContext?.classId);

    const actionsCol = document.createElement("div");
    actionsCol.className = "tab-actions-col";

    const blockToggleBtn = document.createElement("button");
    blockToggleBtn.className = `tab-action-btn ${blocked ? "unblock" : "block"}`;
    blockToggleBtn.type = "button";
    blockToggleBtn.textContent = blocked ? "Unblock" : "Block";
    blockToggleBtn.disabled = !domain;
    blockToggleBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      if (!domain) return;
      await toggleDomainBlock(domain, selectedStudentContext?.classId, {
        source: "tabs",
        tabId: typeof tab.id === "number" ? tab.id : null
      });
    });

    const closeBtn = document.createElement("button");
    closeBtn.className = "tab-action-btn";
    closeBtn.type = "button";
    closeBtn.textContent = "X";
    closeBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      if (typeof tab.id === "number") {
        row.style.opacity = "0.55";
        statusBanner.textContent = `Closing tab: ${tab.title || "Untitled"}`;
        await pushControlCommand("CLOSE_TAB", { tabId: tab.id });
      }
    });

    row.addEventListener("click", () => {
      if (typeof tab.id === "number") {
        pushControlCommand("FOCUS_TAB", { tabId: tab.id });
      }
    });

    row.appendChild(title);
    row.appendChild(url);
    actionsCol.appendChild(blockToggleBtn);
    actionsCol.appendChild(closeBtn);
    row.appendChild(actionsCol);
    screenModalTabs.appendChild(row);
  });
}

function renderStudentHistoryPanel(student) {
  const history = Array.isArray(student.tabHistory) ? [...student.tabHistory] : [];
  history.sort((a, b) => (b?.at || 0) - (a?.at || 0));
  const eventFilter = historyFilterSelect?.value || "all";
  const search = String(historySearchInput?.value || "").trim().toLowerCase();

  const filtered = history.filter((entry) => {
    const eventType = String(entry?.eventType || "visited").toLowerCase();
    if (eventFilter !== "all" && eventType !== eventFilter) return false;

    if (!search) return true;
    const url = String(entry?.url || "").toLowerCase();
    const title = String(entry?.title || "").toLowerCase();
    let host = "";
    try {
      host = new URL(entry?.url || "").hostname.toLowerCase();
    } catch {
      host = "";
    }

    return url.includes(search) || title.includes(search) || host.includes(search);
  });

  tabsCount.textContent = history.length
    ? `${filtered.length}/${history.length} events`
    : "";
  screenModalTabs.__mode = "history";
  screenModalTabs.innerHTML = "";

  if (!history.length) {
    screenModalTabs.innerHTML = '<div class="tab-row">No history data yet.</div>';
    return;
  }

  if (!filtered.length) {
    screenModalTabs.innerHTML = '<div class="tab-row">No history items match this filter.</div>';
    return;
  }

  filtered.forEach((entry) => {
    const row = document.createElement("div");
    const eventType = String(entry?.eventType || "visited").toLowerCase();
    row.className = eventType === "deleted" ? "tab-row deleted-tab" : "tab-row";

    const title = document.createElement("div");
    title.className = "tab-title";
    title.textContent = entry.title || "Untitled";

    const url = document.createElement("div");
    url.className = "tab-url";
    url.textContent = entry.url || "";

    const domain = getDomainFromUrl(entry.url || "");
    const blocked = isDomainBlockedForClass(domain, selectedStudentContext?.classId);

    const actionsCol = document.createElement("div");
    actionsCol.className = "tab-actions-col";

    const blockToggleBtn = document.createElement("button");
    blockToggleBtn.className = `tab-action-btn ${blocked ? "unblock" : "block"}`;
    blockToggleBtn.type = "button";
    blockToggleBtn.textContent = blocked ? "Unblock" : "Block";
    blockToggleBtn.disabled = !domain;
    blockToggleBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      if (!domain) return;
      await toggleDomainBlock(domain, selectedStudentContext?.classId, {
        source: "history",
        tabId: null
      });
    });

    const eventBadge = document.createElement("span");
    eventBadge.className = `tab-event ${eventType === "deleted" ? "deleted" : "visited"}`;
    const time = entry?.at ? new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
    eventBadge.textContent = `${eventType === "deleted" ? "Deleted" : "Visited"}${time ? ` · ${time}` : ""}`;

    row.appendChild(title);
    row.appendChild(url);
    actionsCol.appendChild(eventBadge);
    actionsCol.appendChild(blockToggleBtn);
    row.appendChild(actionsCol);
    screenModalTabs.appendChild(row);
  });
}

function getDomainFromUrl(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function getClassroomById(classId) {
  if (!classId) return null;
  if (!viewingAllClassrooms && activeTeacherClassId === classId && classroomData) return classroomData;
  if (classroomData && classRefPath === `classrooms/${classId}`) return classroomData;
  const rooms = Array.isArray(teacherClassesCache) ? teacherClassesCache : Object.values(teacherClassesCache || {});
  return rooms.find((room) => room?.classId === classId) || null;
}

function isDomainBlockedForClass(domain, classId) {
  if (!domain || !classId) return false;
  const room = getClassroomById(classId);
  const raw = room?.settings?.blockedDomains;
  const blocked = (Array.isArray(raw) ? raw : Object.values(raw || {}))
    .map((entry) => String(entry || "").trim().toLowerCase())
    .filter(Boolean);
  return blocked.some((entry) => domain === entry || domain.endsWith(`.${entry}`) || entry.endsWith(`.${domain}`));
}

async function writeDistrictLog(action, payload = {}) {
  const districtId = userProfile?.districtId || adminContext?.districtId || adminContext?.activeDistrictId;
  if (!districtId) return;

  await push(ref(db, `districtLogs/${districtId}`), {
    action,
    createdAt: Date.now(),
    teacherUid: currentUser?.uid || "",
    teacherEmail: currentUser?.email || "",
    teacherName: userProfile?.displayName || currentUser?.displayName || "Teacher",
    districtId,
    districtName: userProfile?.districtName || adminContext?.districtName || "",
    ...payload
  });
}

async function toggleDomainBlock(domain, classId, options = {}) {
  if (!domain || !classId) return;
  const normalizedDomain = normalizeDomainEntry(domain);
  if (!normalizedDomain) return;

  const room = getClassroomById(classId);
  const roomSettings = room?.settings || {};
  const currentDomains = Array.isArray(roomSettings.blockedDomains)
    ? roomSettings.blockedDomains.map((d) => String(d || "").trim().toLowerCase()).filter(Boolean)
    : [];

  const currentlyBlocked = currentDomains.includes(normalizedDomain);
  if (!currentlyBlocked && isRestrictedDistrictDomain(normalizedDomain)) {
    statusBanner.textContent = RESTRICTED_DISTRICT_DOMAIN_ERROR;
    return;
  }
  const nextDomains = currentlyBlocked
    ? currentDomains.filter((d) => d !== normalizedDomain)
    : Array.from(new Set([...currentDomains, normalizedDomain]));

  statusBanner.textContent = currentlyBlocked
    ? `Unblocking ${normalizedDomain}...`
    : `Blocking ${normalizedDomain}...`;

  await update(ref(db, `classrooms/${classId}/settings`), {
    blockedDomains: nextDomains,
    updatedAt: Date.now(),
    updatedBy: currentUser?.uid || null
  });

  const districtId = userProfile?.districtId || adminContext?.districtId || adminContext?.activeDistrictId || null;
  if (districtId) {
    const districtSettingsSnap = await get(ref(db, `districts/${districtId}/settings`));
    const districtSettings = districtSettingsSnap.val() || {};
    const districtDomains = Array.isArray(districtSettings.blockedDomains)
      ? districtSettings.blockedDomains.map((d) => String(d || "").trim().toLowerCase()).filter(Boolean)
      : [];
    const districtAllowedLinks = Array.isArray(districtSettings.allowedLinks)
      ? districtSettings.allowedLinks.map((link) => normalizeAllowedLinkEntry(link)).filter(Boolean)
      : [];
    const mergedDomains = currentlyBlocked
      ? districtDomains.filter((d) => d !== normalizedDomain)
      : Array.from(new Set([...districtDomains, normalizedDomain])).filter((d) => !isRestrictedDistrictDomain(d));
    const mergedAllowedLinks = Array.from(new Set([...districtAllowedLinks, RESTRICTED_DISTRICT_DOMAIN]));

    await update(ref(db, `districts/${districtId}/settings`), {
      blockedDomains: mergedDomains,
      policyUpdatedAt: Date.now(),
      updatedAt: Date.now(),
      updatedBy: currentUser?.uid || null
    });

    await propagateDistrictSettingsToClassrooms(districtId, {
      blockedDomains: mergedDomains,
      blockedCategories: Array.isArray(districtSettings.blockedCategories)
        ? districtSettings.blockedCategories
        : [],
      allowedLinks: mergedAllowedLinks
    });

    if (currentlyBlocked) {
      await writeDistrictLog("unblock_domain", {
        domain: normalizedDomain,
        classId,
        className: room?.className || room?.classType || "Class",
        source: options.source || "tabs"
      });
    } else {
      await writeDistrictLog("block_domain", {
        domain: normalizedDomain,
        classId,
        className: room?.className || room?.classType || "Class",
        source: options.source || "tabs"
      });
    }
  }

  if (!currentlyBlocked && options?.tabId && typeof options.tabId === "number") {
    await pushControlCommand("CLOSE_TAB", { tabId: options.tabId });
  }

  statusBanner.textContent = currentlyBlocked
    ? `Unblocked ${normalizedDomain}`
    : `Blocked ${normalizedDomain}`;

  rerenderFocusedStudentModalPanel();
}

async function pushControlCommand(type, extra = {}) {
  if (!selectedStudentContext?.studentId) return;

  const targetPath = selectedStudentContext.classId
    ? `classrooms/${selectedStudentContext.classId}`
    : classRefPath;
  if (!targetPath) return;

  const payload = {
    type,
    createdAt: Date.now(),
    targetStudentId: selectedStudentContext.studentId,
    ...extra
  };

  await push(ref(db, `${targetPath}/commands`), payload);
  statusBanner.textContent = `Sent command: ${type}`;
}

async function saveClassroomSettings() {
  if (!classRefPath || viewingAllClassrooms) return;

  const className = settingsClassNameInput.value.trim();
  const classType = settingsClassTypeInput.value || "Other";
  const domains = blockedDomainsInput.value
    .split(/[\n,;]+/)
    .map((d) => normalizeDomainEntry(d))
    .filter(Boolean);
  if (domains.some((domain) => isRestrictedDistrictDomain(domain))) {
    statusBanner.textContent = RESTRICTED_DISTRICT_DOMAIN_ERROR;
    return;
  }
  const allowedLinks = Array.from(new Set(alwaysAllowedLinksInput.value
    .split(/[\n,;]+/)
    .map((link) => normalizeAllowedLinkEntry(link))
    .filter(Boolean)
    .concat(RESTRICTED_DISTRICT_DOMAIN)));
  const showScreenWatchStatus = Boolean(teacherWatchVisibilityToggle.checked);
  const onlyAllowedSites = Array.from(new Set(onlyAllowedSitesInput.value
    .split(/[\n,;]+/)
    .map((link) => normalizeAllowedLinkEntry(link))
    .filter(Boolean)));
  const blockedKeywords = Array.from(new Set(blockedKeywordsInput.value
    .split(/[\n,;]+/)
    .map((keyword) => keyword.trim().toLowerCase())
    .filter((keyword) => keyword.length >= 2)));
  settingsFormDirty = false;

  const isTeacher = userProfile?.role === "teacher";

  await update(ref(db, classRefPath), {
    className: className || classroomData?.className || "Class",
    classType,
    updatedAt: Date.now()
  });

  const categories = Array.from(blockedCategoriesSelect.selectedOptions).map((option) => option.value);

  await update(ref(db, `${classRefPath}/settings`), {
    blockedDomains: domains,
    blockedCategories: categories,
    allowedLinks,
    showScreenWatchStatus,
    onlyAllowedSitesEnabled: Boolean(onlyAllowedToggle.checked),
    onlyAllowedSites,
    blockAiOverview: Boolean(blockAiOverviewToggle.checked),
    enforceSafeSearch: Boolean(enforceSafeSearchToggle.checked),
    blockedKeywords,
    policyUpdatedAt: Date.now(),
    updatedAt: Date.now(),
    updatedBy: currentUser?.uid || null
  });

  if (isTeacher) {
    const districtId = userProfile?.districtId;
    if (!districtId) {
      statusBanner.textContent = "Classroom settings saved.";
      return;
    }

    const districtSettingsSnap = await get(ref(db, `districts/${districtId}/settings`));
    const districtSettings = districtSettingsSnap.val() || {};
    const existingDomains = Array.isArray(districtSettings.blockedDomains)
      ? districtSettings.blockedDomains.map((d) => String(d || "").trim().toLowerCase()).filter(Boolean)
      : [];
    const existingAllowedLinks = Array.isArray(districtSettings.allowedLinks)
      ? districtSettings.allowedLinks.map((link) => normalizeAllowedLinkEntry(link)).filter(Boolean)
      : [];
    const existingCategories = Array.isArray(districtSettings.blockedCategories)
      ? districtSettings.blockedCategories.map((category) => String(category || "").trim()).filter(Boolean)
      : [];

    const mergedDomains = Array.from(new Set([...existingDomains, ...domains])).filter((d) => !isRestrictedDistrictDomain(d));
    const mergedAllowedLinks = Array.from(new Set([...existingAllowedLinks, ...allowedLinks, RESTRICTED_DISTRICT_DOMAIN]));
    const mergedCategories = Array.from(new Set([...existingCategories, ...categories]));

    await update(ref(db, `districts/${districtId}/settings`), {
      blockedDomains: mergedDomains,
      blockedCategories: mergedCategories,
      allowedLinks: mergedAllowedLinks,
      policyUpdatedAt: Date.now(),
      updatedAt: Date.now(),
      updatedBy: currentUser?.uid || null
    });

    await propagateDistrictSettingsToClassrooms(districtId, {
      blockedDomains: mergedDomains,
      blockedCategories: mergedCategories,
      allowedLinks: mergedAllowedLinks,
      strictAllowlistEnabled: Boolean(districtSettings.strictAllowlistEnabled),
      blockGoogleLoginMethods: Boolean(districtSettings.blockGoogleLoginMethods),
      blockMicrosoftLoginMethods: Boolean(districtSettings.blockMicrosoftLoginMethods)
    });

    blockedDomainsInput.value = mergedDomains.join(", ");
    alwaysAllowedLinksInput.value = mergedAllowedLinks.join("\n");
    statusBanner.textContent = "Blocked/unblocked link settings synced to all classrooms in your district.";
    return;
  }

  statusBanner.textContent = "Settings saved.";
}

async function copyClassLink() {
  const url = classCodeDisplay.dataset.url || "";
  if (!url) {
    statusBanner.textContent = "Your district admin hasn't made a student link yet. Ask them to make one under District admin.";
    showToast("No student link yet. Your district admin makes it.");
    return;
  }
  if (await copyText(url)) showToast("Student link copied. Students open it and sign in with Google.");
  else statusBanner.textContent = `Copy failed. Student link: ${url}`;
}

function cleanupAllWatchers() {
  schools.setDistrict("");
  districtSettings.setDistrict("", null);
  if (stopUserWatcher) {
    stopUserWatcher();
    stopUserWatcher = null;
  }
  if (stopClassroomWatcher) {
    stopClassroomWatcher();
    stopClassroomWatcher = null;
  }
  engage.setClass("");
  coTeachersUi.setClass("", null);
  cleanupAdminWatchers();
  stopTeacherHeartbeat();
  if (stopPendingStudentsWatcher) {
    stopPendingStudentsWatcher();
    stopPendingStudentsWatcher = null;
  }
  if (stopTeacherClassesWatcher) {
    stopTeacherClassesWatcher();
    stopTeacherClassesWatcher = null;
  }
  if (stopTeacherDistrictWatcher) {
    stopTeacherDistrictWatcher();
    stopTeacherDistrictWatcher = null;
  }
}

function cleanupAdminWatchers() {
  if (stopPendingWatcher) {
    stopPendingWatcher();
    stopPendingWatcher = null;
  }
  if (stopDistrictsWatcher) {
    stopDistrictsWatcher();
    stopDistrictsWatcher = null;
  }
  if (stopAdminClassroomsWatcher) {
    stopAdminClassroomsWatcher();
    stopAdminClassroomsWatcher = null;
  }
  if (stopUsersWatcher) {
    stopUsersWatcher();
    stopUsersWatcher = null;
  }
  if (stopDistrictLogsWatcher) {
    stopDistrictLogsWatcher();
    stopDistrictLogsWatcher = null;
  }
  if (stopDistrictInvitesWatcher) {
    stopDistrictInvitesWatcher();
    stopDistrictInvitesWatcher = null;
  }
  if (stopDistrictRequestsWatcher) {
    stopDistrictRequestsWatcher();
    stopDistrictRequestsWatcher = null;
  }
  if (stopDistrictStudentsWatcher) {
    stopDistrictStudentsWatcher();
    stopDistrictStudentsWatcher = null;
  }
  districtStudentsCache = {};
}

// The teacher stays live while the dashboard is open, even in a background tab.
// Chrome slows timers in hidden tabs to about once a minute, so students treat a
// class as live for a few minutes after the last beat; closing the tab or losing
// the connection marks it offline at once through onDisconnect.
let heartbeatClassId = null;
function startTeacherHeartbeat(activeClassId) {
  const classId = activeClassId || userProfile?.activeClassId || userProfile?.classId;
  if (!userProfile || userProfile.role !== "teacher" || !classId) return;
  stopTeacherHeartbeat();
  heartbeatClassId = classId;
  setTeacherOnlineStatus(true, classId);
  teacherHeartbeatTimer = setInterval(() => {
    setTeacherOnlineStatus(true, classId);
  }, 15000);
}

document.addEventListener("visibilitychange", () => {
  // Back on the tab: beat right away instead of waiting for a slowed timer.
  if (heartbeatClassId && teacherHeartbeatTimer) setTeacherOnlineStatus(true, heartbeatClassId);
});

function stopTeacherHeartbeat() {
  if (teacherHeartbeatTimer) {
    clearInterval(teacherHeartbeatTimer);
    teacherHeartbeatTimer = null;
  }
  const classId = heartbeatClassId || userProfile?.activeClassId || userProfile?.classId;
  heartbeatClassId = null;
  if (userProfile?.role === "teacher" && classId) {
    return setTeacherOnlineStatus(false, classId);
  }
  return Promise.resolve();
}

const disconnectArmed = new Set();
async function armDisconnect(path) {
  if (disconnectArmed.has(path)) return;
  disconnectArmed.add(path);
  try {
    await onDisconnect(ref(db, path)).update({ online: false });
  } catch {
    disconnectArmed.delete(path);
  }
}
async function disarmDisconnect(path) {
  if (!disconnectArmed.delete(path)) return;
  await onDisconnect(ref(db, path)).cancel().catch(() => {});
}

// A class session: from when a teacher opens the class until nobody has had it open
// for a while. Students removed from a session (students/{id}/sessionRemoved holds its
// id) are back in the next one on their own. A reload or a quick switch keeps the session.
const SESSION_GAP_MS = 3 * 60 * 1000;
const classSessions = new Map();
async function classSessionFor(classId, statusPath) {
  if (classSessions.has(classId)) return { id: classSessions.get(classId) };
  const current = (await get(ref(db, statusPath)).catch(() => null))?.val() || {};
  // sessionSeenAt only moves while a teacher has the class open (lastSeen also moves when they leave).
  const fresh = current.sessionId && current.sessionSeenAt && Date.now() - Number(current.sessionSeenAt) < SESSION_GAP_MS;
  const id = fresh ? String(current.sessionId) : `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  classSessions.set(classId, id);
  return fresh ? { id } : { id, startedAt: Date.now() };
}

async function setTeacherOnlineStatus(online, classId) {
  if (!userProfile || userProfile.role !== "teacher" || !classId) return;
  try {
    const statusPath = `classrooms/${classId}/teacherStatus`;
    if (online) await armDisconnect(statusPath);
    else await disarmDisconnect(statusPath);
    const session = online ? await classSessionFor(classId, statusPath) : null;
    if (!online) classSessions.delete(classId);
    await update(ref(db, statusPath), {
      online,
      lastSeen: Date.now(),
      teacherName: userProfile.displayName || "",
      classType: classroomData?.classType || null,
      ...(session ? { sessionId: session.id, sessionSeenAt: Date.now() } : {}),
      ...(session?.startedAt ? { sessionStartedAt: session.startedAt } : {})
    });
    // Students see which classes are live from this district-wide list,
    // so they never need to read other classrooms.
    // Name the class the teacher is actually on, even before its data has loaded.
    const room = (Array.isArray(teacherClassesCache) ? teacherClassesCache.find((r) => r.classId === classId) : null)
      || (classRefPath.endsWith(`/${classId}`) ? classroomData : null) || {};
    const districtId = room.districtId || classroomData?.districtId || userProfile.districtId;
    if (districtId) {
      const onlinePath = `districtOnline/${districtId}/${classId}`;
      if (online) await armDisconnect(onlinePath);
      else await disarmDisconnect(onlinePath);
      await update(ref(db, onlinePath), {
        online,
        lastSeen: Date.now(),
        className: room.className || room.classType || "Class",
        classType: room.classType || "Other",
        teacherName: userProfile.displayName || room.teacherName || ""
      });
    }
  } catch {
    // No-op for heartbeat failures.
  }
}

function generateClassCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function setAuthError(error) {
  const code = error?.code || "unknown";
  const message = error?.message || "Authentication failed.";
  setAuthMessage(`${message} (${code})`);
}

function saveRememberChoice(remember) {
  try { localStorage.setItem("antiblocked.rememberMe", remember ? "1" : "0"); } catch { /* private mode */ }
  if (!remember) forgetDistrict();
}

function readRememberChoice() {
  try { return localStorage.getItem("antiblocked.rememberMe") !== "0"; } catch { return true; }
}

function setAuthMessage(message) {
  if (authStatus) authStatus.textContent = message;
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function handleDatabasePermissionError(error) {
  if (error?.message?.includes("Permission denied")) {
    statusBanner.textContent = "Firebase Realtime Database denied access. Check your database rules for users and pendingTeachers.";
    pendingView.classList.remove("hidden");
    return;
  }
  statusBanner.textContent = error?.message || "Database request failed.";
}

function sanitizeText(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

// Every student in the district, except ones already in `classId`, filtered by
// the search box. Checked boxes survive re-filtering.
function renderStudentPicker(listEl, searchEl, classId = "") {
  const checked = new Set([...listEl.querySelectorAll("input[type=checkbox]:checked")].map((input) => input.value));
  const pool = { ...(districtStudentsCache || {}), ...(pendingStudentsCache || {}) };
  const inClass = classId ? (classroomsCache?.[classId]?.students || (classRefPath === `classrooms/${classId}` ? classroomData?.students : null) || {}) : {};
  const classNameOf = (id) => {
    const room = classroomsCache?.[id] || (Array.isArray(teacherClassesCache) ? teacherClassesCache.find((r) => r.classId === id) : null);
    return room?.className || room?.classType || "";
  };
  const q = String(searchEl?.value || "").trim().toLowerCase();
  const all = Object.entries(pool)
    .filter(([id, s]) => s && s.status !== "denied" && !inClass[id]?.active)
    .sort((a, b) => String(a[1].displayName || a[1].email || "").localeCompare(String(b[1].displayName || b[1].email || "")));
  const shown = all.filter(([, s]) => !q || `${s.displayName || ""} ${s.email || ""}`.toLowerCase().includes(q));
  listEl.innerHTML = "";
  if (!all.length) {
    listEl.innerHTML = `<div class="sp-empty">${classId ? "Every student in your district is already in this class." : "No students in your district yet. Students appear here once they sign in to the AntiBlocked extension."}</div>`;
    return;
  }
  if (!shown.length) {
    listEl.innerHTML = `<div class="sp-empty">No students match “${sanitizeText(q)}”.</div>`;
    return;
  }
  shown.forEach(([id, s]) => {
    const inAClass = s.status === "assigned" && s.assignedClassId;
    const where = inAClass ? (classNameOf(s.assignedClassId) || "another class") : "";
    const row = document.createElement("label");
    row.className = "class-student-row sp-row";
    row.innerHTML = `
      <input type="checkbox" value="${sanitizeText(id)}"${checked.has(id) ? " checked" : ""}>
      <span class="sp-avatar">${sanitizeText(String(s.displayName || s.email || "S").trim().charAt(0).toUpperCase())}</span>
      <span class="sp-main"><strong>${sanitizeText(s.displayName || "Student")}</strong><small>${sanitizeText(s.email || "No email")}</small></span>
      <span class="sp-tag${where ? "" : " new"}">${where ? `In ${sanitizeText(where)}` : "No class yet"}</span>`;
    listEl.appendChild(row);
  });
}

function renderAddStudentsPicker() {
  const classId = classRefPath ? classRefPath.split("/").pop() : "";
  renderStudentPicker(addStudentsList, document.getElementById("add-students-search"), classId);
  updateAddStudentsCount();
}

function updateAddStudentsCount() {
  const boxes = [...addStudentsList.querySelectorAll("input[type=checkbox]")];
  const n = boxes.filter((b) => b.checked).length;
  confirmAddStudentsBtn.textContent = n ? `Add ${n} student${n === 1 ? "" : "s"}` : "Add students";
  const all = document.getElementById("add-students-all");
  if (all) all.checked = boxes.length > 0 && n === boxes.length;
}

async function addSelectedStudentsToCurrentClass() {
  if (!classRefPath || !userProfile?.districtId) {
    statusBanner.textContent = "Select a class first.";
    return;
  }
  const activeClassId = classRefPath.split("/").pop();
  const selectedIds = Array.from(addStudentsList.querySelectorAll("input[type=\"checkbox\"]:checked")).map((input) => input.value);
  if (!selectedIds.length) {
    statusBanner.textContent = "Select at least one student.";
    return;
  }

  await Promise.all(selectedIds.map((studentId) => assignStudentToClassroom(studentId, activeClassId)));

  addStudentsModal.classList.add("hidden");
  statusBanner.textContent = `Added ${selectedIds.length} student${selectedIds.length === 1 ? "" : "s"} to this class.`;
}

async function assignStudentToClassroom(studentId, classId) {
  const districtId = userProfile?.districtId || getAdminScopeDistrictId();
  if (!studentId || !classId || !districtId) throw new Error("Student, classroom, or district is missing.");
  const pending = pendingStudentsCache?.[studentId] || districtStudentsCache?.[studentId] || {};
  const classroom = classroomsCache?.[classId] || classroomData || {};
  await update(ref(db, `classrooms/${classId}/students/${studentId}`), {
    active: true,
    accountId: studentId,
    email: pending.email || "",
    displayName: pending.displayName || "Student",
    joinedAt: Date.now(),
    lastSeen: Date.now(),
    lockUrl: null,
    removedAt: null
  });
  await update(ref(db, `districtPending/${districtId}/${studentId}`), {
    assignedClassId: classId,
    assignedAt: Date.now(),
    assignedTeacherId: classroom.teacherId || currentUser?.uid || "",
    assignedTeacherName: classroom.teacherName || userProfile?.displayName || "",
    status: "assigned",
    updatedAt: Date.now()
  });
  // A student already in another class stays there for now; the extension
  // switches to this class whenever its teacher is live.
  const account = await get(ref(db, `studentAccounts/${studentId}`)).then((snap) => snap.val()).catch(() => null);
  const current = account?.classId || "";
  const keepCurrent = Boolean(current && current !== classId && account?.classes?.[current]);
  await update(ref(db, `studentAccounts/${studentId}`), {
    districtId,
    pendingId: studentId,
    ...(keepCurrent ? {} : {
      classId,
      classCode: classroom.classCode || null,
      classType: classroom.classType || "",
      teacherName: classroom.teacherName || ""
    }),
    studentId,
    // Students can be in several classes; the extension follows whichever
    // class has its teacher live.
    [`classes/${classId}`]: {
      className: classroom.className || classroom.classType || "Class",
      classType: classroom.classType || "",
      teacherName: classroom.teacherName || userProfile?.displayName || "",
      joinedAt: Date.now()
    },
    updatedAt: Date.now()
  });
}

/* ===================================================================
   Dashboard v2: loader, screens, students, tabs, control, blocking,
   history, toasts.
   =================================================================== */

const BLOCK_CATEGORY_META = {
  social: { label: "Social Media", icon: "social" },
  games: { label: "Games", icon: "games" },
  adult: { label: "Adult Content", icon: "adult" },
  streaming: { label: "Streaming Video", icon: "streaming" },
  shopping: { label: "Shopping", icon: "shopping" },
  chat: { label: "Chat & Messaging", icon: "envelope" },
  news: { label: "News", icon: "news" },
  sports: { label: "Sports", icon: "sports" },
  music: { label: "Music", icon: "music" },
  "ai-tools": { label: "AI Tools", icon: "robot" },
  "vpn-proxy": { label: "VPN / Proxy", icon: "vpn" },
  gambling: { label: "Gambling", icon: "gambling" }
};

function esc(value) {
  return sanitizeText(value ?? "");
}

function studentInitials(name) {
  return String(name || "Student")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("") || "S";
}

function nameHue(value) {
  let hash = 0;
  const text = String(value || "");
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) % 360;
  return hash;
}

// The class a dashboard entry belongs to, for its session.
function roomOf(classId) {
  if (classRefPath.endsWith(`/${classId}`) && classroomData) return classroomData;
  return (Array.isArray(teacherClassesCache) ? teacherClassesCache.find((r) => r.classId === classId) : null) || null;
}

// Taken out of the class's current session: their extension acts as if they weren't in class.
function isRemovedFromSession(student, classId) {
  const sessionId = roomOf(classId)?.teacherStatus?.sessionId;
  return Boolean(sessionId && student?.sessionRemoved === sessionId);
}

async function setSessionRemoved(entries, removed) {
  const list = (entries || []).filter((e) => e?.classId && e?.studentId);
  if (!list.length) return;
  const updates = {};
  for (const e of list) {
    const sessionId = roomOf(e.classId)?.teacherStatus?.sessionId;
    if (!sessionId) continue;
    updates[`classrooms/${e.classId}/students/${e.studentId}/sessionRemoved`] = removed ? sessionId : null;
  }
  if (!Object.keys(updates).length) {
    showToast("This class has no session running right now.", "warn");
    return;
  }
  await update(ref(db), updates);
  const who = list.length === 1 ? (list[0].student?.displayName || "The student") : `${list.length} students`;
  showToast(removed
    ? `${who} ${list.length === 1 ? "is" : "are"} out of this session: class rules and screen sharing are off for them until you add them back or the next session starts.`
    : `${who} ${list.length === 1 ? "is" : "are"} back in the session.`, "success");
}

function entryStatus(student, classId) {
  if (classId && isRemovedFromSession(student, classId)) return "removed";
  if (isStudentOffline(student)) return "offline";
  if (student?.lockUrl) return "locked";
  return "online";
}

function entryActiveTab(student) {
  return Array.isArray(student?.openTabs) ? student.openTabs.find((tab) => tab?.active) : null;
}

function entryTabs(student) {
  return Array.isArray(student?.openTabs) ? student.openTabs.filter(Boolean) : [];
}

/* ---------- Loading sequence ---------- */

function seedWelcomeStars() {
  if (!welcomeStars || welcomeStars.childElementCount) return;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 70; i += 1) {
    const star = document.createElement("span");
    star.style.left = `${Math.random() * 100}%`;
    star.style.top = `${Math.random() * 100}%`;
    star.style.animationDelay = `${(Math.random() * 4).toFixed(2)}s`;
    star.style.animationDuration = `${(2.5 + Math.random() * 3).toFixed(2)}s`;
    const size = Math.random() < 0.15 ? 3 : Math.random() < 0.5 ? 2 : 1;
    star.style.width = `${size}px`;
    star.style.height = `${size}px`;
    frag.appendChild(star);
  }
  welcomeStars.appendChild(frag);
}

async function runLoadingSequence() {
  const steps = Array.from(document.querySelectorAll("#welcome-steps li"));
  const subtitles = [
    "Signing you in",
    "Syncing district policies",
    "Loading your classrooms",
    "Connecting to student devices"
  ];
  const duration = 5200;
  seedWelcomeStars();
  steps.forEach((li) => li.classList.remove("active", "done"));
  welcomeOverlay.classList.remove("hidden", "leaving");

  await new Promise((resolve) => {
    const startedAt = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - t, 2.2);
      const pct = Math.round(eased * 100);
      if (welcomeProgressBar) welcomeProgressBar.style.width = `${pct}%`;
      if (welcomeProgressText) welcomeProgressText.textContent = `${pct}%`;
      const stepIndex = Math.min(steps.length - 1, Math.floor(eased * steps.length));
      steps.forEach((li, i) => {
        li.classList.toggle("done", i < stepIndex || t >= 1);
        li.classList.toggle("active", i === stepIndex && t < 1);
      });
      const label = subtitles[stepIndex] || subtitles[2];
      if (welcomeSubtitle && welcomeSubtitle.dataset.label !== label) {
        welcomeSubtitle.dataset.label = label;
        welcomeSubtitle.innerHTML = `${label}<span class="dots"><i>.</i><i>.</i><i>.</i></span>`;
      }
      if (t < 1) {
        requestAnimationFrame(tick);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });

  welcomeSubtitle.innerHTML = "You're all set";
  await delay(450);
  welcomeOverlay.classList.add("leaving");
  await delay(700);
  welcomeOverlay.classList.add("hidden");
  welcomeOverlay.classList.remove("leaving");
}

/* ---------- Toasts (mirrors the status banner) ---------- */

let lastToastText = "";
const QUIET_STATUS_MESSAGES = new Set([
  "Approved.",
  "Owner console enabled.",
  "Returned to district admin controls."
]);
let lastToastAt = 0;

// icon: a name from ab-emoji.js, shown in place of the tone mark.
function showToast(text, tone = "info", { icon = "" } = {}) {
  if (!toastStack || !text) return;
  const now = Date.now();
  if (text === lastToastText && now - lastToastAt < 4000) return;
  lastToastText = text;
  lastToastAt = now;
  const toast = document.createElement("div");
  const lower = text.toLowerCase();
  const autoTone = /error|fail|denied|cannot|can't|restriction/.test(lower)
    ? "error"
    : /blocked|locked|sent|saved|enabled|synced|unblocked|copied|added|removed/.test(lower) ? "success" : tone;
  toast.className = `toast ${autoTone}${icon ? " has-emoji" : ""}`;
  toast.textContent = text;
  if (icon) toast.insertAdjacentHTML("afterbegin", emoji(icon, { className: "toast-emoji" }));
  toastStack.appendChild(toast);
  while (toastStack.childElementCount > 4) toastStack.firstElementChild.remove();
  setTimeout(() => toast.classList.add("out"), 3600);
  setTimeout(() => toast.remove(), 4100);
}

new MutationObserver(() => {
  const text = statusBanner.textContent.trim();
  if (text && !QUIET_STATUS_MESSAGES.has(text)) showToast(text);
}).observe(statusBanner, { childList: true, characterData: true, subtree: true });

/* ---------- Topbar clock ---------- */

function updateTopbarClock() {
  if (!topbarClock) return;
  topbarClock.textContent = new Date().toLocaleString([], {
    weekday: "short", hour: "numeric", minute: "2-digit"
  });
}
updateTopbarClock();
setInterval(updateTopbarClock, 15000);

/* ---------- Prompt modal ---------- */

function askText({ title, help = "", placeholder = "", okLabel = "Send", initial = "" }) {
  return new Promise((resolve) => {
    promptModalTitle.textContent = title;
    promptModalHelp.textContent = help;
    promptModalInput.placeholder = placeholder;
    promptModalInput.value = initial;
    promptModalOk.textContent = okLabel;
    promptModal.classList.remove("hidden");
    setTimeout(() => promptModalInput.focus(), 30);

    const finish = (value) => {
      promptModal.classList.add("hidden");
      promptModalOk.removeEventListener("click", onOk);
      promptModalCancel.removeEventListener("click", onCancel);
      promptModalInput.removeEventListener("keydown", onKey);
      resolve(value);
    };
    const onOk = () => finish(promptModalInput.value.trim() || null);
    const onCancel = () => finish(null);
    const onKey = (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        onOk();
      }
      if (event.key === "Escape") onCancel();
    };
    promptModalOk.addEventListener("click", onOk);
    promptModalCancel.addEventListener("click", onCancel);
    promptModalInput.addEventListener("keydown", onKey);
  });
}

function normalizeOpenUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(withScheme);
    return /^https?:$/.test(parsed.protocol) ? parsed.toString() : "";
  } catch {
    return "";
  }
}

/* ---------- Commands ---------- */

const COMMAND_LABELS = {
  LOCK_URL: "Locked",
  UNLOCK_URL: "Unlocked",
  OPEN_URL: "Opened link for",
  SEND_MESSAGE: "Message sent to",
  CLOSE_ALL_TABS: "Closed all tabs for",
  REFRESH_TAB: "Refreshed tab for",
  FOCUS_TAB: "Focused tab for",
  CLOSE_TAB: "Closed tab for"
};

async function sendCommandToEntries(targetEntries, type, extra = {}) {
  const list = (targetEntries || []).filter((entry) => entry?.studentId && entry?.classId);
  if (!list.length) {
    statusBanner.textContent = "Select at least one student first.";
    return;
  }
  const payloadBase = {
    type,
    createdAt: Date.now(),
    teacherName: userProfile?.displayName || currentUser?.displayName || "Your teacher",
    ...extra
  };
  await Promise.all(list.map((entry) => push(ref(db, `classrooms/${entry.classId}/commands`), {
    ...payloadBase,
    targetStudentId: entry.studentId
  })));
  // The lock itself is set here, not by the student's extension, so a student can't clear it.
  if (type === "LOCK_URL" || type === "UNLOCK_URL") {
    await Promise.all(list.map((entry) => update(ref(db, `classrooms/${entry.classId}/students/${entry.studentId}`), {
      lockUrl: type === "LOCK_URL" ? LOCKED_SCREEN_URL : null
    }).catch(() => {})));
  }
  const who = list.length === 1 ? (list[0].student?.displayName || "student") : `${list.length} students`;
  statusBanner.textContent = `${COMMAND_LABELS[type] || "Sent command to"} ${who}`;
}

async function runInteractiveCommand(targetEntries, type) {
  if (type === "SEND_MESSAGE") {
    const message = await askText({
      title: "Send a message",
      help: targetEntries.length === 1
        ? `It pops up on ${targetEntries[0].student?.displayName || "the student"}'s screen.`
        : `It pops up on ${targetEntries.length} screens.`,
      placeholder: "Eyes up front, please!"
    });
    if (!message) return;
    await sendCommandToEntries(targetEntries, type, { message: message.slice(0, 500) });
    return;
  }
  if (type === "OPEN_URL") {
    const value = await askText({ title: "Open a website", help: "Opens in a new tab on each device.", placeholder: "https://docs.google.com/...", okLabel: "Open" });
    if (!value) return;
    const url = normalizeOpenUrl(value);
    if (!url) {
      statusBanner.textContent = "That doesn't look like a valid web address.";
      return;
    }
    await sendCommandToEntries(targetEntries, type, { url });
    return;
  }
  if (type === "CLOSE_ALL_TABS" && !window.confirm(`Close every tab for ${targetEntries.length === 1 ? (targetEntries[0].student?.displayName || "this student") : `${targetEntries.length} students`}?`)) {
    return;
  }
  await sendCommandToEntries(targetEntries, type);
}

function getFocusedEntry() {
  if (!selectedStudentContext) return null;
  return lastViewEntries.find((entry) => entry.studentId === selectedStudentContext.studentId
    && entry.classId === selectedStudentContext.classId) || null;
}

document.querySelectorAll("[data-modal-action]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const entry = getFocusedEntry();
    if (!entry) return;
    runInteractiveCommand([entry], btn.dataset.modalAction);
  });
});

quickLockAllBtn?.addEventListener("click", () => {
  const targets = lastViewEntries.filter((entry) => !isStudentOffline(entry.student));
  if (!targets.length) {
    statusBanner.textContent = "No online students to lock.";
    return;
  }
  sendCommandToEntries(targets, "LOCK_URL");
});
quickUnlockAllBtn?.addEventListener("click", () => sendCommandToEntries(lastViewEntries, "UNLOCK_URL"));
quickMessageBtn?.addEventListener("click", () => {
  const targets = lastViewEntries.filter((entry) => !isStudentOffline(entry.student));
  if (!targets.length) {
    statusBanner.textContent = "No online students to message.";
    return;
  }
  runInteractiveCommand(targets, "SEND_MESSAGE");
});

/* ---------- Screens grid ---------- */

screensFilterSeg?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-filter]");
  if (!btn) return;
  screensFilter = btn.dataset.filter;
  screensFilterSeg.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
  renderScreensGrid(lastViewEntries);
});
screensSearchInput?.addEventListener("input", () => renderScreensGrid(lastViewEntries));

function renderScreensGrid(entries) {
  const query = String(screensSearchInput?.value || "").trim().toLowerCase();
  const filtered = entries.filter((entry) => {
    const status = entryStatus(entry.student);
    if (screensFilter === "online" && status === "offline") return false;
    if (screensFilter === "offline" && status !== "offline") return false;
    if (screensFilter === "locked" && status !== "locked") return false;
    if (!query) return true;
    const active = entryActiveTab(entry.student);
    return [entry.student?.displayName, entry.student?.email, entry.student?.currentUrl, active?.title, entry.className]
      .some((v) => String(v || "").toLowerCase().includes(query));
  });

  filtered.sort((a, b) => {
    const order = { online: 0, locked: 1, offline: 2, removed: 3 };
    const diff = order[entryStatus(a.student, a.classId)] - order[entryStatus(b.student, b.classId)];
    if (diff) return diff;
    return String(a.student?.displayName || "").localeCompare(String(b.student?.displayName || ""));
  });

  renderSessionRemovedBar(entries);
  if (!entries.length || !filtered.length) {
    screenCardsByKey.clear();
    screenEntriesByKey.clear();
    const message = !entries.length ? "empty" : "nomatch";
    if (screensGrid.dataset.state !== message) {
      screensGrid.dataset.state = message;
      screensGrid.innerHTML = !entries.length
        ? `
      <div class="empty-state">
        <div class="empty-ico"><svg class="ico"><use href="#i-screens"/></svg></div>
        <h3>No students connected yet</h3>
        <p>Share your student link (top right). Students sign in with Google, then you add them to this class.</p>
      </div>`
        : '<div class="empty-state small"><p>No students match this filter.</p></div>';
    }
    return;
  }
  if (screensGrid.dataset.state !== "cards") {
    screensGrid.dataset.state = "cards";
    screensGrid.innerHTML = "";
  }

  // Cards are kept and patched in place. Rebuilding the grid on every heartbeat
  // (about once a second) made cards flicker and swallowed clicks mid-rebuild.
  const seen = new Set();
  filtered.forEach((entry, index) => {
    const key = `${entry.classId}/${entry.studentId}`;
    seen.add(key);
    screenEntriesByKey.set(key, entry);
    let card = screenCardsByKey.get(key);
    if (!card) {
      card = document.createElement("div");
      card.dataset.key = key;
      card.classList.add("enter");
      card.addEventListener("animationend", () => card.classList.remove("enter"), { once: true });
      card.innerHTML = '<div class="screen-card-head"></div><div class="screen-preview"></div><div class="screen-meta"></div>';
      screenCardsByKey.set(key, card);
    }
    patchScreenCard(card, entry);
    const current = screensGrid.children[index];
    if (current !== card) screensGrid.insertBefore(card, current || null);
  });

  for (const [key, card] of screenCardsByKey) {
    if (!seen.has(key)) {
      card.remove();
      screenCardsByKey.delete(key);
      screenEntriesByKey.delete(key);
    }
  }
}

function patchSection(el, html) {
  if (el.__html !== html) {
    el.__html = html;
    el.innerHTML = html;
  }
}

function patchScreenCard(card, entry) {
  const { student, className } = entry;
  const status = entryStatus(student, entry.classId);
  const tabs = entryTabs(student);
  const active = entryActiveTab(student);
  const name = student.displayName || "Student";
  const domain = getDomainFromUrl(active?.url || student.currentUrl || "");
  const nextClass = `screen-card is-${status}${card.classList.contains("enter") ? " enter" : ""}`;
  if (card.className !== nextClass) card.className = nextClass;

  const [head, preview, meta] = card.children;
  patchSection(head, `
        <div class="screen-card-student">
          <span class="screen-avatar" style="--hue:${nameHue(name)}">${esc(studentInitials(name))}</span>
          <div class="screen-card-student-meta">
            <strong>${esc(name)}</strong>
            <small><span class="status-dot"></span>${status === "removed" ? "Not in this session" : status === "offline" ? "Offline" : status === "locked" ? "Locked" : "Online"}</small>
          </div>
        </div>
        <div class="screen-card-quick">
          ${status === "removed"
    ? '<button class="mini-btn" data-act="session-add" title="Add back to this session"><svg class="ico"><use href="#i-user-plus"/></svg></button>'
    : `<button class="mini-btn" data-act="${status === "locked" ? "unlock" : "lock"}" title="${status === "locked" ? "Unlock" : "Lock"}"><svg class="ico"><use href="#i-${status === "locked" ? "unlock" : "lock"}"/></svg></button>
          <button class="mini-btn" data-act="message" title="Message"><svg class="ico"><use href="#i-message"/></svg></button>
          <button class="mini-btn" data-act="session-remove" title="Remove from this session"><svg class="ico"><use href="#i-user-minus"/></svg></button>`}
        </div>`);

  // A new screenshot only swaps the image source, so the frame never blanks.
  const removed = status === "removed";
  const shot = !removed && !isStudentOffline(student) && student.lastScreenshot ? student.lastScreenshot : "";
  const veil = status === "locked" ? '<div class="lock-veil"><svg class="ico"><use href="#i-lock"/></svg><span>Screen locked</span></div>' : "";
  const previewShape = shot ? `img|${veil}` : removed
    ? `<div class="screen-removed-box"><svg class="ico"><use href="#i-user-minus"/></svg><strong>Removed from this session</strong><span>Class rules and screen sharing are off for them.</span><button class="mini-btn text" data-act="session-add" type="button"><svg class="ico"><use href="#i-user-plus"/></svg>Add back</button></div>`
    : `${getScreenPreviewMarkup(student)}${veil}`;
  if (preview.__shape !== previewShape) {
    preview.__shape = previewShape;
    preview.innerHTML = shot ? `<img alt="${esc(name)}">${veil}` : previewShape;
    preview.__src = "";
  }
  if (shot && preview.__src !== shot) {
    preview.__src = shot;
    const img = preview.querySelector("img");
    if (img) img.src = shot;
  }

  patchSection(meta, `
        <div class="screen-site">
          <span class="site-badge" style="--hue:${nameHue(domain)}">${esc((domain || "?").charAt(0).toUpperCase())}</span>
          <span class="screen-site-title">${esc(active?.title || student.currentUrl || "No active tab yet")}</span>
        </div>
        <div class="screen-chip-row">
          ${student.hand?.at ? `<span class="screen-chip hand" title="${esc(student.hand.note || "Needs help")}">${emoji("hand")} Hand up</span>` : ""}
          ${recentBlocked(student) ? `<span class="screen-chip blocked" title="${esc(student.lastBlocked.reason || "")}">Tried ${esc(student.lastBlocked.domain || "a blocked site")}</span>` : ""}
          ${testLeaves(student) ? `<span class="screen-chip test" title="Tried to leave the test">Left test ×${testLeaves(student)}</span>` : ""}
          ${recentAiFlag(student) ? `<span class="screen-chip ai" title="${esc(aiFlagText(student.aiFlag.last))}">${emoji("robot")} AI alert${student.aiFlag.count > 1 ? ` ×${student.aiFlag.count}` : ""}</span>` : ""}
          <span class="screen-chip">${esc(viewingAllClassrooms ? className : (domain || "—"))}</span>
          <span class="screen-chip muted">${tabs.length} tab${tabs.length === 1 ? "" : "s"}</span>
        </div>`);
  card.classList.toggle("has-hand", Boolean(student.hand?.at));
}

screensGrid?.addEventListener("click", (event) => {
  const card = event.target.closest(".screen-card[data-key]");
  if (!card) return;
  const entry = screenEntriesByKey.get(card.dataset.key);
  if (!entry) {
    console.warn("[AntiBlocked] No student data for card", card.dataset.key);
    return;
  }
  const actBtn = event.target.closest("[data-act]");
  if (actBtn) {
    event.stopPropagation();
    const act = actBtn.dataset.act;
    if (act === "lock") sendCommandToEntries([entry], "LOCK_URL");
    if (act === "unlock") sendCommandToEntries([entry], "UNLOCK_URL");
    if (act === "message") runInteractiveCommand([entry], "SEND_MESSAGE");
    if (act === "session-remove") setSessionRemoved([entry], true).catch((error) => showToast(`Couldn't remove them: ${error.message}`, "error"));
    if (act === "session-add") setSessionRemoved([entry], false).catch((error) => showToast(`Couldn't add them back: ${error.message}`, "error"));
    return;
  }
  if (isRemovedFromSession(entry.student, entry.classId)) return;
  openScreenModal(entry.studentId, entry.classId, entry.student, viewingAllClassrooms ? entry.className : "");
});

// "2 students are out of this session · Add everyone back", above the screens.
function renderSessionRemovedBar(entries) {
  let bar = document.getElementById("session-removed-bar");
  if (!bar && screensGrid) {
    bar = document.createElement("div");
    bar.id = "session-removed-bar";
    bar.className = "session-removed-bar hidden";
    screensGrid.parentNode.insertBefore(bar, screensGrid);
    bar.addEventListener("click", (event) => {
      if (!event.target.closest("[data-act=session-add-all]")) return;
      const removed = lastViewEntries.filter((e) => isRemovedFromSession(e.student, e.classId));
      setSessionRemoved(removed, false).catch((error) => showToast(`Couldn't add them back: ${error.message}`, "error"));
    });
  }
  if (!bar) return;
  const removed = entries.filter((e) => isRemovedFromSession(e.student, e.classId));
  bar.classList.toggle("hidden", !removed.length);
  const html = removed.length
    ? `<svg class="ico"><use href="#i-user-minus"/></svg><span><strong>${removed.length === 1 ? `${esc(removed[0].student?.displayName || "1 student")} is` : `${removed.length} students are`} out of this session.</strong> They're back on their own when the next session starts.</span><button class="btn sm" type="button" data-act="session-add-all"><svg class="ico"><use href="#i-user-plus"/></svg>Add ${removed.length === 1 ? "them" : "everyone"} back</button>`
    : "";
  if (bar.__html !== html) { bar.__html = html; bar.innerHTML = html; }
}

function renderSessionStats(entries, settings = {}) {
  const online = entries.filter((e) => !isStudentOffline(e.student)).length;
  const locked = entries.filter((e) => entryStatus(e.student) === "locked").length;
  const tabs = entries.reduce((sum, e) => sum + (isStudentOffline(e.student) ? 0 : entryTabs(e.student).length), 0);
  if (statOnline) statOnline.textContent = String(online);
  if (statOnlineSub) statOnlineSub.textContent = `of ${entries.length} student${entries.length === 1 ? "" : "s"}`;
  if (statTabs) statTabs.textContent = String(tabs);
  if (statLocked) statLocked.textContent = String(locked);
  let mode = "Standard";
  let modeSub = "normal blocking";
  if (viewingAllClassrooms) {
    mode = "Multi-class";
    modeSub = "viewing several classes";
  } else if (settings.eyesUp?.on) {
    mode = "Eyes Up";
    modeSub = "screens paused";
  } else if (Number(settings.focusSession?.endsAt) > Date.now()) {
    mode = "Focus";
    modeSub = `${(settings.focusSession.sites || []).length} sites · ${formatCountdown(settings.focusSession.endsAt - Date.now())} left`;
  } else if (settings.testModeEnabled) {
    mode = "Test Mode";
    modeSub = `${(settings.testModeAllowedLinks || []).length} allowed links`;
  } else if (settings.onlyAllowedSitesEnabled) {
    mode = "Allowlist";
    modeSub = `${(settings.onlyAllowedSites || []).length} sites + Google`;
  }
  if (statMode) statMode.textContent = mode;
  if (statModeSub) statModeSub.textContent = modeSub;
  if (navOnlineBadge) navOnlineBadge.textContent = entries.length ? `${online}` : "";
  if (navTabsBadge) navTabsBadge.textContent = tabs ? String(tabs) : "";
}

/* ---------- Student management ---------- */

studentsSearchInput?.addEventListener("input", () => renderStudentsTable(lastViewEntries));

function renderStudentsTable(entries) {
  const query = String(studentsSearchInput?.value || "").trim().toLowerCase();
  const filtered = entries
    .filter((entry) => !query || [entry.student?.displayName, entry.student?.email, entry.className]
      .some((v) => String(v || "").toLowerCase().includes(query)))
    .sort((a, b) => String(a.student?.displayName || "").localeCompare(String(b.student?.displayName || "")));

  studentsList.innerHTML = "";
  if (!filtered.length) {
    studentsList.innerHTML = `<div class="empty-state small"><p>${entries.length ? "No students match your search." : "No students in this class yet. Use “Add students” to enroll from your district."}</p></div>`;
    return;
  }

  filtered.forEach((entry) => {
    const { student, studentId, classId, className } = entry;
    const status = entryStatus(student, classId);
    const active = entryActiveTab(student);
    const domain = getDomainFromUrl(active?.url || student.currentUrl || "");
    const name = student.displayName || "Student";
    const row = document.createElement("div");
    row.className = "student-row students-cols";
    row.innerHTML = `
      <div class="cell-student">
        <span class="screen-avatar" style="--hue:${nameHue(name)}">${esc(studentInitials(name))}</span>
        <div>
          <strong>${esc(name)}</strong>
          <small>${esc(student.email || "No email")}${viewingAllClassrooms ? ` · ${esc(className)}` : ""}</small>
        </div>
      </div>
      <div><span class="pill ${status}"><span class="status-dot"></span>${status === "removed" ? "Not in session" : status === "offline" ? "Offline" : status === "locked" ? "Locked" : "Online"}</span></div>
      <div class="cell-site">${status === "offline" ? '<span class="muted">—</span>' : esc(domain || "—")}</div>
      <div class="cell-tabs">${status === "offline" ? "—" : entryTabs(student).length}</div>
      <div class="right row-actions">
        <button class="btn sm" data-row="view"><svg class="ico"><use href="#i-eye"/></svg>View</button>
        <button class="btn sm" data-row="${status === "locked" ? "unlock" : "lock"}"><svg class="ico"><use href="#i-${status === "locked" ? "unlock" : "lock"}"/></svg>${status === "locked" ? "Unlock" : "Lock"}</button>
        <button class="btn sm" data-row="${status === "removed" ? "session-add" : "session-remove"}" title="${status === "removed" ? "Add back to this session" : "Take out of this session only. They're back next session."}"><svg class="ico"><use href="#i-${status === "removed" ? "user-plus" : "user-minus"}"/></svg>${status === "removed" ? "Add to session" : "Out of session"}</button>
        <button class="btn sm danger" data-row="remove" title="Remove from this class"><svg class="ico"><use href="#i-trash"/></svg>Remove</button>
      </div>
    `;
    row.addEventListener("click", async (event) => {
      const btn = event.target.closest("[data-row]");
      if (!btn) return;
      event.stopPropagation();
      const act = btn.dataset.row;
      if (act === "view") openScreenModal(studentId, classId, student, viewingAllClassrooms ? className : "");
      if (act === "lock") sendCommandToEntries([entry], "LOCK_URL");
      if (act === "unlock") sendCommandToEntries([entry], "UNLOCK_URL");
      if (act === "session-remove") await setSessionRemoved([entry], true).catch((error) => showToast(`Couldn't remove them: ${error.message}`, "error"));
      if (act === "session-add") await setSessionRemoved([entry], false).catch((error) => showToast(`Couldn't add them back: ${error.message}`, "error"));
      if (act === "remove") {
        if (!window.confirm(`Remove ${name} from this class?`)) return;
        await removeStudentFromClassroom(studentId, classId);
      }
    });
    studentsList.appendChild(row);
  });
}

/* ---------- Tab management ---------- */

tabMgmtSearch?.addEventListener("input", () => renderTabManagement(lastViewEntries));

function renderTabManagement(entries) {
  if (!tabMgmtList) return;
  const query = String(tabMgmtSearch?.value || "").trim().toLowerCase();
  const onlineEntries = entries.filter((entry) => !isStudentOffline(entry.student));

  const domainCounts = new Map();
  onlineEntries.forEach((entry) => {
    entryTabs(entry.student).forEach((tab) => {
      const domain = getDomainFromUrl(tab.url || "");
      if (!domain) return;
      const current = domainCounts.get(domain) || { count: 0, classId: entry.classId };
      current.count += 1;
      domainCounts.set(domain, current);
    });
  });

  if (tabMgmtDomains) {
    tabMgmtDomains.innerHTML = "";
    const top = Array.from(domainCounts.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 16);
    if (!top.length) {
      tabMgmtDomains.innerHTML = '<span class="form-help">No open tabs right now.</span>';
    }
    top.forEach(([domain, info]) => {
      const blocked = isDomainBlockedForClass(domain, info.classId);
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `domain-chip${blocked ? " blocked" : ""}`;
      chip.innerHTML = `<span class="site-badge" style="--hue:${nameHue(domain)}">${esc(domain.charAt(0).toUpperCase())}</span>${esc(domain)}<b>${info.count}</b>`;
      chip.title = blocked ? `Unblock ${domain}` : `Block ${domain} for the class`;
      chip.addEventListener("click", async () => {
        if (!blocked && !window.confirm(`Block ${domain} for the class?`)) return;
        await toggleDomainBlock(domain, info.classId, { source: "tab-management" });
      });
      tabMgmtDomains.appendChild(chip);
    });
  }

  tabMgmtList.innerHTML = "";
  if (!onlineEntries.length) {
    tabMgmtList.innerHTML = '<div class="empty-state small"><p>No students online. Tabs show up here live once they connect.</p></div>';
    return;
  }

  let shown = 0;
  onlineEntries
    .slice()
    .sort((a, b) => String(a.student?.displayName || "").localeCompare(String(b.student?.displayName || "")))
    .forEach((entry) => {
      const name = entry.student?.displayName || "Student";
      const tabs = entryTabs(entry.student).filter((tab) => !query
        || String(tab.title || "").toLowerCase().includes(query)
        || String(tab.url || "").toLowerCase().includes(query)
        || name.toLowerCase().includes(query));
      if (!tabs.length) return;
      shown += 1;

      const group = document.createElement("div");
      group.className = "card tab-group";
      group.innerHTML = `
        <div class="tab-group-head">
          <div class="cell-student">
            <span class="screen-avatar" style="--hue:${nameHue(name)}">${esc(studentInitials(name))}</span>
            <div><strong>${esc(name)}</strong><small>${tabs.length} tab${tabs.length === 1 ? "" : "s"}${viewingAllClassrooms ? ` · ${esc(entry.className)}` : ""}</small></div>
          </div>
          <button class="btn sm danger" data-group="close-all"><svg class="ico"><use href="#i-x"/></svg>Close all</button>
        </div>
        <div class="tab-group-rows"></div>
      `;
      group.querySelector('[data-group="close-all"]').addEventListener("click", () => runInteractiveCommand([entry], "CLOSE_ALL_TABS"));
      const rows = group.querySelector(".tab-group-rows");

      tabs.forEach((tab) => {
        const domain = getDomainFromUrl(tab.url || "");
        const blocked = isDomainBlockedForClass(domain, entry.classId);
        const row = document.createElement("div");
        row.className = `mgmt-tab${tab.active ? " active" : ""}`;
        row.innerHTML = `
          <span class="site-badge" style="--hue:${nameHue(domain)}">${esc((domain || "?").charAt(0).toUpperCase())}</span>
          <div class="mgmt-tab-text">
            <strong>${esc(tab.title || "Untitled")}</strong>
            <small>${esc(tab.url || "")}</small>
          </div>
          ${tab.active ? '<span class="pill online sm">Active</span>' : ""}
          <div class="row-actions">
            <button class="btn sm" data-tab-act="focus" title="Bring to front"><svg class="ico"><use href="#i-eye"/></svg></button>
            <button class="btn sm ${blocked ? "" : "warn"}" data-tab-act="block" ${domain ? "" : "disabled"}>${blocked ? "Unblock" : "Block"}</button>
            <button class="btn sm danger" data-tab-act="close" title="Close tab"><svg class="ico"><use href="#i-x"/></svg></button>
          </div>
        `;
        row.addEventListener("click", async (event) => {
          const btn = event.target.closest("[data-tab-act]");
          if (!btn) return;
          const act = btn.dataset.tabAct;
          if (act === "focus" && typeof tab.id === "number") await sendCommandToEntries([entry], "FOCUS_TAB", { tabId: tab.id });
          if (act === "close" && typeof tab.id === "number") {
            row.classList.add("closing");
            await sendCommandToEntries([entry], "CLOSE_TAB", { tabId: tab.id });
          }
          if (act === "block" && domain) {
            await toggleDomainBlock(domain, entry.classId, { source: "tab-management" });
            if (!blocked && typeof tab.id === "number") {
              await sendCommandToEntries([entry], "CLOSE_TAB", { tabId: tab.id });
            }
          }
        });
        rows.appendChild(row);
      });

      tabMgmtList.appendChild(group);
    });

  if (!shown) {
    tabMgmtList.innerHTML = '<div class="empty-state small"><p>No tabs match your filter.</p></div>';
  }
}

/* ---------- Device control ---------- */

function updateControlSelectedCount() {
  if (controlSelectedCount) {
    controlSelectedCount.textContent = `${controlSelection.size} selected`;
  }
}

function renderControlTargets(entries) {
  if (!controlStudentList) return;
  const validIds = new Set(entries.map((e) => e.renderId));
  Array.from(controlSelection).forEach((id) => { if (!validIds.has(id)) controlSelection.delete(id); });

  controlStudentList.innerHTML = "";
  if (!entries.length) {
    controlStudentList.innerHTML = '<p class="form-help">No students in this view.</p>';
    updateControlSelectedCount();
    return;
  }
  entries
    .slice()
    .sort((a, b) => String(a.student?.displayName || "").localeCompare(String(b.student?.displayName || "")))
    .forEach((entry) => {
      const name = entry.student?.displayName || "Student";
      const status = entryStatus(entry.student);
      const label = document.createElement("label");
      label.className = `control-student${controlSelection.has(entry.renderId) ? " selected" : ""}`;
      label.innerHTML = `
        <input type="checkbox" ${controlSelection.has(entry.renderId) ? "checked" : ""}>
        <span class="screen-avatar sm" style="--hue:${nameHue(name)}">${esc(studentInitials(name))}</span>
        <span class="control-student-name">${esc(name)}${viewingAllClassrooms ? `<small>${esc(entry.className)}</small>` : ""}</span>
        <span class="pill ${status} sm"><span class="status-dot"></span>${status}</span>
      `;
      label.querySelector("input").addEventListener("change", (event) => {
        if (event.target.checked) controlSelection.add(entry.renderId);
        else controlSelection.delete(entry.renderId);
        label.classList.toggle("selected", event.target.checked);
        updateControlSelectedCount();
      });
      controlStudentList.appendChild(label);
    });
  updateControlSelectedCount();
}

document.getElementById("control-select-all")?.addEventListener("click", () => {
  lastViewEntries.forEach((e) => controlSelection.add(e.renderId));
  renderControlTargets(lastViewEntries);
});
document.getElementById("control-select-online")?.addEventListener("click", () => {
  controlSelection.clear();
  lastViewEntries.filter((e) => !isStudentOffline(e.student)).forEach((e) => controlSelection.add(e.renderId));
  renderControlTargets(lastViewEntries);
});
document.getElementById("control-select-none")?.addEventListener("click", () => {
  controlSelection.clear();
  renderControlTargets(lastViewEntries);
});

document.querySelectorAll("[data-control-action]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const type = btn.dataset.controlAction;
    const targets = lastViewEntries.filter((e) => controlSelection.has(e.renderId));
    if (!targets.length) {
      statusBanner.textContent = "Select at least one student first.";
      return;
    }
    if (type === "OPEN_URL") {
      const url = normalizeOpenUrl(controlOpenUrlInput.value);
      if (!url) {
        statusBanner.textContent = "Enter a valid web address to open.";
        controlOpenUrlInput.focus();
        return;
      }
      await sendCommandToEntries(targets, type, { url });
      return;
    }
    if (type === "SEND_MESSAGE") {
      const message = controlMessageInput.value.trim();
      if (!message) {
        statusBanner.textContent = "Type a message first.";
        controlMessageInput.focus();
        return;
      }
      await sendCommandToEntries(targets, type, { message: message.slice(0, 500) });
      controlMessageInput.value = "";
      return;
    }
    await runInteractiveCommand(targets, type);
  });
});

/* ---------- Advanced blocking ---------- */

function syncCategoryChips() {
  if (!categoryChips) return;
  const disabled = blockedCategoriesSelect.disabled;
  categoryChips.innerHTML = "";
  Array.from(blockedCategoriesSelect.options).forEach((option) => {
    const meta = BLOCK_CATEGORY_META[option.value] || { label: option.textContent, icon: "" };
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `category-chip${option.selected ? " on" : ""}`;
    chip.disabled = disabled;
    chip.innerHTML = `<span class="cat-check" aria-hidden="true"></span>${emoji(meta.icon, { className: "cat-emoji" })}<span>${esc(meta.label)}</span><span class="cat-state">${option.selected ? "Blocked" : "Allowed"}</span>`;
    chip.addEventListener("click", () => {
      option.selected = !option.selected;
      settingsFormDirty = true;
      syncCategoryChips();
    });
    categoryChips.appendChild(chip);
  });
}

[blockingTab, settingsTab].forEach((section) => {
  section?.addEventListener("input", () => { settingsFormDirty = true; });
  section?.addEventListener("change", () => { settingsFormDirty = true; });
});
onlyAllowedToggle?.addEventListener("change", () => {
  onlyAllowedCard?.classList.toggle("is-on", onlyAllowedToggle.checked);
});
saveBlockingBtn?.addEventListener("click", saveClassroomSettings);
document.querySelectorAll("[data-goto-tab]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    activateTab(link.dataset.gotoTab);
  });
});
syncCategoryChips();

/* ---------- History ---------- */

historyEventSeg?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-filter]");
  if (!btn) return;
  historyEventFilter = btn.dataset.filter;
  historyEventSeg.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
  renderHistoryView(lastViewEntries);
});
historyStudentFilter?.addEventListener("change", () => renderHistoryView(lastViewEntries));
historyGlobalSearch?.addEventListener("input", () => renderHistoryView(lastViewEntries));

function renderHistoryView(entries) {
  if (!historyList) return;

  if (historyStudentFilter) {
    const current = historyStudentFilter.value;
    const options = ['<option value="">All students</option>'].concat(
      entries
        .slice()
        .sort((a, b) => String(a.student?.displayName || "").localeCompare(String(b.student?.displayName || "")))
        .map((e) => `<option value="${esc(e.renderId)}">${esc(e.student?.displayName || "Student")}</option>`)
    ).join("");
    if (historyStudentFilter.dataset.sig !== options) {
      historyStudentFilter.innerHTML = options;
      historyStudentFilter.dataset.sig = options;
      historyStudentFilter.value = entries.some((e) => e.renderId === current) ? current : "";
    }
  }

  const studentFilter = historyStudentFilter?.value || "";
  const query = String(historyGlobalSearch?.value || "").trim().toLowerCase();
  const all = [];
  entries.forEach((entry) => {
    if (studentFilter && entry.renderId !== studentFilter) return;
    (Array.isArray(entry.student?.tabHistory) ? entry.student.tabHistory : []).forEach((item) => {
      if (item) all.push({ ...item, entry });
    });
  });

  const visits = all.filter((i) => String(i.eventType || "visited").toLowerCase() !== "deleted").length;
  const deleted = all.length - visits;
  const domains = new Set(all.map((i) => getDomainFromUrl(i.url || "")).filter(Boolean));
  if (historyStatVisits) historyStatVisits.textContent = String(visits);
  if (historyStatDeleted) historyStatDeleted.textContent = String(deleted);
  if (historyStatDomains) historyStatDomains.textContent = String(domains.size);

  const filtered = all
    .filter((item) => {
      const type = String(item.eventType || "visited").toLowerCase();
      if (historyEventFilter !== "all" && type !== historyEventFilter) return false;
      if (!query) return true;
      return String(item.url || "").toLowerCase().includes(query) || String(item.title || "").toLowerCase().includes(query);
    })
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 300);

  historyList.innerHTML = "";
  if (!filtered.length) {
    historyList.innerHTML = `<div class="empty-state small"><p>${all.length ? "Nothing matches these filters." : "No browsing history yet."}</p></div>`;
    return;
  }

  let lastDay = "";
  filtered.forEach((item) => {
    const date = item.at ? new Date(item.at) : null;
    const day = date ? date.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }) : "Earlier";
    if (day !== lastDay) {
      lastDay = day;
      const head = document.createElement("div");
      head.className = "history-day";
      head.textContent = day;
      historyList.appendChild(head);
    }
    const type = String(item.eventType || "visited").toLowerCase() === "deleted" ? "deleted" : "visited";
    const domain = getDomainFromUrl(item.url || "");
    const blocked = isDomainBlockedForClass(domain, item.entry.classId);
    const name = item.entry.student?.displayName || "Student";
    const row = document.createElement("div");
    row.className = `history-row ${type}`;
    row.innerHTML = `
      <span class="history-time">${date ? esc(date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) : ""}</span>
      <span class="history-node"></span>
      <div class="history-main">
        <div class="history-top">
          <strong>${esc(item.title || domain || "Untitled")}</strong>
          <span class="pill ${type === "deleted" ? "locked" : "muted"} sm">${type === "deleted" ? "Deleted" : "Visited"}</span>
        </div>
        <small>${esc(item.url || "")}</small>
        <span class="history-student"><span class="screen-avatar xs" style="--hue:${nameHue(name)}">${esc(studentInitials(name))}</span>${esc(name)}</span>
      </div>
      <button class="btn sm ${blocked ? "" : "warn"}" ${domain ? "" : "disabled"}>${blocked ? "Unblock" : "Block"}</button>
    `;
    row.querySelector("button").addEventListener("click", () => toggleDomainBlock(domain, item.entry.classId, { source: "history" }));
    historyList.appendChild(row);
  });
}


/* ---------- Class Pulse: Eyes Up, focus sessions, unblock approvals, live alerts ---------- */

const PULSE_BLOCKED_WINDOW_MS = 10 * 60 * 1000;
const pulseEl = document.getElementById("pulse");
const eyesUpBtn = document.getElementById("eyes-up-btn");
const eyesSub = document.getElementById("eyes-sub");
const eyesCard = document.getElementById("eyes-card");
const focusCard = document.getElementById("focus-card");
const focusTitleEl = document.getElementById("focus-title");
const focusSub = document.getElementById("focus-sub");
const focusStartBtn = document.getElementById("focus-start-btn");
const focusAddBtn = document.getElementById("focus-add-btn");
const focusEndBtn = document.getElementById("focus-end-btn");
const aiModeSeg = document.getElementById("ai-mode-seg");
const aiModeSub = document.getElementById("ai-mode-sub");
const pulseFeedList = document.getElementById("pulse-feed-list");
const pulseFeedCount = document.getElementById("pulse-feed-count");

// Screens page layout: Live alerts collapse to the newest one, and the teacher picks
// how big each student's screen is, so more students fit on the page.
const pulseFeedToggle = document.getElementById("pulse-feed-toggle");
const SCREEN_LAYOUT_KEY = "ab-screens-layout";
const screenLayout = (() => {
  try { return { size: "m", alertsOpen: false, ...JSON.parse(localStorage.getItem(SCREEN_LAYOUT_KEY) || "{}") }; }
  catch { return { size: "m", alertsOpen: false }; }
})();
function applyScreenLayout() {
  const size = ["s", "m", "l"].includes(screenLayout.size) ? screenLayout.size : "m";
  screensGrid?.classList.remove("size-s", "size-m", "size-l");
  screensGrid?.classList.add(`size-${size}`);
  document.querySelectorAll("[data-screen-size]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.screenSize === size);
    btn.setAttribute("aria-checked", String(btn.dataset.screenSize === size));
  });
  pulseEl?.querySelector(".pulse-feed")?.classList.toggle("collapsed", !screenLayout.alertsOpen);
  if (pulseFeedToggle) {
    pulseFeedToggle.textContent = screenLayout.alertsOpen ? "Show less" : "Show all";
    pulseFeedToggle.setAttribute("aria-expanded", String(screenLayout.alertsOpen));
  }
}
function saveScreenLayout(patch) {
  Object.assign(screenLayout, patch);
  try { localStorage.setItem(SCREEN_LAYOUT_KEY, JSON.stringify(screenLayout)); } catch {}
  applyScreenLayout();
}
document.getElementById("screen-size-seg")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-screen-size]");
  if (btn) saveScreenLayout({ size: btn.dataset.screenSize });
});
pulseFeedToggle?.addEventListener("click", () => {
  saveScreenLayout({ alertsOpen: !screenLayout.alertsOpen });
  renderPulseFeed();
});
applyScreenLayout();
const focusModal = document.getElementById("focus-modal");
const focusNameInput = document.getElementById("focus-name");
const focusSitesInput = document.getElementById("focus-sites");
const focusLengthSeg = document.getElementById("focus-length");
const focusError = document.getElementById("focus-error");

let pulseClassId = "";
let pulseRequests = {};
let pulseUnblocks = {};
let stopPulseRequestsWatcher = null;
let stopPulseUnblocksWatcher = null;
let pulseSettings = {};
let pulseEntries = [];
const pulseDismissed = new Set();
const pulseSeenHands = new Set();
const pulseSeenRequests = new Set();

function formatCountdown(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}:${String(sec).padStart(2, "0")}`;
}

function agoText(at) {
  const sec = Math.max(0, Math.round((Date.now() - Number(at || 0)) / 1000));
  if (sec < 45) return "just now";
  if (sec < 3600) return `${Math.round(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h ago`;
  return `${Math.round(sec / 86400)}d ago`;
}

// AI security: the extension sets aiFlag when a student tries an AI site or pastes a big block of text.
const AI_FLAG_LABELS = { "ai-site": "Tried an AI site", "google-ai": "Tried Google AI", "ai-frame": "AI inside another page", paste: "Pasted a big block of text" };
function aiFlagText(last) {
  if (!last) return "";
  return `${AI_FLAG_LABELS[last.kind] || "AI alert"}${last.domain ? `: ${last.domain}` : ""}${last.chars ? ` (${Number(last.chars).toLocaleString()} characters)` : ""}`;
}
// Leave attempts in the test running now (testFlag is written by the student's extension).
function testLeaves(student) {
  const sessionId = classroomData?.settings?.testSession?.id;
  return sessionId && student?.testFlag?.session === sessionId ? Number(student.testFlag.leaves) || 0 : 0;
}

function recentAiFlag(student) {
  const at = Number(student?.aiFlag?.last?.at || 0);
  return Boolean(at && Date.now() - at < PULSE_BLOCKED_WINDOW_MS);
}

function recentBlocked(student) {
  const at = Number(student?.lastBlocked?.at || 0);
  return at && Date.now() - at < PULSE_BLOCKED_WINDOW_MS && !/screen locked/i.test(student.lastBlocked.reason || "");
}

function pulseDomainKey(domain) {
  return String(domain || "").replace(/[.#$[\]/]/g, ",");
}

function watchPulseData(classId) {
  if (classId === pulseClassId) return;
  pulseClassId = classId || "";
  stopPulseRequestsWatcher?.();
  stopPulseUnblocksWatcher?.();
  pulseRequests = {};
  pulseUnblocks = {};
  if (!pulseClassId) return;
  let firstRequests = true;
  stopPulseRequestsWatcher = onValue(ref(db, `unblockRequests/${pulseClassId}`), (snap) => {
    pulseRequests = snap.val() || {};
    if (firstRequests) {
      firstRequests = false;
      pulseSeenRequests.add("init");
      Object.keys(pulseRequests).forEach((id) => pulseSeenRequests.add(`request:${id}`));
    }
    renderPulseFeed();
  });
  stopPulseUnblocksWatcher = onValue(ref(db, `classUnblocks/${pulseClassId}`), (snap) => {
    pulseUnblocks = snap.val() || {};
    renderPulseFeed();
  });
}

async function updatePulseSettings(patch, message) {
  if (!pulseClassId) return;
  try {
    await update(ref(db, `classrooms/${pulseClassId}/settings`), patch);
    if (message) statusBanner.textContent = message;
  } catch (error) {
    statusBanner.textContent = `Couldn't save: ${error.message}`;
  }
}

function renderPulse(entries, settings = {}) {
  const show = Boolean(!viewingAllClassrooms && classroomData && pulseClassId);
  pulseEl?.classList.toggle("hidden", !show);
  if (!show) return;
  pulseEntries = entries;
  pulseSettings = settings || {};
  renderPulseControls();
  renderPulseFeed();
}

function renderPulseControls() {
  const eyes = pulseSettings.eyesUp?.on ? pulseSettings.eyesUp : null;
  eyesCard.classList.toggle("on", Boolean(eyes));
  eyesUpBtn.textContent = eyes ? "Release screens" : "Eyes up";
  eyesUpBtn.classList.toggle("primary", !eyes);
  eyesSub.textContent = eyes
    ? `Every screen is paused · ${formatCountdown(Date.now() - Number(eyes.startedAt || Date.now()))}`
    : "Pause every screen without closing anything";

  const focus = Number(pulseSettings.focusSession?.endsAt) > Date.now() ? pulseSettings.focusSession : null;
  focusCard.classList.toggle("on", Boolean(focus));
  focusTitleEl.textContent = focus ? focus.title || "Focus session" : "Focus session";
  focusSub.textContent = focus
    ? `${formatCountdown(focus.endsAt - Date.now())} left · ${(focus.sites || []).slice(0, 3).join(", ")}${(focus.sites || []).length > 3 ? "…" : ""}`
    : "Only your sites, for a set time";
  focusStartBtn.classList.toggle("hidden", Boolean(focus));
  focusAddBtn.classList.toggle("hidden", !focus);
  focusEndBtn.classList.toggle("hidden", !focus);

  const mode = ["auto", "teacher", "off"].includes(pulseSettings.aiUnblockMode) ? pulseSettings.aiUnblockMode : "auto";
  aiModeSeg.querySelectorAll("[data-ai-mode]").forEach((btn) => btn.classList.toggle("active", btn.dataset.aiMode === mode));
  aiModeSub.textContent = {
    auto: "The AI reviews each request and decides",
    teacher: "The AI screens requests; you approve them",
    off: "Students can't request unblocks"
  }[mode];
}

function pulseItems() {
  const items = [];
  const studentsById = new Map(pulseEntries.map((entry) => [entry.studentId, entry]));

  pulseEntries.forEach((entry) => {
    const { student, studentId } = entry;
    const name = student.displayName || "Student";
    if (student.hand?.at) {
      items.push({
        id: `hand:${studentId}:${student.hand.at}`, kind: "hand", at: student.hand.at, priority: 0,
        title: `${name} raised their hand`,
        body: student.hand.note || "",
        actions: [["message", "Reply"], ["lower", "Lower hand"]],
        entry
      });
    }
    if (recentAiFlag(student)) {
      items.push({
        id: `ai:${studentId}:${student.aiFlag.last.at}`, kind: "ai", at: student.aiFlag.last.at, priority: 2,
        title: `${name}: ${aiFlagText(student.aiFlag.last)}`,
        body: student.aiFlag.count > 1 ? `${student.aiFlag.count} AI alerts today · see AI Tools › AI security` : "See AI Tools › AI security",
        actions: [["message", "Message"], ["lock", "Lock screen"], ["dismiss", "Dismiss"]],
        entry
      });
    }
    if (recentBlocked(student)) {
      items.push({
        id: `blocked:${studentId}:${student.lastBlocked.at}`, kind: "blocked", at: student.lastBlocked.at, priority: 2,
        title: `${name} tried to open ${student.lastBlocked.domain || "a blocked site"}`,
        body: `${student.lastBlocked.reason || "Blocked"}${student.blockedToday?.count > 1 ? ` · ${student.blockedToday.count} blocked today` : ""}`,
        actions: [["message", "Message"], ["lock", "Lock screen"], ["dismiss", "Dismiss"]],
        entry
      });
    }
  });

  Object.entries(pulseRequests).forEach(([requestId, request]) => {
    if (request?.status !== "pending") return;
    items.push({
      id: `request:${requestId}`, kind: "request", at: request.createdAt, priority: 1,
      title: `${request.studentName || "A student"} wants ${request.domain}`,
      body: `AI recommends yes: ${request.aiSummary || "school reason given"}${request.studentReason ? ` · “${request.studentReason}”` : ""}${request.proofImages ? ` · ${request.proofImages} proof image${request.proofImages === 1 ? "" : "s"}` : ""}`,
      actions: [["approve", "Approve"], ["deny", "Deny"]],
      requestId, request
    });
  });

  Object.entries(pulseUnblocks).forEach(([unblockId, grant]) => {
    if (!(Number(grant?.expiresAt) > Date.now())) return;
    const entry = [...studentsById.values()].find((e) => e.student?.displayName === grant.studentName);
    items.push({
      id: `unblock:${unblockId}`, kind: "unblock", at: grant.grantedAt, priority: 3,
      title: `${grant.domain} is unblocked for ${grant.studentName || "a student"}`,
      body: `${grant.grantedBy === "teacher" ? "You approved it" : "Approved by the AI"} · until ${new Date(grant.expiresAt).toLocaleDateString([], { month: "short", day: "numeric" })}${grant.summary ? ` · ${grant.summary}` : ""}`,
      actions: [["revoke", "Revoke"]],
      unblockId, grant, entry
    });
  });

  return items
    .filter((item) => !pulseDismissed.has(item.id))
    .sort((a, b) => a.priority - b.priority || Number(b.at || 0) - Number(a.at || 0));
}

function renderPulseFeed() {
  if (!pulseFeedList || pulseEl?.classList.contains("hidden")) return;
  const items = pulseItems();
  pulseFeedList.__items = new Map(items.map((item) => [item.id, item]));

  // Ping the teacher when something new needs them.
  items.forEach((item) => {
    if (item.kind === "hand" && !pulseSeenHands.has(item.id)) {
      if (pulseSeenHands.size) showToast(item.title, "info", { icon: "hand" });
      pulseSeenHands.add(item.id);
    }
    if (item.kind === "request" && !pulseSeenRequests.has(item.id)) {
      if (pulseSeenRequests.size) showToast(`New unblock request: ${item.title}`, "info", { icon: "unlock" });
      pulseSeenRequests.add(item.id);
    }
  });
  if (!pulseSeenHands.size) pulseSeenHands.add("init");
  if (!pulseSeenRequests.size) pulseSeenRequests.add("init");

  const urgent = items.filter((item) => item.kind === "hand" || item.kind === "request").length;
  pulseFeedCount.classList.toggle("hidden", !urgent);
  pulseFeedCount.textContent = urgent ? String(urgent) : "";
  if (pulseFeedToggle) {
    pulseFeedToggle.classList.toggle("hidden", items.length < 2);
    pulseFeedToggle.textContent = screenLayout.alertsOpen ? "Show less" : `Show all ${items.length}`;
  }

  const html = items.length
    ? items.slice(0, 30).map((item) => `
      <div class="pulse-item kind-${item.kind}" data-item="${esc(item.id)}">
        <span class="pulse-item-ico">${emoji({ hand: "hand", request: "unlock", blocked: "blocked", unblock: "check", ai: "robot" }[item.kind])}</span>
        <div class="pulse-item-text">
          <strong>${esc(item.title)}</strong>
          ${item.body ? `<span>${esc(item.body)}</span>` : ""}
        </div>
        <span class="pulse-item-time">${esc(agoText(item.at))}</span>
        <div class="pulse-item-actions">
          ${item.actions.map(([act, label], i) => `<button class="btn${(act === "approve" || (item.kind === "hand" && i === 0)) ? " primary" : ""}" type="button" data-pulse-act="${act}">${esc(label)}</button>`).join("")}
        </div>
      </div>`).join("")
    : '<div class="pulse-empty">All quiet. Raised hands, unblock requests, blocked sites and AI alerts show up here the moment they happen.</div>';
  if (pulseFeedList.__html !== html) {
    pulseFeedList.__html = html;
    pulseFeedList.innerHTML = html;
  }
}

async function approveRequest(item) {
  const { request, requestId } = item;
  const now = Date.now();
  const days = Number(request.unblockDays) || 7;
  const expiresAt = now + days * 86400000;
  const key = pulseDomainKey(request.domain);
  const teacherName = userProfile?.displayName || currentUser?.displayName || "Teacher";
  await update(ref(db), {
    [`aiUnblocks/${request.districtId}/${request.studentAccountId}/${key}`]: {
      domain: request.domain, url: request.url || "", category: request.category || "", grantedAt: now, expiresAt,
      summary: request.aiSummary || "", approvedBy: teacherName
    },
    [`classUnblocks/${pulseClassId}/${request.studentAccountId}_${key}`]: {
      domain: request.domain, category: request.category || "", studentAccountId: request.studentAccountId,
      studentName: request.studentName || "Student", districtId: request.districtId, grantedAt: now, expiresAt,
      grantedBy: "teacher", summary: request.aiSummary || ""
    },
    [`unblockRequests/${pulseClassId}/${requestId}/status`]: "approved",
    [`unblockRequests/${pulseClassId}/${requestId}/decidedAt`]: now,
    [`unblockRequests/${pulseClassId}/${requestId}/decidedBy`]: teacherName
  });
  await push(ref(db, `districtLogs/${request.districtId}`), {
    action: "teacher_unblock", domain: request.domain, url: request.url || "", category: request.category || "",
    createdAt: now, expiresAt, studentAccountId: request.studentAccountId, studentName: request.studentName || "Student",
    classId: pulseClassId, districtId: request.districtId, studentReason: request.studentReason || "",
    aiSummary: request.aiSummary || "", teacherName
  }).catch(() => {});
  statusBanner.textContent = `Unblocked ${request.domain} for ${request.studentName || "the student"}`;
}

async function denyRequest(item) {
  const note = await askText({ title: `Say no to ${item.request.domain}?`, help: "Optional: tell the student why. Leave it empty to just say no.", placeholder: "Use the library database instead.", okLabel: "Deny" });
  const now = Date.now();
  const teacherName = userProfile?.displayName || currentUser?.displayName || "Teacher";
  await update(ref(db, `unblockRequests/${pulseClassId}/${item.requestId}`), { status: "denied", teacherNote: note || "", decidedAt: now, decidedBy: teacherName });
  await push(ref(db, `districtLogs/${item.request.districtId}`), {
    action: "teacher_unblock_denied", domain: item.request.domain, createdAt: now, studentAccountId: item.request.studentAccountId,
    studentName: item.request.studentName || "Student", classId: pulseClassId, districtId: item.request.districtId,
    studentReason: item.request.studentReason || "", aiSummary: note || "", teacherName
  }).catch(() => {});
  statusBanner.textContent = `Denied ${item.request.domain} for ${item.request.studentName || "the student"}`;
}

async function revokeUnblock(item) {
  const { grant, unblockId } = item;
  if (!window.confirm(`Block ${grant.domain} again for ${grant.studentName || "this student"}?`)) return;
  await update(ref(db), {
    [`aiUnblocks/${grant.districtId}/${grant.studentAccountId}/${pulseDomainKey(grant.domain)}`]: null,
    [`classUnblocks/${pulseClassId}/${unblockId}`]: null
  });
  await push(ref(db, `districtLogs/${grant.districtId}`), {
    action: "teacher_unblock_revoked", domain: grant.domain, createdAt: Date.now(), studentAccountId: grant.studentAccountId,
    studentName: grant.studentName || "Student", classId: pulseClassId, districtId: grant.districtId,
    teacherName: userProfile?.displayName || currentUser?.displayName || "Teacher"
  }).catch(() => {});
  statusBanner.textContent = `Removed the unblock for ${grant.domain}`;
}

pulseFeedList?.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-pulse-act]");
  const row = event.target.closest("[data-item]");
  if (!btn || !row) return;
  const item = pulseFeedList.__items?.get(row.dataset.item);
  if (!item) return;
  const act = btn.dataset.pulseAct;
  btn.disabled = true;
  try {
    if (act === "message" && item.entry) await runInteractiveCommand([item.entry], "SEND_MESSAGE");
    if (act === "lock" && item.entry) await sendCommandToEntries([item.entry], "LOCK_URL");
    if (act === "lower" && item.entry) {
      await update(ref(db, `classrooms/${item.entry.classId}/students/${item.entry.studentId}`), { hand: null });
      statusBanner.textContent = `Lowered ${item.entry.student?.displayName || "the student"}'s hand`;
    }
    if (act === "dismiss") { pulseDismissed.add(item.id); renderPulseFeed(); }
    if (act === "approve") await approveRequest(item);
    if (act === "deny") await denyRequest(item);
    if (act === "revoke") await revokeUnblock(item);
  } catch (error) {
    statusBanner.textContent = `Couldn't do that: ${error.message}`;
  } finally {
    btn.disabled = false;
  }
});

eyesUpBtn?.addEventListener("click", () => {
  const on = Boolean(pulseSettings.eyesUp?.on);
  updatePulseSettings(
    { eyesUp: on ? null : { on: true, message: "Eyes up front, please.", startedAt: Date.now() } },
    on ? "Released every screen" : "Eyes Up: every screen is paused"
  );
});

aiModeSeg?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-ai-mode]");
  if (!btn) return;
  const labels = { auto: "AI now decides unblock requests", teacher: "You now approve every unblock request", off: "Unblock requests turned off" };
  updatePulseSettings({ aiUnblockMode: btn.dataset.aiMode }, labels[btn.dataset.aiMode]);
});

let focusMinutes = 20;
focusLengthSeg?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-min]");
  if (!btn) return;
  focusMinutes = Number(btn.dataset.min);
  focusLengthSeg.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
});

focusStartBtn?.addEventListener("click", () => {
  const last = pulseSettings.focusSession || {};
  focusNameInput.value = last.title || "";
  focusSitesInput.value = (last.sites || pulseSettings.onlyAllowedSites || []).join("\n");
  focusError.textContent = "";
  focusModal.classList.remove("hidden");
  setTimeout(() => focusNameInput.focus(), 30);
});
document.getElementById("focus-cancel")?.addEventListener("click", () => focusModal.classList.add("hidden"));
document.getElementById("focus-go")?.addEventListener("click", async () => {
  const sites = Array.from(new Set(focusSitesInput.value.split(/[\n,]+/).map((line) => {
    const raw = line.trim().toLowerCase();
    if (!raw) return "";
    try { return new URL(/^[a-z]+:\/\//.test(raw) ? raw : `https://${raw}`).hostname.replace(/^www\./, ""); } catch { return ""; }
  }).filter(Boolean)));
  if (!sites.length) {
    focusError.textContent = "Add at least one site, like newsela.com.";
    return;
  }
  const now = Date.now();
  await updatePulseSettings({
    focusSession: { title: focusNameInput.value.trim().slice(0, 80) || "Focus session", sites, startedAt: now, endsAt: now + focusMinutes * 60000 }
  }, `Focus session started for ${focusMinutes} minutes`);
  focusModal.classList.add("hidden");
});
focusAddBtn?.addEventListener("click", () => {
  const focus = pulseSettings.focusSession;
  if (!focus) return;
  updatePulseSettings({ "focusSession/endsAt": Math.max(Date.now(), Number(focus.endsAt)) + 5 * 60000 }, "Added 5 minutes to the focus session");
});
focusEndBtn?.addEventListener("click", () => updatePulseSettings({ focusSession: null }, "Focus session ended"));

// Keep countdowns and "2m ago" labels moving between database updates.
setInterval(() => {
  if (!pulseEl || pulseEl.classList.contains("hidden")) return;
  renderPulseControls();
  renderPulseFeed();
}, 1000);

// ---------- Database scoping ----------

function isSuperAdminContext() {
  return adminContext?.role === "super_admin";
}

// Everyone but the super admin reads lists filtered to their own district,
// the only way the database rules allow.
function districtScopedRef(path) {
  if (isSuperAdminContext()) return ref(db, path);
  return query(ref(db, path), orderByChild("districtId"), equalTo(adminContext?.districtId || "_none"));
}

// ---------- District sign-in address ----------

function districtInitials(name) {
  const words = String(name || "").split(/\s+/).filter((w) => w && !/^(of|the|and|for)$/i.test(w));
  return words.slice(0, 4).map((w) => w[0].toUpperCase()).join("") || "?";
}

async function loadDistrictBrand(slug) {
  const card = document.getElementById("auth-login-card");
  const box = document.getElementById("district-brand");
  const nameEl = document.getElementById("district-brand-name");
  const hostEl = document.getElementById("district-brand-host");
  const markEl = document.getElementById("district-brand-mark");
  hostEl.textContent = `${slug}.antiblocked.com`;
  let brand = null;
  try {
    const snap = await get(ref(db, `districtSlugs/${slug}`));
    if (snap.exists()) brand = { slug, ...snap.val() };
  } catch {
    // Shown as not found below.
  }
  if (!brand?.districtId) {
    box.classList.add("is-missing");
    card.classList.add("is-missing");
    markEl.textContent = "!";
    nameEl.textContent = "No district uses this address";
    setAuthMessage("");
    const help = document.createElement("p");
    help.className = "lp-district-help";
    help.innerHTML = 'Check the address with your district admin, or sign in at <a href="https://www.antiblocked.com">www.antiblocked.com</a>.';
    box.after(help);
    return null;
  }
  markEl.textContent = districtInitials(brand.name);
  markEl.classList.toggle("is-long", markEl.textContent.length > 3);
  applyDistrictBrand(card, markEl, brand);
  nameEl.textContent = brand.name || "Your district";
  document.title = `${brand.name || "District"} · Sign in · AntiBlocked`;
  const sub = card.querySelector(".lp-signin-sub");
  if (sub) sub.textContent = `Teachers and administrators at ${brand.name || "your district"}`;
  return brand;
}

// The district's own logo, color and words on its sign-in page.
function applyDistrictBrand(card, markEl, brand) {
  if (typeof brand.logo === "string" && brand.logo.startsWith("data:image/")) {
    const img = document.createElement("img");
    img.src = brand.logo;
    img.alt = "";
    markEl.replaceChildren(img);
    markEl.classList.add("has-logo");
  }
  if (/^#[0-9a-f]{6}$/i.test(brand.color || "")) {
    card.style.setProperty("--dc", brand.color);
    card.classList.add("has-color");
    if (!brand.logo) markEl.style.background = brand.color;
  }
  if (brand.message) {
    const msg = document.createElement("p");
    msg.className = "lp-district-msg";
    msg.textContent = brand.message;
    card.querySelector(".lp-signin-sub")?.after(msg);
  }
  if (brand.emailHint) document.getElementById("auth-email-input")?.setAttribute("placeholder", brand.emailHint);
  if (brand.help) {
    const help = document.createElement("p");
    help.className = "lp-signin-foot lp-district-only lp-district-helpline";
    help.innerHTML = `Need help signing in? ${helpHtml(brand.help)}`;
    card.querySelector(".lp-signin-foot.lp-district-only")?.before(help);
  }
}

// Teachers and admins can only use their own district's sign-in page.
async function allowedOnDistrictPage(user) {
  if (normalizeEmail(user.email) === normalizeEmail(SUPER_ADMIN_EMAIL)) return true;
  const brand = await districtBrandReady;
  let profile = null;
  try {
    profile = (await get(ref(db, `users/${user.uid}`))).val();
  } catch {
    profile = null;
  }
  // A brand-new account with no district yet continues, and an admin assigns it.
  if (brand && (!profile?.districtId || profile.districtId === brand.districtId)) return true;

  let elsewhere = "www.antiblocked.com";
  if (profile?.districtId) {
    try {
      const ownSlug = (await get(ref(db, `districts/${profile.districtId}/slug`))).val();
      if (ownSlug) elsewhere = `${ownSlug}.antiblocked.com`;
    } catch {
      // Fall back to the main site.
    }
  }
  await signOut(auth);
  setAuthMessage(brand
    ? `This account belongs to a different district. Sign in at ${elsewhere}.`
    : `No district uses this address. Sign in at ${elsewhere}.`);
  return false;
}

// Districts that set their address before the Sign in search existed: add
// them to the search list (and keep the name there current).
const directoryChecked = new Set();
async function listInDirectory(districtId, district) {
  const slug = district?.slug;
  if (!slug || directoryChecked.has(`${slug}:${district.name}`)) return;
  directoryChecked.add(`${slug}:${district.name}`);
  try {
    const entry = (await get(ref(db, `districtDirectory/${slug}`))).val();
    const name = district.name || "District";
    if (entry?.districtId === districtId && entry.name === name) return;
    // Name only, so a logo icon already listed stays.
    await update(ref(db), { [`districtDirectory/${slug}/districtId`]: districtId, [`districtDirectory/${slug}/name`]: name });
  } catch {
    // Not an admin of this district, or offline: nothing to do.
  }
}

// After a rename, the copies of the district's name on people and classes follow.
async function onDistrictProfileSaved({ districtId, name, renamed }) {
  if (!renamed) return;
  if (userProfile?.districtId === districtId) {
    userProfile.districtName = name;
    if (topbarRole) topbarRole.textContent = `Role: District Admin (${name})`;
  }
  const updates = {};
  Object.entries(usersCache || {}).forEach(([uid, user]) => { if (user?.districtId === districtId) updates[`users/${uid}/districtName`] = name; });
  Object.entries(classroomsCache || {}).forEach(([id, room]) => { if (room?.districtId === districtId) updates[`classrooms/${id}/districtName`] = name; });
  try { if (Object.keys(updates).length) await update(ref(db), updates); } catch (error) { console.warn("District rename copies", error); }
}

// Admins list their district's teachers so teachers can add each other as co-teachers.
let teachersListedFor = "";
function listTeachersOnce() {
  const districtId = getAdminScopeDistrictId();
  if (!districtId || teachersListedFor === districtId || !Object.keys(usersCache || {}).length) return;
  teachersListedFor = districtId;
  listDistrictTeachers(db, districtId, usersCache);
}

// The school a teacher is sorted into, by name ("" when none).
function schoolOfTeacher(uid) {
  const user = usersCache?.[uid];
  if (!user?.schoolId) return "";
  return districtsCache?.[user.districtId]?.schools?.[user.schoolId]?.name || user.schoolName || "";
}

function renderDistrictAddress() {
  const card = document.getElementById("district-address-card");
  const chip = document.getElementById("district-address-link");
  const input = document.getElementById("district-address-input");
  const districtId = getAdminScopeDistrictId();
  const district = districtId ? districtsCache[districtId] : null;
  card?.classList.toggle("hidden", !district);
  if (!district) {
    chip?.classList.add("hidden");
    return;
  }
  const slug = district.slug || "";
  listInDirectory(districtId, district);
  if (chip) {
    chip.classList.toggle("hidden", !slug);
    if (slug) {
      chip.href = districtUrl(slug);
      chip.querySelector("span").textContent = `${slug}.antiblocked.com`;
      chip.title = "Your district's sign-in page";
    }
  }
  if (input && document.activeElement !== input && input.dataset.district !== `${districtId}:${slug}`) {
    input.value = slug || suggestSlug(district.name);
    input.dataset.district = `${districtId}:${slug}`;
    setAddressStatus(slug
      ? `Teachers and admins sign in at ${slug}.antiblocked.com.`
      : "Your district doesn't have its own sign-in page yet. Pick an address and save it.");
  }
}

function setAddressStatus(text, tone = "") {
  const el = document.getElementById("district-address-status");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("is-ok", tone === "ok");
  el.classList.toggle("is-bad", tone === "bad");
}

async function saveDistrictAddress() {
  const districtId = getAdminScopeDistrictId();
  const district = districtId ? districtsCache[districtId] : null;
  const input = document.getElementById("district-address-input");
  if (!district || !input) return;
  const slug = normalizeSlug(input.value);
  input.value = slug;
  const problem = slugProblem(slug);
  if (problem) return setAddressStatus(problem, "bad");
  const old = district.slug || "";
  if (slug === old) return setAddressStatus(`${slug}.antiblocked.com is already your address.`, "ok");

  try {
    const taken = (await get(ref(db, `districtSlugs/${slug}`))).val();
    if (taken && taken.districtId !== districtId) return setAddressStatus(`${slug}.antiblocked.com is taken. Try another address.`, "bad");
    const oldIcon = old ? ((await get(ref(db, `districtDirectory/${old}/icon`)).catch(() => null))?.val() || "") : "";
    if (old && !window.confirm(`Move your sign-in page from ${old}.antiblocked.com to ${slug}.antiblocked.com? The old address stops working right away.`)) return;

    const updates = {
      // The sign-in page's logo, color and words move with the address.
      [`districtSlugs/${slug}`]: { districtId, name: district.name || "District", ownerUid: currentUser?.uid || "", createdAt: Date.now(), ...(district.brand || {}) },
      [`districtDirectory/${slug}`]: { districtId, name: district.name || "District", ...(oldIcon ? { icon: oldIcon } : {}) },
      [`districts/${districtId}/slug`]: slug
    };
    if (old) {
      updates[`districtSlugs/${old}`] = null;
      updates[`districtDirectory/${old}`] = null;
    }
    await update(ref(db), updates);
    await push(ref(db, `districtLogs/${districtId}`), {
      action: "district_address_changed",
      domain: `${slug}.antiblocked.com`,
      by: currentUser?.email || "",
      createdAt: Date.now()
    }).catch(() => {});
    setAddressStatus(`Saved. Teachers and admins now sign in at ${slug}.antiblocked.com.`, "ok");
    showToast(`Sign-in page: ${slug}.antiblocked.com`, "ok");
  } catch (error) {
    setAddressStatus(`Couldn't save the address: ${error?.message || "try again"}.`, "bad");
  }
}

async function copyDistrictAddress() {
  const districtId = getAdminScopeDistrictId();
  const slug = districtId ? districtsCache[districtId]?.slug : "";
  if (!slug) return setAddressStatus("Save an address first.", "bad");
  try {
    await navigator.clipboard.writeText(districtUrl(slug));
    setAddressStatus(`Copied ${districtUrl(slug)}`, "ok");
  } catch {
    setAddressStatus(districtUrl(slug));
  }
}
