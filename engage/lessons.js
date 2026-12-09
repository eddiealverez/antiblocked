// Lessons: the teacher builds slide lessons and presents them live. Students
// answer in their Class app; answers show up here as they arrive, and on the
// projector window when the teacher chooses.
//
// teacherLessons/{uid}/{lessonId}   the teacher's library (answer keys included)
// liveLesson/{classId}              the running lesson, without answer keys
// lessonResponses/{classId}/{session}/{slide}/{student}
// lessonRecaps/{classId}/{session}  what students can look back on
import { ref, set, update, remove, onValue, esc, downloadCsv } from "./shared.js";
import { SLIDE_TYPES, TEMPLATES, typeIcon, orderedSlides, slideHtml, resultsHtml, asksForAnswer, dotAreaHtml } from "./lesson-results.js";

const MAX_SLIDES = 40;
const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createLessons({ db, root, toast, getUid, getTeacherName }) {
  root.innerHTML = `
    <div class="page-head">
      <div>
        <p class="eyebrow">Engage</p>
        <h1>Lessons</h1>
      </div>
      <p class="eg-head-note">Build slides with questions, present them live, and see every answer as it comes in.</p>
    </div>
    <div id="ls-view"></div>`;

  const view = root.querySelector("#ls-view");
  let classId = "";
  let roster = [];
  let lessons = {};
  let live = null;
  let responses = {};
  let mode = "library"; // library | editor | present
  let editingId = "";
  let draft = null;
  let selectedSlide = "";
  let showNames = false;
  let saveTimer = null;
  let lastEnded = null;
  let stopLessons = null;
  let stopLive = null;
  let stopResponses = null;
  let watchedUid = "";
  let responsesSession = "";

  // ---------- Data ----------

  function watchLibrary() {
    const uid = getUid();
    if (!uid || uid === watchedUid) return;
    watchedUid = uid;
    stopLessons?.();
    stopLessons = onValue(ref(db, `teacherLessons/${uid}`), (snap) => {
      lessons = snap.val() || {};
      if (mode === "library") render();
    }, () => {});
  }

  function setClass(nextId) {
    watchLibrary();
    if ((nextId || "") === classId) return;
    classId = nextId || "";
    stopLive?.();
    stopLive = null;
    watchResponses("");
    live = null;
    document.getElementById("nav-lesson-badge")?.classList.add("hidden");
    if (mode === "present") mode = "library";
    if (classId) {
      stopLive = onValue(ref(db, `liveLesson/${classId}`), (snap) => {
        const was = live?.sessionId;
        live = snap.val();
        document.getElementById("nav-lesson-badge")?.classList.toggle("hidden", !live);
        watchResponses(live?.sessionId || "");
        // A lesson is running in this class: go to it (unless mid-edit).
        if (live && !was && mode !== "editor") mode = "present";
        if (!live && mode === "present") mode = "library";
        render();
      }, () => {});
    }
    render();
  }

  function watchResponses(sessionId) {
    if (sessionId === responsesSession) return;
    responsesSession = sessionId;
    stopResponses?.();
    stopResponses = null;
    responses = {};
    if (!sessionId || !classId) return;
    stopResponses = onValue(ref(db, `lessonResponses/${classId}/${sessionId}`), (snap) => {
      responses = snap.val() || {};
      if (mode === "present") renderPresent();
    }, () => {});
  }

  function setRoster(nextRoster) {
    roster = Array.isArray(nextRoster) ? nextRoster : [];
    if (mode === "present") renderPresent();
    else if (mode === "library") render();
  }

  async function write(task, okText) {
    try {
      await task();
      if (okText) toast(okText, "success");
      return true;
    } catch {
      toast("Couldn't save that. Check your connection and try again.", "error");
      return false;
    }
  }

  const lessonRef = (id) => ref(db, `teacherLessons/${getUid()}/${id}`);
  const liveRef = (path = "") => ref(db, `liveLesson/${classId}${path ? `/${path}` : ""}`);

  // ---------- Render ----------

  function render() {
    if (mode === "editor" && draft) return renderEditor();
    if (mode === "present" && live) return renderPresent();
    mode = "library";
    renderLibrary();
  }

  function renderLibrary() {
    const list = Object.entries(lessons).sort(([, a], [, b]) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const canPresent = Boolean(classId);
    view.innerHTML = `
      ${live ? `<section class="card ls-running"><div><strong>A lesson is running: ${esc(live.title || "Lesson")}</strong><span>Slide ${(live.current || 0) + 1} of ${orderedSlides(live.slides).length}</span></div><button class="btn primary" type="button" data-act="back-to-live">Back to the lesson</button></section>` : ""}
      ${lastEnded ? `<section class="card ls-ended"><div><strong>Lesson ended: ${esc(lastEnded.title)}</strong><span>${lastEnded.answered} answers from ${lastEnded.students} students. Students can look back at it in their Class app.</span></div><div class="eg-row"><button class="btn" type="button" data-act="ended-csv">Download answers (CSV)</button><button class="btn icon" type="button" data-act="ended-close" title="Close"><svg class="ico"><use href="#i-x"/></svg></button></div></section>` : ""}
      ${canPresent ? "" : '<p class="ls-note">Open one class from the class picker to present. You can still build lessons.</p>'}
      <div class="ls-section-head"><h3>Your lessons</h3><button class="btn primary" type="button" data-act="new"><svg class="ico"><use href="#i-plus"/></svg>New lesson</button></div>
      <div class="ls-grid">
        ${list.map(([id, lesson]) => {
          const slides = orderedSlides(lesson.slides);
          const questions = slides.filter(asksForAnswer).length;
          return `<article class="card ls-lesson">
            <button class="ls-lesson-main" type="button" data-act="edit" data-id="${esc(id)}">
              <span class="ls-lesson-types">${slides.slice(0, 6).map((s) => typeIcon(s.type)).join("")}</span>
              <strong>${esc(lesson.title || "Untitled lesson")}</strong>
              <span>${slides.length} slide${slides.length === 1 ? "" : "s"} · ${questions} question${questions === 1 ? "" : "s"}</span>
            </button>
            <div class="ls-lesson-actions">
              <button class="btn primary" type="button" data-act="present" data-id="${esc(id)}" ${canPresent && slides.length && !live ? "" : "disabled"}>Present</button>
              <button class="btn" type="button" data-act="edit" data-id="${esc(id)}">Edit</button>
              <button class="btn icon" type="button" data-act="duplicate" data-id="${esc(id)}" title="Duplicate"><svg class="ico"><use href="#i-copy"/></svg></button>
              <button class="btn icon" type="button" data-act="delete" data-id="${esc(id)}" title="Delete"><svg class="ico"><use href="#i-trash"/></svg></button>
            </div>
          </article>`;
        }).join("") || '<p class="ls-note">No lessons yet. Start a new one or pick a ready-made lesson below.</p>'}
      </div>
      <div class="ls-section-head"><h3>Start from a ready-made lesson</h3></div>
      <div class="ls-grid">
        ${TEMPLATES.map((t, i) => `<button class="card ls-template" type="button" data-act="template" data-index="${i}">
          <span class="ls-lesson-types">${t.slides.map((s) => typeIcon(s.type)).join("")}</span>
          <strong>${esc(t.title)}</strong><span>${esc(t.blurb)}</span></button>`).join("")}
      </div>`;
  }

  // ---------- Library actions ----------

  function makeLesson(title, slides) {
    const out = { title, updatedAt: Date.now(), slides: {} };
    slides.forEach((slide, i) => { out.slides[newId("s")] = { ...JSON.parse(JSON.stringify(slide)), order: i }; });
    return out;
  }

  async function createLesson(template) {
    if (!getUid()) return;
    const id = newId("L");
    const lesson = template
      ? makeLesson(template.title, template.slides)
      : makeLesson("Untitled lesson", [{ type: "content", prompt: "Welcome!", details: "" }]);
    if (await write(() => set(lessonRef(id), lesson), template ? `Added “${template.title}”` : "")) openEditor(id, lesson);
  }

  function openEditor(id, lesson = lessons[id]) {
    if (!lesson) return;
    editingId = id;
    draft = JSON.parse(JSON.stringify(lesson));
    draft.slides = draft.slides || {};
    selectedSlide = orderedSlides(draft.slides)[0]?.id || "";
    mode = "editor";
    render();
  }

  // ---------- Editor ----------

  function queueSave() {
    clearTimeout(saveTimer);
    view.querySelector("#ls-save-state")?.replaceChildren(document.createTextNode("Saving…"));
    saveTimer = setTimeout(saveNow, 600);
  }

  async function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!draft || !editingId) return;
    draft.updatedAt = Date.now();
    const ok = await write(() => set(lessonRef(editingId), draft));
    view.querySelector("#ls-save-state")?.replaceChildren(document.createTextNode(ok ? "Saved" : "Not saved"));
  }

  function renderEditor() {
    const slides = orderedSlides(draft.slides);
    if (!draft.slides[selectedSlide]) selectedSlide = slides[0]?.id || "";
    view.innerHTML = `
      <div class="card ls-editor">
        <div class="ls-editor-bar">
          <button class="btn" type="button" data-act="close-editor"><svg class="ico ls-flip"><use href="#i-logout"/></svg>Lessons</button>
          <input id="ls-title" class="eg-input ls-title" maxlength="80" value="${esc(draft.title || "")}" placeholder="Lesson title" aria-label="Lesson title">
          <span id="ls-save-state" class="ls-save">Saved</span>
          <button class="btn primary" type="button" data-act="present" data-id="${esc(editingId)}" ${classId && slides.length && !live ? "" : "disabled"} title="${classId ? "" : "Open one class to present"}">Present</button>
        </div>
        <div class="ls-editor-body">
          <aside class="ls-slide-list">
            <ol>${slides.map((s, i) => `
              <li class="${s.id === selectedSlide ? "active" : ""}">
                <button type="button" class="ls-slide-pick" data-act="pick-slide" data-id="${esc(s.id)}"><span class="ls-num">${i + 1}</span>${typeIcon(s.type)}<span class="ls-slide-name">${esc(s.prompt || SLIDE_TYPES[s.type]?.label || "Slide")}</span></button>
              </li>`).join("")}</ol>
            <details class="ls-add">
              <summary class="btn"><svg class="ico"><use href="#i-plus"/></svg>Add slide</summary>
              <div class="ls-add-menu">${Object.entries(SLIDE_TYPES).map(([type, t]) => `
                <button type="button" data-act="add-slide" data-type="${type}">${typeIcon(type)}<span><strong>${esc(t.label)}</strong><small>${esc(t.hint)}</small></span></button>`).join("")}</div>
            </details>
          </aside>
          <div class="ls-form" id="ls-form">${selectedSlide ? slideFormHtml(draft.slides[selectedSlide], slides.findIndex((s) => s.id === selectedSlide), slides.length) : '<p class="ls-note">Add a slide to get started.</p>'}</div>
          <div class="ls-preview"><span class="ls-preview-label">What students see</span><div id="ls-preview-box">${selectedSlide ? previewHtml(draft.slides[selectedSlide]) : ""}</div></div>
        </div>
      </div>`;
  }

  function previewHtml(slide) {
    return `${slideHtml(slide)}${slide.type === "dot" ? dotAreaHtml(slide) : ""}`;
  }

  function slideFormHtml(slide, index, total) {
    const type = slide.type || "content";
    const options = slide.options || ["", ""];
    const axis = slide.axis || {};
    return `
      <div class="ls-form-head">
        <label class="ls-field ls-grow"><span>Slide type</span>
          <select data-field="type" class="eg-input">${Object.entries(SLIDE_TYPES).map(([k, t]) => `<option value="${k}" ${k === type ? "selected" : ""}>${esc(t.label)}</option>`).join("")}</select>
        </label>
        <div class="eg-row">
          <button class="btn icon" type="button" data-act="move" data-dir="-1" title="Move up" ${index <= 0 ? "disabled" : ""}>↑</button>
          <button class="btn icon" type="button" data-act="move" data-dir="1" title="Move down" ${index >= total - 1 ? "disabled" : ""}>↓</button>
          <button class="btn icon" type="button" data-act="copy-slide" title="Duplicate slide"><svg class="ico"><use href="#i-copy"/></svg></button>
          <button class="btn icon" type="button" data-act="delete-slide" title="Delete slide"><svg class="ico"><use href="#i-trash"/></svg></button>
        </div>
      </div>
      <label class="ls-field"><span>${type === "content" ? "Title" : "Question"}</span>
        <input data-field="prompt" class="eg-input" maxlength="200" value="${esc(slide.prompt || "")}" placeholder="${type === "content" ? "Today we're learning…" : "Ask the class something"}">
      </label>
      <label class="ls-field"><span>Details (optional)</span>
        <textarea data-field="details" class="eg-input" rows="3" maxlength="600" placeholder="Extra instructions, a passage, a problem…">${esc(slide.details || "")}</textarea>
      </label>
      ${type !== "dot" ? `<label class="ls-field"><span>Picture link (optional)</span>
        <input data-field="imageUrl" class="eg-input" maxlength="500" value="${esc(slide.imageUrl || "")}" placeholder="https://…/picture.png">
      </label>` : ""}
      ${type === "choice" ? `
        <div class="ls-field"><span>Answers <small>Tick the correct one to reveal it later (optional)</small></span>
          <div class="ls-options">${options.map((o, i) => `
            <div class="ls-option">
              <label class="ls-correct" title="Correct answer"><input type="radio" name="ls-correct" data-correct="${i}" ${String(slide.correct ?? "") === String(i) ? "checked" : ""}><b>${String.fromCharCode(65 + i)}</b></label>
              <input data-option="${i}" class="eg-input" maxlength="120" value="${esc(o)}" placeholder="Answer ${String.fromCharCode(65 + i)}">
              <button class="btn icon" type="button" data-act="remove-option" data-index="${i}" title="Remove" ${options.length <= 2 ? "disabled" : ""}><svg class="ico"><use href="#i-x"/></svg></button>
            </div>`).join("")}</div>
          <div class="eg-row">
            <button class="btn" type="button" data-act="add-option" ${options.length >= 6 ? "disabled" : ""}><svg class="ico"><use href="#i-plus"/></svg>Add answer</button>
            <button class="btn" type="button" data-act="clear-correct" ${slide.correct === undefined || slide.correct === "" ? "disabled" : ""}>No correct answer</button>
          </div>
        </div>` : ""}
      ${type === "number" ? `<label class="ls-field"><span>Correct answer (optional)</span>
        <input data-field="correct" class="eg-input eg-narrow" type="number" step="any" value="${esc(slide.correct ?? "")}"></label>` : ""}
      ${type === "dot" ? `
        <div class="ls-field"><span>Labels around the grid (optional)</span>
          <div class="ls-axis">
            <input data-axis="top" class="eg-input" maxlength="40" value="${esc(axis.top || "")}" placeholder="Top">
            <input data-axis="left" class="eg-input" maxlength="40" value="${esc(axis.left || "")}" placeholder="Left">
            <input data-axis="right" class="eg-input" maxlength="40" value="${esc(axis.right || "")}" placeholder="Right">
            <input data-axis="bottom" class="eg-input" maxlength="40" value="${esc(axis.bottom || "")}" placeholder="Bottom">
          </div>
        </div>
        <label class="ls-field"><span>Picture to place the dot on (optional)</span>
          <input data-field="dotImageUrl" class="eg-input" maxlength="500" value="${esc(slide.dotImageUrl || "")}" placeholder="https://…/map.png">
        </label>` : ""}
      ${type === "draw" ? '<p class="ls-note">Students get a blank canvas with a few pen colors and an eraser.</p>' : ""}`;
  }

  function currentSlide() {
    return draft?.slides?.[selectedSlide];
  }

  function refreshPreview() {
    const slide = currentSlide();
    const box = view.querySelector("#ls-preview-box");
    if (box && slide) box.innerHTML = previewHtml(slide);
    const name = view.querySelector(".ls-slide-list li.active .ls-slide-name");
    if (name && slide) name.textContent = slide.prompt || SLIDE_TYPES[slide.type]?.label || "Slide";
  }

  function renumber() {
    orderedSlides(draft.slides).forEach((s, i) => { draft.slides[s.id].order = i; });
  }

  function addSlide(type, copyOf) {
    const slides = orderedSlides(draft.slides);
    if (slides.length >= MAX_SLIDES) return toast(`A lesson can have up to ${MAX_SLIDES} slides.`, "error");
    const id = newId("s");
    const at = copyOf ? (draft.slides[copyOf].order || 0) + 0.5 : slides.length;
    const base = copyOf ? JSON.parse(JSON.stringify(draft.slides[copyOf])) : { type, prompt: "" };
    if (!copyOf && type === "choice") base.options = ["", "", ""];
    draft.slides[id] = { ...base, order: at };
    renumber();
    selectedSlide = id;
    queueSave();
    renderEditor();
    view.querySelector('[data-field="prompt"]')?.focus();
  }

  // ---------- Presenting ----------

  async function startLesson(id) {
    const lesson = id === editingId && draft ? draft : lessons[id];
    if (!lesson || !classId) return;
    if (saveTimer) await saveNow();
    const slides = orderedSlides(lesson.slides);
    if (!slides.length) return toast("Add a slide first.", "error");
    // Students read the live lesson, so answer keys stay out of it.
    const publicSlides = {};
    slides.forEach((s, i) => {
      const { correct, id: _id, ...rest } = s;
      publicSlides[s.id] = { ...rest, order: i, hasAnswer: correct !== undefined && correct !== "" };
    });
    const session = {
      sessionId: newId("S"),
      lessonId: id,
      title: lesson.title || "Lesson",
      teacherName: getTeacherName() || "",
      slides: publicSlides,
      current: 0,
      currentSlideId: slides[0].id,
      pace: "teacher",
      locked: false,
      showResults: false,
      revealed: null,
      spotlight: "",
      startedAt: Date.now()
    };
    showNames = false;
    lastEnded = null;
    if (await write(() => set(liveRef(), session), "Lesson started. Students see it in their Class app.")) {
      mode = "present";
    }
  }

  function answerKey() {
    const lesson = lessons[live?.lessonId] || {};
    return lesson.slides || {};
  }

  function answersFor(slideId) {
    return Object.entries(responses[slideId] || {}).map(([sid, r]) => ({
      sid,
      name: roster.find((s) => s.id === sid)?.name || r?.name || "Student",
      value: String(r?.value ?? ""),
      at: r?.at || 0
    })).sort((a, b) => a.at - b.at);
  }

  function goTo(index) {
    const slides = orderedSlides(live.slides);
    const next = Math.max(0, Math.min(slides.length - 1, index));
    if (next === live.current) return;
    write(() => update(liveRef(), { current: next, currentSlideId: slides[next].id, locked: false, showResults: false, spotlight: "" }));
  }

  function renderPresent() {
    if (!live) return render();
    const slides = orderedSlides(live.slides);
    const index = Math.min(live.current || 0, slides.length - 1);
    const slide = slides[index];
    const answers = answersFor(slide?.id);
    const asks = asksForAnswer(slide);
    const answeredIds = new Set(answers.map((a) => a.sid));
    const missing = roster.filter((s) => !answeredIds.has(s.id));
    const key = answerKey()[slide?.id] || {};
    const revealed = live.revealed?.[slide?.id] !== undefined;
    const slideForResults = { ...slide, correct: key.correct };
    const keepScroll = view.querySelector(".ls-answers")?.scrollTop || 0;
    view.innerHTML = `
      <div class="card ls-present">
        <div class="ls-present-bar">
          <div class="ls-present-title"><span class="ls-live-dot"></span><div><strong>${esc(live.title)}</strong><span>Slide ${index + 1} of ${slides.length}</span></div></div>
          <div class="ls-seg" role="group" aria-label="Pace">
            <button type="button" class="${live.pace !== "student" ? "on" : ""}" data-act="pace" data-pace="teacher" title="Everyone sees the slide you're on">Teacher-paced</button>
            <button type="button" class="${live.pace === "student" ? "on" : ""}" data-act="pace" data-pace="student" title="Students move through the slides on their own">Student-paced</button>
          </div>
          <div class="eg-row eg-push">
            <button class="btn" type="button" data-act="projector"><svg class="ico"><use href="#i-screens"/></svg>Projector</button>
            <button class="btn danger" type="button" data-act="end">End lesson</button>
          </div>
        </div>
        <div class="ls-present-body">
          <div class="ls-stage">
            ${slideHtml(slide, { big: true })}
            ${slide?.type === "dot" ? dotAreaHtml(slide) : ""}
            <div class="ls-nav">
              <button class="btn" type="button" data-act="prev" ${index <= 0 ? "disabled" : ""}>← Back</button>
              <div class="ls-strip">${slides.map((s, i) => `<button type="button" class="${i === index ? "on" : ""}" data-act="goto" data-index="${i}" title="${esc(s.prompt || "")}">${i + 1}</button>`).join("")}</div>
              <button class="btn primary" type="button" data-act="next" ${index >= slides.length - 1 ? "disabled" : ""}>Next →</button>
            </div>
          </div>
          <div class="ls-answers">
            ${asks ? `
              <div class="ls-answer-head">
                <div class="ls-count"><strong>${answers.length}</strong><span>of ${roster.length || "–"} answered</span></div>
                <div class="ls-toggles">
                  <label class="ls-toggle"><input type="checkbox" data-act="lock" ${live.locked ? "checked" : ""}><span>Lock answers</span></label>
                  <label class="ls-toggle"><input type="checkbox" data-act="show-results" ${live.showResults ? "checked" : ""}><span>Show answers on projector</span></label>
                  <label class="ls-toggle"><input type="checkbox" data-act="names" ${showNames ? "checked" : ""}><span>Show names (only you)</span></label>
                  ${key.correct !== undefined && key.correct !== "" ? `<button class="btn ${revealed ? "" : "primary"}" type="button" data-act="reveal">${revealed ? "Hide correct answer" : "Reveal correct answer"}</button>` : ""}
                </div>
              </div>
              ${missing.length && roster.length ? `<details class="ls-missing"><summary>${missing.length} still working</summary><div>${missing.map((s) => `<span class="eg-name">${esc(s.name)}</span>`).join("")}</div></details>` : ""}
              <div class="ls-results">${resultsHtml(slideForResults, answers, { names: showNames, reveal: revealed || showNames, spotlight: live.spotlight || "", teacher: true })}</div>`
            : `<div class="ls-info-slide"><strong>Info slide</strong><p>Nothing to answer here. Press Next when you're ready.</p>${live.pace === "student" ? "<p>Student-paced: students move through the slides on their own and can answer any question.</p>" : ""}</div>`}
          </div>
        </div>
      </div>`;
    const answersBox = view.querySelector(".ls-answers");
    if (answersBox) answersBox.scrollTop = keepScroll;
  }

  async function endLesson() {
    if (!live) return;
    if (!window.confirm("End the lesson for everyone? Students keep a recap in their Class app.")) return;
    const slides = orderedSlides(live.slides);
    const key = answerKey();
    const snapshot = { ...live };
    const answersSnapshot = JSON.parse(JSON.stringify(responses));
    const recap = {
      title: live.title,
      lessonId: live.lessonId || "",
      startedAt: live.startedAt || Date.now(),
      endedAt: Date.now(),
      slides: Object.fromEntries(slides.map((s, i) => {
        const { id, ...rest } = s;
        const correct = key[id]?.correct;
        return [id, { ...rest, order: i, ...(correct !== undefined && correct !== "" ? { correct: String(correct) } : {}) }];
      }))
    };
    const ok = await write(async () => {
      await set(ref(db, `lessonRecaps/${classId}/${live.sessionId}`), recap);
      await remove(liveRef());
    }, "Lesson ended");
    if (!ok) return;
    const students = new Set();
    let answered = 0;
    Object.values(answersSnapshot).forEach((bySlide) => Object.keys(bySlide || {}).forEach((sid) => { students.add(sid); answered += 1; }));
    lastEnded = { title: snapshot.title, slides, answers: answersSnapshot, answered, students: students.size, key };
    mode = "library";
    render();
  }

  function endedCsv() {
    if (!lastEnded) return;
    const { slides, answers } = lastEnded;
    const asked = slides.filter(asksForAnswer);
    const ids = new Set();
    asked.forEach((s) => Object.keys(answers[s.id] || {}).forEach((sid) => ids.add(sid)));
    roster.forEach((s) => ids.add(s.id));
    const nameOf = (sid) => roster.find((s) => s.id === sid)?.name || Object.values(answers).map((a) => a?.[sid]?.name).find(Boolean) || "Student";
    const cell = (slide, value) => {
      if (value === undefined) return "";
      if (slide.type === "choice") return slide.options?.[Number(value)] ?? value;
      if (slide.type === "draw") return "(drawing)";
      return value;
    };
    const rows = [["Student", ...asked.map((s, i) => `${i + 1}. ${s.prompt || SLIDE_TYPES[s.type]?.label}`)]];
    [...ids].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).forEach((sid) => {
      rows.push([nameOf(sid), ...asked.map((s) => cell(s, answers[s.id]?.[sid]?.value))]);
    });
    downloadCsv(`${(lastEnded.title || "lesson").replace(/[^\w-]+/g, "-")}-answers.csv`, rows);
  }

  // ---------- Events ----------

  view.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-act], [data-spotlight]");
    if (!btn || btn.disabled) return;
    if (btn.dataset.spotlight !== undefined) {
      const sid = btn.dataset.spotlight;
      write(() => update(liveRef(), { spotlight: live.spotlight === sid ? "" : sid, ...(live.spotlight === sid ? {} : { showResults: true }) }));
      return;
    }
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    if (btn.matches("input[type=checkbox]")) return; // handled on change
    switch (act) {
      case "new": return createLesson(null);
      case "template": return createLesson(TEMPLATES[Number(btn.dataset.index)]);
      case "edit": return openEditor(id);
      case "duplicate": {
        const src = lessons[id];
        if (!src) return;
        const copy = { ...JSON.parse(JSON.stringify(src)), title: `${src.title || "Lesson"} (copy)`, updatedAt: Date.now() };
        return write(() => set(lessonRef(newId("L")), copy), "Lesson duplicated");
      }
      case "delete":
        if (!window.confirm(`Delete “${lessons[id]?.title || "this lesson"}”? This can't be undone.`)) return;
        return write(() => remove(lessonRef(id)), "Lesson deleted");
      case "present": return startLesson(id);
      case "back-to-live": mode = "present"; return render();
      case "ended-csv": return endedCsv();
      case "ended-close": lastEnded = null; return render();
      case "close-editor":
        if (saveTimer) await saveNow();
        mode = live ? "present" : "library";
        draft = null;
        editingId = "";
        return render();
      case "pick-slide": selectedSlide = id; return renderEditor();
      case "add-slide":
        btn.closest("details")?.removeAttribute("open");
        return addSlide(btn.dataset.type);
      case "copy-slide": return addSlide(null, selectedSlide);
      case "delete-slide": {
        const slides = orderedSlides(draft.slides);
        const at = slides.findIndex((s) => s.id === selectedSlide);
        delete draft.slides[selectedSlide];
        renumber();
        selectedSlide = orderedSlides(draft.slides)[Math.max(0, at - 1)]?.id || "";
        queueSave();
        return renderEditor();
      }
      case "move": {
        const slides = orderedSlides(draft.slides);
        const at = slides.findIndex((s) => s.id === selectedSlide);
        const to = at + Number(btn.dataset.dir);
        if (to < 0 || to >= slides.length) return;
        [slides[at], slides[to]] = [slides[to], slides[at]];
        slides.forEach((s, i) => { draft.slides[s.id].order = i; });
        queueSave();
        return renderEditor();
      }
      case "add-option": {
        const slide = currentSlide();
        slide.options = [...(slide.options || []), ""].slice(0, 6);
        queueSave();
        return renderEditor();
      }
      case "remove-option": {
        const slide = currentSlide();
        const i = Number(btn.dataset.index);
        slide.options = (slide.options || []).filter((_, j) => j !== i);
        if (slide.correct !== undefined && slide.correct !== "") {
          const c = Number(slide.correct);
          if (c === i) delete slide.correct;
          else if (c > i) slide.correct = String(c - 1);
        }
        queueSave();
        return renderEditor();
      }
      case "clear-correct": delete currentSlide().correct; queueSave(); return renderEditor();
      case "prev": return goTo((live.current || 0) - 1);
      case "next": return goTo((live.current || 0) + 1);
      case "goto": return goTo(Number(btn.dataset.index));
      case "pace": return write(() => update(liveRef(), { pace: btn.dataset.pace }));
      case "reveal": {
        const slideId = live.currentSlideId;
        const shown = live.revealed?.[slideId] !== undefined;
        const correct = answerKey()[slideId]?.correct;
        return write(() => set(liveRef(`revealed/${slideId}`), shown ? null : String(correct)));
      }
      case "projector":
        window.open(`./projector.html?class=${encodeURIComponent(classId)}`, "ab-projector", "width=1280,height=800");
        return;
      case "end": return endLesson();
      default:
    }
  });

  view.addEventListener("change", (event) => {
    const input = event.target;
    if (mode === "present" && input.matches("input[type=checkbox][data-act]")) {
      if (input.dataset.act === "names") { showNames = input.checked; return renderPresent(); }
      if (input.dataset.act === "lock") return write(() => update(liveRef(), { locked: input.checked }));
      if (input.dataset.act === "show-results") return write(() => update(liveRef(), { showResults: input.checked, ...(input.checked ? {} : { spotlight: "" }) }));
    }
    if (mode !== "editor") return;
    const slide = currentSlide();
    if (input.dataset.field === "type" && slide) {
      slide.type = input.value;
      if (slide.type === "choice" && !slide.options) slide.options = ["", "", ""];
      if (slide.type !== "choice" && slide.type !== "number") delete slide.correct;
      queueSave();
      return renderEditor();
    }
    if (input.dataset.correct !== undefined && slide) {
      slide.correct = input.dataset.correct;
      queueSave();
      renderEditor();
    }
  });

  view.addEventListener("input", (event) => {
    if (mode !== "editor") return;
    const input = event.target;
    if (input.id === "ls-title") {
      draft.title = input.value.slice(0, 80);
      return queueSave();
    }
    const slide = currentSlide();
    if (!slide) return;
    if (input.dataset.field && input.dataset.field !== "type") {
      const value = input.value;
      if (value === "") delete slide[input.dataset.field];
      else slide[input.dataset.field] = value;
    } else if (input.dataset.option !== undefined) {
      slide.options[Number(input.dataset.option)] = input.value.slice(0, 120);
    } else if (input.dataset.axis) {
      slide.axis = { ...(slide.axis || {}), [input.dataset.axis]: input.value.slice(0, 40) };
    } else {
      return;
    }
    queueSave();
    refreshPreview();
  });

  return {
    setClass,
    setRoster,
    onShow() {
      watchLibrary();
      render();
    }
  };
}
