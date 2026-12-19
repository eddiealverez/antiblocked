// Tests: the teacher sets up and runs a test, watches every student live and keeps
// a report when it ends.
//
// classrooms/{classId}/settings                 testModeEnabled, testModeAllowedLinks, testModeBlockApps (what the
//                                               extension enforces) and testSession { id, title, startedAt, endsAt, options, locked }
// classrooms/{classId}/students/{id}/testFlag   { session, count, leaves, last, finishedAt }   written by the student's extension
// classrooms/{classId}/students/{id}            testRelease (let out early), testExtraMs (extra time)   written here
// testEvents/{classId}/{testId}/{id}            { studentId, name, kind, domain, detail, chars, ms, at }   from the extension
// testSessions/{classId}/{testId}               the saved report
// testTemplates/{uid}/{id}                      saved setups
import { ref, get, set, update, remove, push, onValue, query, limitToLast, esc, agoText, avatar, downloadCsv } from "./shared.js";

export const TEST_EVENT_KINDS = {
  started: { label: "Started the test", short: "Started", tone: "info" },
  "blocked-site": { label: "Tried to open another site", short: "Other site", tone: "bad", leave: true },
  "browser-page": { label: "Tried a new tab or Chrome page", short: "New tab", tone: "bad", leave: true },
  "left-page": { label: "Left the test page", short: "Left page", tone: "bad", leave: true },
  "left-browser": { label: "Left Chrome", short: "Left Chrome", tone: "bad", leave: true },
  "other-app": { label: "Opened another app", short: "Other app", tone: "bad", leave: true },
  paste: { label: "Pasted text", short: "Paste", tone: "warn" },
  copy: { label: "Copied text", short: "Copy", tone: "warn" },
  print: { label: "Tried to print", short: "Print", tone: "warn" },
  "right-click": { label: "Right-clicked", short: "Right-click", tone: "warn" },
  finished: { label: "Handed in", short: "Handed in", tone: "ok" }
};

const TIME_LIMITS = [0, 10, 15, 20, 30, 40, 45, 50, 60, 75, 90, 120];
const LOCK_AFTER = [0, 1, 2, 3, 5, 10];
const QUICK_SITES = [
  { label: "Google Forms", value: "docs.google.com/forms" },
  { label: "Google Docs", value: "docs.google.com/document" },
  { label: "Desmos", value: "desmos.com" },
  { label: "Quizizz", value: "quizizz.com" },
  { label: "Kahoot", value: "kahoot.it" },
  { label: "Khan Academy", value: "khanacademy.org" },
  { label: "Canvas", value: "instructure.com" },
  { label: "Schoology", value: "schoology.com" }
];
const DEFAULT_OPTIONS = { blockApps: true, warnOnLeave: true, blockCopyPaste: false, allowHandIn: true, lockAfter: 0, autoEnd: false, showScreens: true };
const RECENT_MS = 25000;
// An extension that supports tests reports "started" within seconds of seeing the test.
// Online this long after the start with nothing reported means an older extension.
const NO_REPORT_MS = 45000;
const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const ICONS = {
  test: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  message: '<path d="M4 5h16v11H8l-4 4z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  play: '<path d="M7 5l12 7-12 7z"/>',
  door: '<path d="M5 21V4a1 1 0 0 1 1-1h9l4 3v15"/><path d="M3 21h18M14 12h.01"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  print: '<path d="M7 8V3h10v5M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="7"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>'
};
const icon = (name) => `<svg class="ts-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.test}</svg>`;

