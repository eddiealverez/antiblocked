// Lessons: slide types and how a slide's answers are shown. Used by the
// teacher's Lessons page and by the projector window, so it has no dashboard
// dependencies.

export const SLIDE_TYPES = {
  content: { label: "Info slide", hint: "Text and an image, no answer", icon: "info" },
  choice: { label: "Multiple choice", hint: "Pick one answer", icon: "choice" },
  text: { label: "Written answer", hint: "A sentence or two", icon: "text" },
  number: { label: "Number", hint: "One number, with the class average", icon: "number" },
  draw: { label: "Drawing", hint: "Sketch on a blank canvas", icon: "draw" },
  dot: { label: "Place a dot", hint: "Drop a dot on a grid or picture", icon: "dot" }
};

// Small line icons for the slide types (24px, stroke = currentColor).
const ICONS = {
  info: '<path d="M12 11v6M12 7.5v.5"/><circle cx="12" cy="12" r="9"/>',
  choice: '<circle cx="6" cy="7" r="2"/><circle cx="6" cy="17" r="2"/><path d="M11 7h9M11 17h9"/>',
  text: '<path d="M4 6h16M4 11h16M4 16h10"/>',
  number: '<path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16"/>',
  draw: '<path d="M4 20l4-1L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4z"/><path d="M14 7l3 3"/>',
  dot: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="14" cy="10" r="2.4" fill="currentColor"/>'
};

export function typeIcon(type) {
  const icon = ICONS[SLIDE_TYPES[type]?.icon || "info"];
  return `<svg class="lr-type-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>`;
}

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function asksForAnswer(slide) {
  return Boolean(slide && slide.type && slide.type !== "content");
}

// Slides keyed by id, in order.
export function orderedSlides(slides) {
  return Object.entries(slides || {})
    .map(([id, slide]) => ({ id, ...slide }))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
}

export function parseDot(value) {
  const [x, y] = String(value || "").split(",").map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
}

export function safeImage(value) {
  const text = String(value || "");
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(text) ? text : "";
}

export function safeImageUrl(value) {
  const text = String(value || "").trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(text) ? text : "";
}

// The slide itself: prompt, details and picture.
export function slideHtml(slide, { big = false } = {}) {
  if (!slide) return "";
  const img = safeImageUrl(slide.imageUrl);
  return `
    <div class="lr-slide${big ? " big" : ""}">
      <span class="lr-kind">${typeIcon(slide.type)}${esc(SLIDE_TYPES[slide.type]?.label || "Slide")}</span>
      <h2>${esc(slide.prompt || "Untitled slide")}</h2>
      ${slide.details ? `<p>${esc(slide.details)}</p>` : ""}
      ${img ? `<img class="lr-pic" src="${esc(img)}" alt="" referrerpolicy="no-referrer">` : ""}
      ${slide.type === "choice" ? `<ol class="lr-options">${(slide.options || []).map((o, i) => `<li><b>${String.fromCharCode(65 + i)}</b>${esc(o)}</li>`).join("")}</ol>` : ""}
    </div>`;
}