function clock(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function minutesText(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

function cleanLinks(text) {
  return Array.from(new Set(String(text || "").split(/[\n,]+/)
    .map((line) => line.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, ""))
    .filter((line) => /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(line))))
    .slice(0, 10);
}

// A student's line in a report: what the teacher should do about them.
function flagLabel(s) {
  if (s.level === "high") return "Review";
  if (s.level === "mid") return "Check";
  if (s.started) return "Clean";
  return s.noReport ? "No reports (old extension)" : "Didn't start";
}

function eventText(event) {
  const kind = TEST_EVENT_KINDS[event.kind] || { label: event.kind };
  const bits = [kind.label];
  if (event.domain && !["left-browser", "other-app"].includes(event.kind)) bits.push(event.domain);
  if (event.ms) bits.push(`for ${minutesText(event.ms)}`);
  if (event.chars) bits.push(`${Number(event.chars).toLocaleString()} characters`);
  return bits.join(" · ");
}

export function createTests({ db, root, toast, askText, getUid, getTeacherName, sendCommand, openScreen, navBadge }) {
  let classId = "";
  let classroom = null;
  let roster = null; // [{ id, name, online }]
  let session = null;
  let events = [];
  let eventsFor = "";
  let stopEvents = null;
  let templates = {};
  let stopTemplates = null;
  let reports = {};
  let stopReports = null;
  let visible = false;
  let filter = "all";
  let sort = "flags";
  const selected = new Set(); // students picked for a bulk action
  let view = ""; // "table" or "screens"; empty follows the test's "show screens" setting
  let kindFilter = "";
  let studentFilter = "";
  let timeline = null; // { studentId, reportId? }
  let reportView = null; // a saved report being shown
  let reportEvents = [];
  let liveSig = "";
  let ticker = 0;
  let ending = false;
  const autoLocked = new Set();
  let draft = { title: "", links: "", minutes: 0, ...DEFAULT_OPTIONS };

  root.innerHTML = `
    <div class="page-head">
      <div>
        <p class="eyebrow">Controls</p>
        <h1>Tests</h1>
      </div>
      <div class="page-head-actions" data-ts-head></div>
    </div>
    <div data-ts-body></div>
    <div class="ts-overlay hidden" data-ts-overlay></div>`;
  const head = root.querySelector("[data-ts-head]");
  const body = root.querySelector("[data-ts-body]");
  const overlay = root.querySelector("[data-ts-overlay]");

  // ---------------------------------------------------------------- data

  function watchEvents() {
    const want = classId && session?.id ? `${classId}/${session.id}` : "";
    if (want === eventsFor) return;
    stopEvents?.();
    stopEvents = null;
    events = [];
    eventsFor = want;
    if (!want) return;
    stopEvents = onValue(query(ref(db, `testEvents/${want}`), limitToLast(1500)), (snap) => {
      const value = snap.val() || {};
      events = Object.entries(value).map(([id, e]) => ({ id, ...e })).sort((a, b) => (b.at || 0) - (a.at || 0));
      autoLock();
      renderLive(true);
    }, () => {});
  }

  function watchTemplates() {
    if (stopTemplates || !getUid()) return;
    stopTemplates = onValue(ref(db, `testTemplates/${getUid()}`), (snap) => {
      templates = snap.val() || {};
      if (!session && visible) renderSetupSide();
    }, () => {});
  }

  function watchReports() {
    stopReports?.();
    stopReports = null;
    reports = {};
    if (!classId) return;
    stopReports = onValue(query(ref(db, `testSessions/${classId}`), limitToLast(40)), (snap) => {
      reports = snap.val() || {};
      if (!session && visible) renderSetupSide();
    }, () => {});
  }

  // ---------------------------------------------------------------- per student

  function students() {
    const list = roster || [];
    return list.map((s) => {
      const record = classroom?.students?.[s.id] || {};
      const flag = record.testFlag?.session === session?.id ? record.testFlag : null;
      const mine = events.filter((e) => e.studentId === s.id);
      const leaves = mine.filter((e) => TEST_EVENT_KINDS[e.kind]?.leave).length;
      const warns = mine.filter((e) => TEST_EVENT_KINDS[e.kind]?.tone === "warn").length;
      const awayMs = mine.reduce((sum, e) => sum + (TEST_EVENT_KINDS[e.kind]?.leave ? Number(e.ms) || 0 : 0), 0);
      const started = Boolean(flag) || mine.some((e) => e.kind === "started");
      const finishedAt = flag?.finishedAt || mine.find((e) => e.kind === "finished")?.at || 0;
      const last = mine.find((e) => e.kind !== "started") || null;
      const released = record.testRelease === session?.id;
      // Taken out of the class session on the Screens page: not in the test either.
      const outOfSession = Boolean(classroom?.teacherStatus?.sessionId && record.sessionRemoved === classroom.teacherStatus.sessionId);
      const locked = Boolean(record.lockUrl);
      const extraMs = Number(record.testExtraMs) || 0;
      let status = "on";
      if (outOfSession) status = "outsession";
      else if (released) status = "released";
      else if (finishedAt) status = "done";
      else if (!s.online) status = started ? "gone" : "offline";
      else if (locked) status = "locked";
      else if (!started) status = Date.now() - (session?.startedAt || 0) > NO_REPORT_MS ? "noext" : "waiting";
      else if (last && TEST_EVENT_KINDS[last.kind]?.leave && Date.now() - (last.at || 0) < RECENT_MS) status = "leaving";
      const level = leaves >= 3 ? "high" : leaves >= 1 || warns >= 3 ? "mid" : "low";
      return { ...s, record, leaves, warns, awayMs, started, finishedAt, last, released, outOfSession, locked, extraMs, status, level, count: mine.length };
    });
  }

  const STATUS = {
    on: { label: "On the test", tone: "ok" },
    leaving: { label: "Trying to leave", tone: "bad" },
    locked: { label: "Locked", tone: "bad" },
    waiting: { label: "Not started", tone: "muted" },
    noext: { label: "Needs update", tone: "warn", title: "Online, but their AntiBlocked extension is older than 1.7 and can't report test activity. Sites are still limited to the test." },
    offline: { label: "Offline", tone: "muted" },
    gone: { label: "Went offline", tone: "warn" },
    done: { label: "Handed in", tone: "info" },
    released: { label: "Removed from test", tone: "muted", title: "Out of this test: their browser works as normal for the class. Add them back anytime." },
    outsession: { label: "Not in session", tone: "muted", title: "Taken out of this class session on the Screens page, so the test doesn't apply to them." }
  };

  function studentById(id) {
    return students().find((s) => s.id === id);
  }

  // ---------------------------------------------------------------- timing

  function endsAtFor(student) {
    if (!session?.endsAt) return 0;
    return session.endsAt + (student?.extraMs || 0);
  }

  function lastEnd() {
    if (!session?.endsAt) return 0;
    const extra = Math.max(0, ...students().filter((s) => !s.finishedAt && !s.released && !s.outOfSession).map((s) => s.extraMs));
    return session.endsAt + extra;
  }

  function updateTimers() {
    if (!session) return;
    const now = Date.now();
    const timer = root.querySelector("[data-ts-timer]");
    if (timer) {
      if (session.endsAt) {
        const left = session.endsAt - now;
        timer.textContent = left > 0 ? `${clock(left)} left` : "Time's up";
        timer.classList.toggle("over", left <= 0);
        const bar = root.querySelector("[data-ts-progress]");
        if (bar) bar.style.width = `${Math.min(100, Math.max(0, ((now - session.startedAt) / Math.max(1, session.endsAt - session.startedAt)) * 100))}%`;
      } else {
        timer.textContent = `${clock(now - session.startedAt)} elapsed`;
      }
    }
    root.querySelectorAll("[data-ts-left]").forEach((el) => {
      const end = Number(el.dataset.tsLeft);
      el.textContent = end ? (end > now ? clock(end - now) : "0:00") : "—";
    });
  }

  function tick() {
    if (!session) return;
    const now = Date.now();
    updateTimers();
    // Students' "trying to leave" fades after a short while: redraw when it changes.
    renderLive();
    if (session.options?.autoEnd && session.endsAt && now > lastEnd() + 5000 && !ending) {
      endTest({ auto: true }).catch(() => {});
    }
  }

  function startTicker() {
    clearInterval(ticker);
    ticker = setInterval(() => { if (visible || session?.options?.autoEnd || session?.options?.lockAfter) tick(); }, 1000);
  }

  // ---------------------------------------------------------------- automatic actions

  async function autoLock() {
    const limit = Number(session?.options?.lockAfter) || 0;
    if (!limit || !session) return;
    for (const s of students()) {
      if (s.leaves < limit || s.locked || s.finishedAt || s.released || autoLocked.has(`${session.id}:${s.id}`)) continue;
      if (session.locked?.[s.id]) continue;
      autoLocked.add(`${session.id}:${s.id}`);
      await lockStudents([s.id]);
      toast?.(`${s.name} tried to leave ${s.leaves} times, so their screen is locked.`, "warn");
    }
  }

  // ---------------------------------------------------------------- actions

  async function lockStudents(ids) {
    if (!ids.length) return;
    await sendCommand(classId, ids, "LOCK_URL");
    const updates = {};
    ids.forEach((id) => { updates[`classrooms/${classId}/settings/testSession/locked/${id}`] = true; });
    await update(ref(db), updates).catch(() => {});
  }

  async function unlockStudents(ids) {
    if (!ids.length) return;
    await sendCommand(classId, ids, "UNLOCK_URL");
    const updates = {};
    ids.forEach((id) => { updates[`classrooms/${classId}/settings/testSession/locked/${id}`] = null; });
    await update(ref(db), updates).catch(() => {});
  }

  async function startTest() {
    if (!classId) return;
    const title = draft.title.trim() || "Test";
    const links = cleanLinks(draft.links);
    if (!links.length) {
      toast?.("Add at least one site students need for the test, like docs.google.com/forms.", "warn");
      body.querySelector("[data-ts-field='links']")?.focus();
      return;
    }
    const now = Date.now();
    const id = newId("t");
    const minutes = Number(draft.minutes) || 0;
    const updates = {
      [`classrooms/${classId}/settings/testModeEnabled`]: true,
      [`classrooms/${classId}/settings/testModeAllowedLinks`]: links,
      [`classrooms/${classId}/settings/testModeBlockApps`]: Boolean(draft.blockApps),
      [`classrooms/${classId}/settings/testSession`]: {
        id,
        title: title.slice(0, 80),
        startedAt: now,
        endsAt: minutes ? now + minutes * 60000 : 0,
        startedBy: getUid() || "",
        options: {
          warnOnLeave: Boolean(draft.warnOnLeave),
          blockCopyPaste: Boolean(draft.blockCopyPaste),
          allowHandIn: Boolean(draft.allowHandIn),
          lockAfter: Number(draft.lockAfter) || 0,
          autoEnd: Boolean(draft.autoEnd && minutes),
          showScreens: Boolean(draft.showScreens)
        }
      },
      [`classrooms/${classId}/settings/updatedAt`]: now
    };
    // Extra time and early release belong to one test: clear what the last one left.
    Object.keys(classroom?.students || {}).forEach((sid) => {
      updates[`classrooms/${classId}/students/${sid}/testExtraMs`] = null;
    });
    await update(ref(db), updates);
    toast?.(`${title} started. Only ${links.length === 1 ? links[0] : `${links.length} sites`} open for students now.`, "success");
  }

  function buildReport() {
    const list = students();
    const perStudent = {};
    list.forEach((s) => {
      const byKind = {};
      events.filter((e) => e.studentId === s.id).forEach((e) => { byKind[e.kind] = (byKind[e.kind] || 0) + 1; });
      perStudent[s.id] = {
        name: s.name,
        leaves: s.leaves,
        awayMs: s.awayMs,
        events: s.count,
        byKind,
        started: s.started,
        noReport: s.status === "noext",
        finishedAt: s.finishedAt || 0,
        extraMs: s.extraMs || 0,
        released: s.released,
        level: s.level
      };
    });
    return {
      id: session.id,
      title: session.title,
      startedAt: session.startedAt,
      endsAt: session.endsAt || 0,
      endedAt: Date.now(),
      allowed: classroom?.settings?.testModeAllowedLinks || [],
      options: session.options || {},
      endedBy: getUid() || "",
      teacherName: getTeacherName?.() || "",
      totals: {
        students: list.length,
        flagged: list.filter((s) => s.leaves > 0).length,
        leaves: list.reduce((n, s) => n + s.leaves, 0),
        handedIn: list.filter((s) => s.finishedAt).length
      },
      students: perStudent
    };
  }

  async function endTest({ auto = false } = {}) {
    if (!session || ending) return;
    if (!auto && !window.confirm(`End "${session.title}"?\n\nEvery site opens again for students, and screens the test locked are unlocked. A report is saved.`)) return;
    ending = true;
    try {
      const report = buildReport();
      const lockedIds = Object.keys(session.locked || {});
      await set(ref(db, `testSessions/${classId}/${session.id}`), report);
      const updates = {
        [`classrooms/${classId}/settings/testModeEnabled`]: false,
        [`classrooms/${classId}/settings/testSession`]: null,
        [`classrooms/${classId}/settings/updatedAt`]: Date.now()
      };
      await update(ref(db), updates);
      if (lockedIds.length) await sendCommand(classId, lockedIds, "UNLOCK_URL").catch(() => {});
      reportView = report;
      reportEvents = events.slice();
      toast?.(auto ? `Time's up: ${report.title} ended and the report is saved.` : `${report.title} ended. The report is saved under Past tests.`, "success");
      renderOverlay();
    } finally {
      ending = false;
    }
  }

  async function addTime(ids, minutes) {
    if (!session) return;
    if (!ids) {
      const endsAt = (session.endsAt || Date.now()) + minutes * 60000;
      await update(ref(db, `classrooms/${classId}/settings/testSession`), { endsAt });
      toast?.(`Added ${minutes} minutes for everyone.`, "success");
      return;
    }
    const updates = {};
    ids.forEach((id) => {
      const current = Number(classroom?.students?.[id]?.testExtraMs) || 0;
      updates[`classrooms/${classId}/students/${id}/testExtraMs`] = current + minutes * 60000;
    });
    await update(ref(db), updates);
    toast?.(`Added ${minutes} minutes for ${ids.length === 1 ? studentById(ids[0])?.name || "the student" : `${ids.length} students`}.`, "success");
  }

  // Take students out of this test (their browser works as normal for the class) or put them back.
  // A new test starts with everyone in it: this is keyed by the test's id.
  async function release(ids, undo = false) {
    const list = [].concat(ids).filter(Boolean);
    if (!list.length || !session) return;
    const updates = {};
    list.forEach((id) => { updates[`classrooms/${classId}/students/${id}/testRelease`] = undo ? null : session.id; });
    await update(ref(db), updates);
    const lockedByTest = list.filter((id) => session.locked?.[id]);
    if (!undo && lockedByTest.length) await unlockStudents(lockedByTest);
    const who = list.length === 1 ? studentById(list[0])?.name || "The student" : `${list.length} students`;
    toast?.(undo ? `${who} ${list.length === 1 ? "is" : "are"} back in the test.` : `${who} ${list.length === 1 ? "is" : "are"} out of the test: their browser works as normal. Add them back anytime.`, "success");
  }

  async function messageStudents(ids, label) {
    const text = await askText({ title: `Message ${label}`, help: "It pops up on their screen.", placeholder: "Eyes on your own test, please.", okLabel: "Send" });
    if (!text?.trim()) return;
    await sendCommand(classId, ids, "SEND_MESSAGE", { message: text.trim().slice(0, 300) });
    toast?.("Message sent.", "success");
  }

  async function saveTemplate() {
    const title = draft.title.trim();
    const links = cleanLinks(draft.links);
    if (!title || !links.length) {
      toast?.("Give the test a name and at least one site to save it.", "warn");
      return;
    }
    const existing = Object.entries(templates).find(([, t]) => t.title === title)?.[0];
    const id = existing || newId("tpl");
    await set(ref(db, `testTemplates/${getUid()}/${id}`), {
      title: title.slice(0, 80),
      links,
      minutes: Number(draft.minutes) || 0,
      options: {
        blockApps: Boolean(draft.blockApps),
        warnOnLeave: Boolean(draft.warnOnLeave),
        blockCopyPaste: Boolean(draft.blockCopyPaste),
        allowHandIn: Boolean(draft.allowHandIn),
        lockAfter: Number(draft.lockAfter) || 0,
        autoEnd: Boolean(draft.autoEnd),
        showScreens: Boolean(draft.showScreens)
      },
      updatedAt: Date.now()
    });
    toast?.(existing ? "Saved setup updated." : "Setup saved. Use it again from Saved setups.", "success");
  }

  function loadTemplate(id) {
    const t = templates[id];
    if (!t) return;
    draft = { ...draft, ...DEFAULT_OPTIONS, ...(t.options || {}), title: t.title || "", links: (t.links || []).join("\n"), minutes: Number(t.minutes) || 0 };
    render();
  }

  // ---------------------------------------------------------------- rendering: setup

  function toggleRow(key, title, help) {
    return `<label class="ts-toggle">
      <span><strong>${esc(title)}</strong><small>${esc(help)}</small></span>
      <span class="switch"><input type="checkbox" data-ts-field="${key}" ${draft[key] ? "checked" : ""}><span class="slider"></span></span>
    </label>`;
  }

  function setupHtml() {
    const timeOptions = TIME_LIMITS.map((m) => `<option value="${m}" ${Number(draft.minutes) === m ? "selected" : ""}>${m ? `${m} minutes` : "No time limit"}</option>`).join("");
    const lockOptions = LOCK_AFTER.map((n) => `<option value="${n}" ${Number(draft.lockAfter) === n ? "selected" : ""}>${n ? `After ${n} attempt${n === 1 ? "" : "s"}` : "Never"}</option>`).join("");
    const links = cleanLinks(draft.links);
    return `
      <div class="ts-setup">
        <section class="card ts-form">
          <div class="ts-card-head">
            <span class="ts-tile">${icon("test")}</span>
            <div><h3>Start a test</h3><p>Students can only open the sites you list. You'll see every time someone tries to leave.</p></div>
          </div>
          <label class="ts-label" for="ts-title">Test name</label>
          <input id="ts-title" class="ts-input" type="text" maxlength="80" placeholder="Unit 4 quiz" data-ts-field="title" value="${esc(draft.title)}">

          <label class="ts-label" for="ts-links">Sites for the test <span class="ts-faint">one per line, up to 10</span></label>
          <textarea id="ts-links" class="ts-input" rows="3" placeholder="docs.google.com/forms/d/your-form-id" data-ts-field="links">${esc(draft.links)}</textarea>
          <div class="ts-quick">
            <span class="ts-faint">Add:</span>
            ${QUICK_SITES.map((q) => `<button type="button" class="ts-chip" data-ts-act="quick" data-value="${esc(q.value)}">${esc(q.label)}</button>`).join("")}
          </div>
          <p class="ts-hint">A site (<code>desmos.com</code>) allows every page on it. A page (<code>docs.google.com/forms/d/abc</code>) allows only that page. Google and Microsoft sign-in pages always stay open.${links.length ? ` <strong>${links.length} site${links.length === 1 ? "" : "s"} allowed.</strong>` : ""}</p>

          <div class="ts-row">
            <div>
              <label class="ts-label" for="ts-minutes">Time limit</label>
              <select id="ts-minutes" class="ts-input" data-ts-field="minutes">${timeOptions}</select>
            </div>
            <div>
              <label class="ts-label" for="ts-lock" title="Works while your AntiBlocked dashboard is open, in any tab.">Lock a student's screen</label>
              <select id="ts-lock" class="ts-input" data-ts-field="lockAfter">${lockOptions}</select>
            </div>
          </div>

          <div class="ts-toggles">
            ${toggleRow("warnOnLeave", "Warn students when they leave", "A red notice tells them their teacher can see it.")}
            ${toggleRow("blockCopyPaste", "Turn off copy, paste, right-click and print", "Every attempt is still logged for you.")}
            ${toggleRow("allowHandIn", "Let students hand in", "An \"I'm finished\" button in the extension. You see who's done.")}
            ${toggleRow("blockApps", "Block other apps on Chromebooks", "Opening an app outside Chrome covers the screen.")}
            ${toggleRow("showScreens", "Show students' screens", "See every screen live on this page next to their leave attempts. Switch between screens and the table anytime.")}
            ${toggleRow("autoEnd", "End the test when time runs out", "Needs a time limit. Each student's sites open again when their time (plus any extra) is up, even if this page is closed.")}
          </div>

          <div class="ts-actions">
            <button class="btn" type="button" data-ts-act="save-template">${icon("save")}Save setup</button>
            <button class="btn primary" type="button" data-ts-act="start">${icon("play")}Start test</button>
          </div>
        </section>
        <aside class="ts-side" data-ts-side>${setupSideHtml()}</aside>
      </div>`;
  }

  function setupSideHtml() {
    const tplList = Object.entries(templates).sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
    const past = Object.values(reports).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
    return `
      <section class="card ts-panel">
        <h3>${icon("save")}Saved setups</h3>
        ${tplList.length ? `<ul class="ts-list">${tplList.map(([id, t]) => `
          <li>
            <button type="button" class="ts-list-main" data-ts-act="load-template" data-id="${esc(id)}">
              <strong>${esc(t.title)}</strong>
              <small>${esc((t.links || []).slice(0, 2).join(", "))}${(t.links || []).length > 2 ? ` +${t.links.length - 2}` : ""}${t.minutes ? ` · ${t.minutes} min` : ""}</small>
            </button>
            <button type="button" class="btn icon ghost" title="Delete setup" data-ts-act="delete-template" data-id="${esc(id)}">${icon("trash")}</button>
          </li>`).join("")}</ul>` : '<p class="ts-muted">Save a setup to reuse its sites and settings, every period.</p>'}
      </section>
      <section class="card ts-panel">
        <h3>${icon("history")}Past tests</h3>
        ${past.length ? `<ul class="ts-list">${past.map((r) => `
          <li>
            <button type="button" class="ts-list-main" data-ts-act="open-report" data-id="${esc(r.id)}">
              <strong>${esc(r.title)}</strong>
              <small>${esc(new Date(r.startedAt).toLocaleDateString([], { month: "short", day: "numeric" }))} · ${r.totals?.students || 0} students · ${r.totals?.flagged ? `<span class="ts-red">${r.totals.flagged} flagged</span>` : "nobody flagged"}</small>
            </button>
          </li>`).join("")}</ul>` : '<p class="ts-muted">Reports of the tests you run in this class show up here.</p>'}
      </section>
      <section class="card ts-panel ts-how">
        <h3>${icon("shield")}What students' devices report</h3>
        <ul>
          <li>Trying another website, a new tab or a Chrome page</li>
          <li>Leaving the test page, and for how long</li>
          <li>Leaving Chrome or opening another app</li>
          <li>Copy, paste, right-click and printing</li>
          <li>Going offline in the middle of the test</li>
          <li>Handing in</li>
        </ul>
        <p class="ts-muted">Only what happened is sent, never what students type or copy.</p>
      </section>`;
  }

  function renderSetupSide() {
    const side = body.querySelector("[data-ts-side]");
    if (side) side.innerHTML = setupSideHtml();
  }

  // ---------------------------------------------------------------- rendering: live

  function liveHtml(list) {
    const counts = (fn) => list.filter(fn).length;
    const flagged = counts((s) => s.leaves > 0);
    const visibleList = list
      .filter((s) => filter === "all"
        || (filter === "flagged" && s.leaves > 0)
        || (filter === "active" && ["on", "leaving", "locked"].includes(s.status))
        || (filter === "done" && s.status === "done")
        || (filter === "missing" && ["offline", "gone", "waiting", "noext", "outsession", "released"].includes(s.status)))
      .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : (b.leaves - a.leaves) || (b.warns - a.warns) || a.name.localeCompare(b.name));
    const links = classroom?.settings?.testModeAllowedLinks || [];
    const feed = events.filter((e) => e.kind !== "started" && (!kindFilter || e.kind === kindFilter) && (!studentFilter || e.studentId === studentFilter));
    const opts = session.options || {};
    const lockedAll = list.length && list.every((s) => s.locked);
    return `
      <section class="card ts-live-head">
        <div class="ts-live-title">
          <span class="ts-live-pill"><i></i>Live</span>
          <div>
            <h2>${esc(session.title)}</h2>
            <p>Started ${esc(new Date(session.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}${session.endsAt ? ` · ends ${esc(new Date(session.endsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}` : ""}</p>
          </div>
          <div class="ts-timer-wrap">
            <span class="ts-timer" data-ts-timer>${session.endsAt ? clock(session.endsAt - Date.now()) : clock(Date.now() - session.startedAt)}</span>
            ${session.endsAt ? '<span class="ts-progress"><i data-ts-progress></i></span>' : ""}
          </div>
        </div>
        <div class="ts-live-meta">
          <span class="ts-faint">Open for students:</span>
          ${links.map((l) => `<span class="ts-site">${esc(l)}</span>`).join("")}
          <span class="ts-dot"></span>
          ${opts.lockAfter ? `<span class="ts-tag">Locks after ${opts.lockAfter}</span>` : ""}
          ${opts.blockCopyPaste ? '<span class="ts-tag">Copy & paste off</span>' : ""}
          ${opts.warnOnLeave ? '<span class="ts-tag">Warns on leave</span>' : ""}
          ${opts.allowHandIn ? '<span class="ts-tag">Hand-in on</span>' : ""}
          ${opts.autoEnd ? '<span class="ts-tag">Ends on time</span>' : ""}
        </div>
        ${counts((s) => s.status === "noext") ? `<p class="ts-warnline">${icon("shield")}<span><strong>${counts((s) => s.status === "noext")} student${counts((s) => s.status === "noext") === 1 ? "'s" : "s'"} extension can't report this test.</strong> Their sites are still limited to the test, but leave attempts won't show up until AntiBlocked updates to 1.7 on their Chromebook (it updates on its own, or restart Chrome).</span></p>` : ""}
        <div class="ts-live-actions">
          <button class="btn" type="button" data-ts-act="add-all" data-min="5">${icon("plus")}5 min for all</button>
          <button class="btn" type="button" data-ts-act="message-all">${icon("message")}Message all</button>
          <button class="btn" type="button" data-ts-act="${lockedAll ? "unlock-all" : "lock-all"}">${icon(lockedAll ? "unlock" : "lock")}${lockedAll ? "Unlock all" : "Lock all"}</button>
          <button class="btn danger" type="button" data-ts-act="end">${icon("stop")}End test</button>
        </div>
      </section>

      <div class="ts-stats">
        <button type="button" class="card ts-stat ${filter === "active" ? "active" : ""}" data-ts-filter="active"><span>Working</span><strong>${counts((s) => ["on", "leaving", "locked"].includes(s.status))}</strong><small>of ${list.length}</small></button>
        <button type="button" class="card ts-stat bad ${filter === "flagged" ? "active" : ""}" data-ts-filter="flagged"><span>Tried to leave</span><strong>${flagged}</strong><small>${list.reduce((n, s) => n + s.leaves, 0)} attempts</small></button>
        <button type="button" class="card ts-stat ${filter === "done" ? "active" : ""}" data-ts-filter="done"><span>Handed in</span><strong>${counts((s) => s.status === "done")}</strong><small>${opts.allowHandIn ? "finished" : "hand-in off"}</small></button>
        <button type="button" class="card ts-stat warn ${filter === "missing" ? "active" : ""}" data-ts-filter="missing"><span>Not on the test</span><strong>${counts((s) => ["offline", "gone", "waiting", "noext", "outsession", "released"].includes(s.status))}</strong><small>offline, removed or not started</small></button>
      </div>

      <div class="ts-live-grid">
        <section class="card ts-roster">
          <div class="ts-roster-head">
            <div class="seg small">
              ${[["all", "All"], ["flagged", "Flagged"], ["active", "Working"], ["done", "Handed in"], ["missing", "Missing"]].map(([id, label]) => `<button type="button" class="seg-btn ${filter === id ? "active" : ""}" data-ts-filter="${id}">${label}</button>`).join("")}
            </div>
            <div class="seg small" role="group" aria-label="View">
              <button type="button" class="seg-btn ${liveView() === "table" ? "active" : ""}" data-ts-view="table">${icon("list")}Table</button>
              <button type="button" class="seg-btn ${liveView() === "screens" ? "active" : ""}" data-ts-view="screens">${icon("eye")}Screens</button>
            </div>
            <label class="ts-sort">Sort <select data-ts-sort><option value="flags" ${sort === "flags" ? "selected" : ""}>Most flags</option><option value="name" ${sort === "name" ? "selected" : ""}>Name</option></select></label>
          </div>
          ${bulkBarHtml(list)}
          ${!list.length ? '<p class="ts-muted ts-pad">No students in this class yet.</p>' : !visibleList.length ? '<p class="ts-muted ts-pad">Nobody here right now.</p>' : liveView() === "screens" ? `
          <div class="ts-screens">${visibleList.map((s) => screenCardHtml(s)).join("")}</div>` : `
          <table class="ts-table">
            <thead><tr><th class="ts-check"><input type="checkbox" data-ts-select="all" aria-label="Select everyone" ${visibleList.length && visibleList.every((s) => selected.has(s.id)) ? "checked" : ""}></th><th>Student</th><th>Status</th><th title="Tried to leave the test">Leave attempts</th><th>Other</th><th>Last thing</th>${session.endsAt ? "<th>Time left</th>" : ""}<th></th></tr></thead>
            <tbody>${visibleList.map((s) => rowHtml(s)).join("")}</tbody>
          </table>`}
        </section>

        <section class="card ts-feed">
          <div class="ts-feed-head">
            <h3>Live activity</h3>
            <select data-ts-kind>
              <option value="">Everything</option>
              ${Object.entries(TEST_EVENT_KINDS).filter(([k]) => k !== "started").map(([k, v]) => `<option value="${k}" ${kindFilter === k ? "selected" : ""}>${esc(v.short)}</option>`).join("")}
            </select>
          </div>
          ${studentFilter ? `<button type="button" class="ts-chip on" data-ts-act="clear-student">${esc(studentById(studentFilter)?.name || "Student")} ${icon("x")}</button>` : ""}
          ${feed.length ? `<ul class="ts-events">${feed.slice(0, 120).map((e) => {
            const kind = TEST_EVENT_KINDS[e.kind] || { tone: "info" };
            const name = studentById(e.studentId)?.name || e.name || "Student";
            return `<li class="ts-event ${kind.tone}">
              <button type="button" class="ts-event-who" data-ts-act="timeline" data-id="${esc(e.studentId)}">${avatar(name, e.studentId)}</button>
              <div><strong>${esc(name)}</strong><span>${esc(eventText(e))}</span></div>
              <time title="${esc(new Date(e.at).toLocaleString())}">${esc(agoText(e.at))}</time>
            </li>`;
          }).join("")}</ul>` : `<p class="ts-muted ts-pad">${events.length ? "Nothing matches." : "All quiet. When a student tries to leave the test, copies, pastes or hands in, it shows up here right away."}</p>`}
        </section>
      </div>`;
  }

  function bulkBarHtml(list) {
    [...selected].forEach((id) => { if (!list.some((s) => s.id === id)) selected.delete(id); });
    if (!selected.size) return "";
    const picked = list.filter((s) => selected.has(s.id));
    const anyIn = picked.some((s) => !s.released);
    const anyOut = picked.some((s) => s.released);
    return `<div class="ts-bulk" role="toolbar" aria-label="Selected students">
      <strong>${selected.size} selected</strong>
      ${anyIn ? `<button type="button" class="btn sm" data-ts-act="bulk-release">${icon("door")}Remove from test</button>` : ""}
      ${anyOut ? `<button type="button" class="btn sm" data-ts-act="bulk-unrelease">${icon("test")}Add back to test</button>` : ""}
      <button type="button" class="btn sm" data-ts-act="bulk-message">${icon("message")}Message</button>
      <button type="button" class="btn sm" data-ts-act="bulk-lock">${icon("lock")}Lock</button>
      <button type="button" class="btn sm" data-ts-act="bulk-unlock">${icon("unlock")}Unlock</button>
      ${session.endsAt ? `<button type="button" class="btn sm" data-ts-act="bulk-time">${icon("clock")}+5 min</button>` : ""}
      <button type="button" class="btn sm ghost" data-ts-act="bulk-clear">${icon("x")}Clear</button>
    </div>`;
  }

  function liveView() {
    if (view) return view;
    return session?.options?.showScreens ? "screens" : "table";
  }

  function shotOf(s) {
    return s.online && !s.outOfSession && typeof s.record.lastScreenshot === "string" && /^data:image\//.test(s.record.lastScreenshot) ? s.record.lastScreenshot : "";
  }

  function siteOf(s) {
    const tab = Array.isArray(s.record.openTabs) ? s.record.openTabs.find((t) => t?.active) : null;
    const url = String(tab?.url || s.record.currentUrl || "");
    let host = "";
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { host = url; }
    return { host, title: String(tab?.title || "") };
  }

  function screenCardHtml(s) {
    const status = STATUS[s.status] || STATUS.on;
    const shot = shotOf(s);
    const site = siteOf(s);
    const end = endsAtFor(s);
    const empty = s.outOfSession ? "Removed from this session" : !s.online ? "Offline" : s.record.screenshotReason || "No picture of this screen yet";
    return `<article class="ts-screen lvl-${s.level} ${s.status}${selected.has(s.id) ? " selected" : ""}">
      <label class="ts-screen-pick" title="Select ${esc(s.name)}"><input type="checkbox" data-ts-select="${esc(s.id)}" ${selected.has(s.id) ? "checked" : ""}></label>
      <button type="button" class="ts-screen-shot" data-ts-act="screen" data-id="${esc(s.id)}" title="Open ${esc(s.name)}'s screen">
        ${shot ? `<img alt="${esc(s.name)}'s screen" data-ts-shot="${esc(s.id)}" src="${shot}">` : `<span class="ts-screen-empty">${esc(empty)}</span>`}
        ${s.locked ? `<span class="ts-screen-veil">${icon("lock")}Locked</span>` : ""}
        ${s.leaves ? `<span class="ts-screen-count lvl-${s.level}" title="Leave attempts">${s.leaves}</span>` : ""}
      </button>
      <div class="ts-screen-meta">
        <button type="button" class="ts-name" data-ts-act="timeline" data-id="${esc(s.id)}">${avatar(s.name, s.id)}<span>${esc(s.name)}</span></button>
        <span class="ts-status ${status.tone}"${status.title ? ` title="${esc(status.title)}"` : ""}>${esc(status.label)}</span>
      </div>
      <div class="ts-screen-site" title="${esc(site.title || site.host)}">${site.host ? esc(site.host) : '<span class="ts-faint">No tab</span>'}${s.last ? ` <span class="ts-faint">· ${esc(TEST_EVENT_KINDS[s.last.kind]?.short || s.last.kind)} ${esc(agoText(s.last.at))}</span>` : ""}</div>
      <div class="ts-screen-actions">
        ${session.endsAt ? `<span class="ts-left"><span data-ts-left="${(s.finishedAt || s.released) ? 0 : end}">${(s.finishedAt || s.released) ? "—" : clock(end - Date.now())}</span></span>` : "<span></span>"}
        <span>
          <button type="button" class="btn icon ghost" title="Message" data-ts-act="message" data-id="${esc(s.id)}">${icon("message")}</button>
          <button type="button" class="btn icon ghost" title="${s.locked ? "Unlock screen" : "Lock screen"}" data-ts-act="${s.locked ? "unlock" : "lock"}" data-id="${esc(s.id)}">${icon(s.locked ? "unlock" : "lock")}</button>
          <button type="button" class="btn icon ghost" title="5 more minutes for ${esc(s.name)}" data-ts-act="add-one" data-id="${esc(s.id)}">${icon("clock")}</button>
          <button type="button" class="btn icon ghost" title="${s.released ? "Add back to the test" : "Remove from the test (their browser works as normal)"}" data-ts-act="${s.released ? "unrelease" : "release"}" data-id="${esc(s.id)}">${icon(s.released ? "test" : "door")}</button>
        </span>
      </div>
    </article>`;
  }

  // New screenshots arrive every few seconds: swap the pictures without redrawing the page.
  function patchScreens() {
    if (!session || !visible || liveView() !== "screens") return;
    const list = students();
    let missing = false;
    list.forEach((s) => {
      const shot = shotOf(s);
      const img = body.querySelector(`img[data-ts-shot="${CSS.escape(s.id)}"]`);
      if (img) { if (shot && img.getAttribute("src") !== shot) img.src = shot; else if (!shot) missing = true; }
      else if (shot && body.querySelector(`.ts-screen-shot[data-id="${CSS.escape(s.id)}"]`)) missing = true;
    });
    if (missing) renderLive(true);
  }

  function rowHtml(s) {
    const status = STATUS[s.status] || STATUS.on;
    const end = endsAtFor(s);
    const other = [s.warns ? `${s.warns} copy/paste` : "", s.awayMs ? `${minutesText(s.awayMs)} away` : ""].filter(Boolean).join(" · ");
    return `<tr class="lvl-${s.level}${selected.has(s.id) ? " selected" : ""}">
      <td class="ts-check"><input type="checkbox" data-ts-select="${esc(s.id)}" aria-label="Select ${esc(s.name)}" ${selected.has(s.id) ? "checked" : ""}></td>
      <td><button type="button" class="ts-name" data-ts-act="timeline" data-id="${esc(s.id)}">${avatar(s.name, s.id)}<span>${esc(s.name)}</span></button></td>
      <td><span class="ts-status ${status.tone}"${status.title ? ` title="${esc(status.title)}"` : ""}>${esc(status.label)}</span></td>
      <td><span class="ts-count lvl-${s.level}">${s.leaves}</span></td>
      <td class="ts-faint">${esc(other || "—")}</td>
      <td class="ts-last">${s.last ? `${esc(TEST_EVENT_KINDS[s.last.kind]?.short || s.last.kind)}${s.last.domain && s.last.kind === "blocked-site" ? ` · ${esc(s.last.domain)}` : ""} <span class="ts-faint">${esc(agoText(s.last.at))}</span>` : '<span class="ts-faint">—</span>'}</td>
      ${session.endsAt ? `<td class="ts-left"><span data-ts-left="${(s.finishedAt || s.released) ? 0 : end}">${(s.finishedAt || s.released) ? "—" : clock(end - Date.now())}</span>${s.extraMs ? `<small>+${Math.round(s.extraMs / 60000)} min</small>` : ""}</td>` : ""}
      <td class="ts-row-actions">
        <button type="button" class="btn icon ghost" title="Message" data-ts-act="message" data-id="${esc(s.id)}">${icon("message")}</button>
        <button type="button" class="btn icon ghost" title="${s.locked ? "Unlock screen" : "Lock screen"}" data-ts-act="${s.locked ? "unlock" : "lock"}" data-id="${esc(s.id)}">${icon(s.locked ? "unlock" : "lock")}</button>
        <button type="button" class="btn icon ghost" title="5 more minutes for ${esc(s.name)}" data-ts-act="add-one" data-id="${esc(s.id)}">${icon("clock")}</button>
        <button type="button" class="btn icon ghost" title="${s.released ? "Add back to the test" : "Remove from the test (their browser works as normal)"}" data-ts-act="${s.released ? "unrelease" : "release"}" data-id="${esc(s.id)}">${icon(s.released ? "test" : "door")}</button>
      </td>
    </tr>`;
  }

  // ---------------------------------------------------------------- overlays: timeline and report

  function timelineHtml(studentId, list, title, subtitle) {
    const mine = list.filter((e) => e.studentId === studentId).sort((a, b) => (a.at || 0) - (b.at || 0));
    return `
      <div class="ts-sheet card" role="dialog" aria-label="${esc(title)}">
        <div class="ts-sheet-head">
          <div>${avatar(title, studentId)}<div><h3>${esc(title)}</h3><p>${esc(subtitle)}</p></div></div>
          <button type="button" class="btn icon" data-ts-act="close-overlay" title="Close">${icon("x")}</button>
        </div>
        ${mine.length ? `<ol class="ts-timeline">${mine.map((e) => {
          const kind = TEST_EVENT_KINDS[e.kind] || { tone: "info" };
          return `<li class="${kind.tone}"><time>${esc(new Date(e.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" }))}</time><div><strong>${esc(eventText(e))}</strong>${e.detail ? `<small>${esc(e.detail)}</small>` : ""}</div></li>`;
        }).join("")}</ol>` : '<p class="ts-muted ts-pad">Nothing recorded for this student.</p>'}
      </div>`;
  }

  function reportHtml(r) {
    const list = Object.entries(r.students || {}).map(([id, s]) => ({ id, ...s })).sort((a, b) => (b.leaves - a.leaves) || a.name.localeCompare(b.name));
    const duration = (r.endedAt || Date.now()) - r.startedAt;
    const kindCell = (s, kinds) => kinds.reduce((n, k) => n + (s.byKind?.[k] || 0), 0);
    return `
      <div class="ts-sheet wide card" role="dialog" aria-label="Test report">
        <div class="ts-sheet-head">
          <div><span class="ts-tile">${icon("test")}</span><div><h3>${esc(r.title)}</h3><p>${esc(new Date(r.startedAt).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))} · ${esc(minutesText(duration))}${r.teacherName ? ` · ${esc(r.teacherName)}` : ""}</p></div></div>
          <div class="ts-sheet-actions">
            <button type="button" class="btn" data-ts-act="report-csv">${icon("download")}CSV</button>
            <button type="button" class="btn" data-ts-act="report-print">${icon("print")}Print</button>
            <button type="button" class="btn ghost" data-ts-act="report-delete" title="Delete report">${icon("trash")}</button>
            <button type="button" class="btn icon" data-ts-act="close-overlay" title="Close">${icon("x")}</button>
          </div>
        </div>
        <div class="ts-report-stats">
          <div><span>Students</span><strong>${r.totals?.students || 0}</strong></div>
          <div class="bad"><span>Tried to leave</span><strong>${r.totals?.flagged || 0}</strong></div>
          <div><span>Leave attempts</span><strong>${r.totals?.leaves || 0}</strong></div>
          <div><span>Handed in</span><strong>${r.totals?.handedIn || 0}</strong></div>
        </div>
        <p class="ts-muted">Sites: ${esc((r.allowed || []).join(", ") || "—")}</p>
        <div class="ts-report-scroll">
          <table class="ts-table">
            <thead><tr><th>Student</th><th>Flag</th><th>Leave attempts</th><th>Other sites / tabs</th><th>Left page / Chrome / apps</th><th>Time away</th><th>Copy / paste / print</th><th>Handed in</th><th></th></tr></thead>
            <tbody>${list.map((s) => `<tr class="lvl-${s.level}">
              <td>${avatar(s.name, s.id)} ${esc(s.name)}</td>
              <td><span class="ts-status ${s.level === "high" ? "bad" : s.level === "mid" ? "warn" : s.started ? "ok" : "muted"}"${s.noReport ? ' title="Their extension was too old to report this test."' : ""}>${flagLabel(s)}</span></td>
              <td><span class="ts-count lvl-${s.level}">${s.leaves || 0}</span></td>
              <td>${kindCell(s, ["blocked-site", "browser-page"])}</td>
              <td>${kindCell(s, ["left-page", "left-browser", "other-app"])}</td>
              <td>${s.awayMs ? esc(minutesText(s.awayMs)) : "—"}</td>
              <td>${kindCell(s, ["copy", "paste", "print", "right-click"])}</td>
              <td>${s.finishedAt ? esc(new Date(s.finishedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) : s.released ? "Removed" : "—"}</td>
              <td><button type="button" class="btn icon ghost" title="Timeline" data-ts-act="report-timeline" data-id="${esc(s.id)}">${icon("list")}</button></td>
            </tr>`).join("")}</tbody>
          </table>
        </div>
      </div>`;
  }

  function renderOverlay() {
    if (!timeline && !reportView) {
      overlay.classList.add("hidden");
      overlay.innerHTML = "";
      return;
    }
    overlay.classList.remove("hidden");
    if (timeline) {
      const source = timeline.report ? reportEvents : events;
      const name = timeline.report ? (reportView?.students?.[timeline.studentId]?.name || "Student") : (studentById(timeline.studentId)?.name || "Student");
      const s = timeline.report ? reportView?.students?.[timeline.studentId] : studentById(timeline.studentId);
      overlay.innerHTML = timelineHtml(timeline.studentId, source, name, `${s?.leaves || 0} leave attempts${s?.awayMs ? ` · ${minutesText(s.awayMs)} away` : ""}`);
    } else {
      overlay.innerHTML = reportHtml(reportView);
    }
  }

  async function openReport(id) {
    const r = reports[id];
    if (!r) return;
    reportView = r;
    reportEvents = [];
    renderOverlay();
    const snap = await get(ref(db, `testEvents/${classId}/${id}`)).catch(() => null);
    reportEvents = Object.values(snap?.val() || {});
  }

  function reportCsv(r) {
    const rows = [["Student", "Flag", "Leave attempts", "Other sites", "New tabs / Chrome pages", "Left page", "Left Chrome", "Other apps", "Time away (min)", "Copy", "Paste", "Print", "Right-click", "Handed in", "Extra time (min)"]];
    Object.values(r.students || {}).sort((a, b) => a.name.localeCompare(b.name)).forEach((s) => {
      const k = (kind) => s.byKind?.[kind] || 0;
      rows.push([s.name, flagLabel(s), s.leaves || 0, k("blocked-site"), k("browser-page"), k("left-page"), k("left-browser"), k("other-app"),
        Math.round((s.awayMs || 0) / 6000) / 10, k("copy"), k("paste"), k("print"), k("right-click"),
        s.finishedAt ? new Date(s.finishedAt).toLocaleTimeString() : s.released ? "Removed from test" : "", Math.round((s.extraMs || 0) / 60000)]);
    });
    downloadCsv(`${r.title.replace(/[^\w-]+/g, "-")}-${new Date(r.startedAt).toISOString().slice(0, 10)}.csv`, rows);
  }

  function printReport(r) {
    const win = window.open("", "_blank", "width=900,height=700");
    if (!win) { toast?.("Allow pop-ups to print the report.", "warn"); return; }
    const list = Object.values(r.students || {}).sort((a, b) => (b.leaves - a.leaves) || a.name.localeCompare(b.name));
    win.document.write(`<!doctype html><title>${esc(r.title)}</title><style>body{font:14px system-ui,sans-serif;margin:32px;color:#111}h1{margin:0 0 4px}p{color:#555;margin:0 0 18px}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:7px 8px;text-align:left}th{font-size:12px;text-transform:uppercase;color:#666}.r{color:#b42318;font-weight:700}</style>
      <h1>${esc(r.title)}</h1><p>${esc(new Date(r.startedAt).toLocaleString())} · ${esc(minutesText((r.endedAt || Date.now()) - r.startedAt))} · ${r.totals?.students || 0} students · ${r.totals?.flagged || 0} tried to leave</p>
      <table><thead><tr><th>Student</th><th>Leave attempts</th><th>Time away</th><th>Copy/paste/print</th><th>Handed in</th></tr></thead><tbody>
      ${list.map((s) => `<tr><td>${esc(s.name)}</td><td class="${s.leaves >= 3 ? "r" : ""}">${s.leaves || 0}</td><td>${s.awayMs ? esc(minutesText(s.awayMs)) : "—"}</td><td>${["copy", "paste", "print", "right-click"].reduce((n, k) => n + (s.byKind?.[k] || 0), 0)}</td><td>${s.finishedAt ? esc(new Date(s.finishedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) : "—"}</td></tr>`).join("")}
      </tbody></table><script>window.onload=()=>window.print()<\/script>`);
    win.document.close();
  }

  // ---------------------------------------------------------------- render

  function renderHead() {
    head.innerHTML = session
      ? '<span class="ts-head-note">A test is running in this class.</span>'
      : "";
  }

  function renderBadge() {
    if (!navBadge) return;
    if (!session) { navBadge.classList.add("hidden"); navBadge.textContent = ""; return; }
    const flagged = students().filter((s) => s.leaves > 0).length;
    navBadge.textContent = flagged ? String(flagged) : "Live";
    navBadge.classList.toggle("accent", !flagged);
    navBadge.classList.remove("hidden");
  }

  function render() {
    renderBadge();
    renderHead();
    if (!classId) {
      body.innerHTML = '<div class="card ts-empty"><span class="ts-tile">' + icon("test") + '</span><h3>Open one class</h3><p class="ts-muted">Tests run in one class at a time. Pick a class to set one up.</p></div>';
      return;
    }
    if (session) {
      liveSig = "";
      renderLive(true);
      return;
    }
    body.innerHTML = setupHtml();
  }

  // Redraws only when something it shows changed, so clicks aren't lost to heartbeats.
  function renderLive(force = false) {
    renderBadge();
    if (!session || !visible) return;
    const list = students();
    const sig = JSON.stringify([filter, sort, view, kindFilter, studentFilter, events.length, events[0]?.id, classroom?.settings?.testModeAllowedLinks, session,
      list.map((s) => [s.id, s.name, s.status, s.leaves, s.warns, s.extraMs, s.locked, s.released, s.finishedAt, s.last?.at, liveView() === "screens" ? [siteOf(s).host, Boolean(shotOf(s)), s.record.screenshotReason || ""] : 0])]);
    if (!force && sig === liveSig && body.querySelector(".ts-live-head")) return;
    liveSig = sig;
    const feed = body.querySelector(".ts-events");
    const scroll = feed?.scrollTop || 0;
    body.innerHTML = liveHtml(list);
    const newFeed = body.querySelector(".ts-events");
    if (newFeed) newFeed.scrollTop = scroll;
    updateTimers();
    if (timeline && !timeline.report) renderOverlay();
  }

  // ---------------------------------------------------------------- events

  body.addEventListener("input", (event) => {
    const field = event.target.dataset?.tsField;
    if (!field) return;
    draft[field] = event.target.type === "checkbox" ? event.target.checked : event.target.value;
    if (field === "links") {
      const hint = body.querySelector(".ts-hint strong");
      const n = cleanLinks(draft.links).length;
      if (hint) hint.textContent = n ? `${n} site${n === 1 ? "" : "s"} allowed.` : "";
    }
  });
  body.addEventListener("change", (event) => {
    const field = event.target.dataset?.tsField;
    if (field) draft[field] = event.target.type === "checkbox" ? event.target.checked : event.target.value;
    if (event.target.matches("[data-ts-sort]")) { sort = event.target.value; renderLive(true); }
    if (event.target.matches("[data-ts-select]")) {
      const pick = event.target.dataset.tsSelect;
      if (pick === "all") {
        const ids = [...body.querySelectorAll("[data-ts-select]:not([data-ts-select='all'])")].map((el) => el.dataset.tsSelect);
        if (event.target.checked) ids.forEach((id) => selected.add(id)); else ids.forEach((id) => selected.delete(id));
      } else if (event.target.checked) selected.add(pick);
      else selected.delete(pick);
      renderLive(true);
    }
    if (event.target.matches("[data-ts-kind]")) { kindFilter = event.target.value; renderLive(true); }
  });

  root.addEventListener("click", async (event) => {
    const filterBtn = event.target.closest("[data-ts-filter]");
    if (filterBtn) {
      filter = filter === filterBtn.dataset.tsFilter && filterBtn.classList.contains("ts-stat") ? "all" : filterBtn.dataset.tsFilter;
      renderLive(true);
      return;
    }
    const viewBtn = event.target.closest("[data-ts-view]");
    if (viewBtn) {
      view = viewBtn.dataset.tsView;
      renderLive(true);
      return;
    }
    const btn = event.target.closest("[data-ts-act]");
    if (!btn) {
      if (event.target === overlay) { timeline = null; reportView = null; renderOverlay(); }
      return;
    }
    const act = btn.dataset.tsAct;
    const id = btn.dataset.id;
    const name = id ? studentById(id)?.name || "student" : "";
    try {
      switch (act) {
        case "quick": {
          const lines = cleanLinks(draft.links);
          if (!lines.includes(btn.dataset.value)) lines.push(btn.dataset.value);
          draft.links = lines.join("\n");
          const area = body.querySelector("[data-ts-field='links']");
          if (area) { area.value = draft.links; area.dispatchEvent(new Event("input", { bubbles: true })); }
          break;
        }
        case "start": btn.disabled = true; await startTest(); break;
        case "save-template": await saveTemplate(); break;
        case "load-template": loadTemplate(id); break;
        case "delete-template":
          if (window.confirm(`Delete the saved setup "${templates[id]?.title || ""}"?`)) await remove(ref(db, `testTemplates/${getUid()}/${id}`));
          break;
        case "open-report": await openReport(id); break;
        case "end": await endTest(); break;
        case "add-all": await addTime(null, Number(btn.dataset.min) || 5); break;
        case "add-one": await addTime([id], 5); break;
        case "message-all": await messageStudents((roster || []).map((s) => s.id), "everyone"); break;
        case "message": await messageStudents([id], name); break;
        case "lock": await lockStudents([id]); toast?.(`${name}'s screen is locked.`, "success"); break;
        case "unlock": await unlockStudents([id]); toast?.(`${name}'s screen is unlocked.`, "success"); break;
        case "lock-all": await lockStudents((roster || []).map((s) => s.id)); toast?.("Every screen is locked.", "success"); break;
        case "unlock-all": await unlockStudents((roster || []).map((s) => s.id)); toast?.("Every screen is unlocked.", "success"); break;
        case "release": await release([id]); break;
        case "unrelease": await release([id], true); break;
        case "bulk-release": await release([...selected]); selected.clear(); renderLive(true); break;
        case "bulk-unrelease": await release([...selected], true); selected.clear(); renderLive(true); break;
        case "bulk-message": await messageStudents([...selected], selected.size === 1 ? studentById([...selected][0])?.name || "student" : `${selected.size} students`); break;
        case "bulk-lock": await lockStudents([...selected]); toast?.(`${selected.size} screen${selected.size === 1 ? "" : "s"} locked.`, "success"); break;
        case "bulk-unlock": await unlockStudents([...selected]); toast?.(`${selected.size} screen${selected.size === 1 ? "" : "s"} unlocked.`, "success"); break;
        case "bulk-time": await addTime([...selected], 5); break;
        case "bulk-clear": selected.clear(); renderLive(true); break;
        case "timeline": timeline = { studentId: id }; renderOverlay(); break;
        case "screen": openScreen?.(classId, id); break;
        case "clear-student": studentFilter = ""; renderLive(true); break;
        case "close-overlay":
          if (timeline?.report) { timeline = null; renderOverlay(); break; }
          timeline = null; reportView = null; renderOverlay(); break;
        case "report-timeline": timeline = { studentId: id, report: true }; renderOverlay(); break;
        case "report-csv": if (reportView) reportCsv(reportView); break;
        case "report-print": if (reportView) printReport(reportView); break;
        case "report-delete":
          if (reportView && window.confirm(`Delete the report for "${reportView.title}"? This can't be undone.`)) {
            await remove(ref(db, `testSessions/${classId}/${reportView.id}`));
            await remove(ref(db, `testEvents/${classId}/${reportView.id}`)).catch(() => {});
            reportView = null;
            renderOverlay();
            toast?.("Report deleted.", "success");
          }
          break;
        default: break;
      }
    } catch (error) {
      toast?.(`Couldn't do that: ${error?.message || "try again"}.`, "error");
    } finally {
      if (act === "start") btn.disabled = false;
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !overlay.classList.contains("hidden")) {
      if (timeline?.report) timeline = null; else { timeline = null; reportView = null; }
      renderOverlay();
    }
  });

  startTicker();

  // ---------------------------------------------------------------- public

  return {
    setClass(id) {
      if (id === classId) return;
      classId = id || "";
      session = null;
      timeline = null;
      reportView = null;
      filter = "all";
      studentFilter = "";
      kindFilter = "";
      renderOverlay();
      watchEvents();
      watchReports();
      watchTemplates();
      if (visible) render();
      renderBadge();
    },
    setRoster(list, room) {
      roster = list || null;
      classroom = room || null;
      const next = classId && room?.settings?.testSession?.id ? room.settings.testSession : null;
      const changedTest = (next?.id || "") !== (session?.id || "");
      session = next;
      watchEvents();
      if (changedTest) {
        view = "";
        selected.clear();
        if (visible) render();
        renderBadge();
        return;
      }
      if (session) { autoLock(); renderLive(); patchScreens(); } else renderBadge();
    },
    onShow() {
      visible = true;
      watchTemplates();
      render();
    },
    onHide() {
      visible = false;
    },
    hasLiveTest: () => Boolean(session)
  };
}