// answers: [{ sid, name, value, at }]. names: show who wrote what.
// reveal: mark the correct answer. spotlight: sid of a featured answer.
export function resultsHtml(slide, answers, { names = false, reveal = false, spotlight = "", teacher = false } = {}) {
  if (!slide) return "";
  if (!asksForAnswer(slide)) return '<p class="lr-empty">This slide doesn\'t ask for an answer.</p>';
  if (!answers.length) return '<p class="lr-empty">No answers yet.</p>';
  const who = (a) => (names ? `<span class="lr-who">${esc(a.name || "Student")}</span>` : "");

  if (slide.type === "choice") {
    const options = slide.options || [];
    const counts = options.map((_, i) => answers.filter((a) => a.value === String(i)).length);
    const max = Math.max(1, ...counts);
    return `<div class="lr-bars">${options.map((option, i) => {
      const correct = reveal && String(slide.correct ?? "") === String(i);
      const pct = Math.round((counts[i] / answers.length) * 100);
      const people = names ? answers.filter((a) => a.value === String(i)).map((a) => esc(a.name || "Student")).join(", ") : "";
      return `<div class="lr-bar${correct ? " correct" : ""}">
        <div class="lr-bar-top"><span><b>${String.fromCharCode(65 + i)}</b> ${esc(option)}${correct ? ' <em>Correct</em>' : ""}</span><span>${counts[i]} · ${pct}%</span></div>
        <div class="lr-track"><i style="width:${(counts[i] / max) * 100}%"></i></div>
        ${people ? `<span class="lr-people">${people}</span>` : ""}
      </div>`;
    }).join("")}</div>`;
  }

  if (slide.type === "number") {
    const nums = answers.map((a) => Number(a.value)).filter(Number.isFinite);
    const avg = nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : 0;
    const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString();
    const correct = reveal && slide.correct !== undefined && slide.correct !== "" ? Number(slide.correct) : null;
    const right = correct === null ? 0 : nums.filter((n) => n === correct).length;
    return `
      <div class="lr-stats">
        <div><strong>${fmt(avg)}</strong><span>Average</span></div>
        <div><strong>${nums.length ? fmt(Math.min(...nums)) : "–"}</strong><span>Lowest</span></div>
        <div><strong>${nums.length ? fmt(Math.max(...nums)) : "–"}</strong><span>Highest</span></div>
        ${correct !== null ? `<div class="ok"><strong>${right}</strong><span>Got ${fmt(correct)}</span></div>` : ""}
      </div>
      <div class="lr-chips">${answers.map((a) => `<span class="lr-chip">${esc(a.value)}${names ? ` · ${esc(a.name || "")}` : ""}</span>`).join("")}</div>`;
  }

  if (slide.type === "text") {
    return `<div class="lr-cards">${answers.map((a) => `
      <div class="lr-card${a.sid === spotlight ? " spot" : ""}">
        <p>${esc(a.value)}</p>
        <div class="lr-card-foot">${who(a)}${teacher ? `<button type="button" class="lr-spot-btn" data-spotlight="${esc(a.sid)}">${a.sid === spotlight ? "Hide from board" : "Show on board"}</button>` : ""}</div>
      </div>`).join("")}</div>`;
  }

  if (slide.type === "draw") {
    return `<div class="lr-drawings">${answers.map((a) => {
      const src = safeImage(a.value);
      return `<figure class="lr-drawing${a.sid === spotlight ? " spot" : ""}">${src ? `<img src="${src}" alt="Drawing${names ? ` by ${esc(a.name || "")}` : ""}">` : ""}
        <figcaption>${who(a)}${teacher ? `<button type="button" class="lr-spot-btn" data-spotlight="${esc(a.sid)}">${a.sid === spotlight ? "Hide" : "Show on board"}</button>` : ""}</figcaption></figure>`;
    }).join("")}</div>`;
  }

  if (slide.type === "dot") {
    const dots = answers.map((a) => ({ ...a, p: parseDot(a.value) })).filter((a) => a.p);
    return `${dotAreaHtml(slide, dots.map((a) => `<i class="lr-dot" style="left:${a.p.x * 100}%;top:${a.p.y * 100}%" title="${names ? esc(a.name || "") : ""}"></i>`).join(""))}`;
  }
  return "";
}

// The grid or picture students drop their dot on, with the axis labels.
export function dotAreaHtml(slide, inner = "", attrs = "") {
  const img = safeImageUrl(slide.dotImageUrl);
  const axis = slide.axis || {};
  return `
    <div class="lr-dot-wrap">
      ${axis.top ? `<span class="lr-axis top">${esc(axis.top)}</span>` : ""}
      <div class="lr-dot-row">
        ${axis.left ? `<span class="lr-axis left">${esc(axis.left)}</span>` : ""}
        <div class="lr-dot-area${img ? " pic" : ""}" ${attrs}>${img ? `<img src="${esc(img)}" alt="" referrerpolicy="no-referrer" draggable="false">` : ""}${inner}</div>
        ${axis.right ? `<span class="lr-axis right">${esc(axis.right)}</span>` : ""}
      </div>
      ${axis.bottom ? `<span class="lr-axis bottom">${esc(axis.bottom)}</span>` : ""}
    </div>`;
}

// Ready-made lessons to start from.
export const TEMPLATES = [
  {
    title: "Warm-up",
    blurb: "Start class: recall, mood check and a question",
    slides: [
      { type: "content", prompt: "Welcome back!", details: "Grab your device and open the Class app. We'll start in a minute." },
      { type: "text", prompt: "What's one thing you remember from last class?" },
      { type: "dot", prompt: "How ready do you feel for today?", axis: { left: "Not ready", right: "Ready", top: "Awake", bottom: "Sleepy" } },
      { type: "choice", prompt: "Which topic should we review first?", options: ["Vocabulary", "Practice problems", "Last week's quiz", "I'm good, let's move on"] }
    ]
  },
  {
    title: "Check for understanding",
    blurb: "Mid-lesson: one of each answer type",
    slides: [
      { type: "choice", prompt: "Which of these is equal to 1/2?", options: ["2/3", "3/6", "4/6", "5/8"], correct: "1" },
      { type: "number", prompt: "What is 15% of 80?", correct: "12" },
      { type: "draw", prompt: "Draw a picture that shows 3/4." },
      { type: "text", prompt: "Explain your thinking in one sentence." }
    ]
  },
  {
    title: "Exit ticket",
    blurb: "End of class: what stuck and what didn't",
    slides: [
      { type: "text", prompt: "One thing I learned today:" },
      { type: "choice", prompt: "How did today's lesson feel?", options: ["I could teach it", "I mostly get it", "Still a bit confused", "I'm lost"] },
      { type: "text", prompt: "A question I still have:" }
    ]
  }
];
