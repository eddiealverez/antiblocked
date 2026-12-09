// Projector window for a live lesson. Opened by the teacher from the Lessons
// page (same browser, so the teacher is already signed in). Shows the slide,
// how many have answered and, when the teacher turns it on, the answers with
// no names.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getDatabase, ref, onValue } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { firebaseConfig } from "../firebase-config.js";
import { orderedSlides, slideHtml, resultsHtml, asksForAnswer, dotAreaHtml, safeImage, esc } from "./lesson-results.js";

const classId = new URLSearchParams(location.search).get("class") || "";
const app = initializeApp(firebaseConfig);
const db = getDatabase(app);
const $ = (id) => document.getElementById(id);

let live = null;
let responses = {};
let roster = 0;
let stopResponses = null;
let session = "";

function wait(title, text) {
  $("pj-main").className = "pj-main";
  $("pj-main").innerHTML = `<div class="pj-wait"><h1>${esc(title)}</h1><p>${esc(text)}</p></div>`;
  $("pj-lesson").textContent = "Lesson";
  $("pj-step").textContent = "";
  $("pj-count").textContent = "";
}

function render() {
  if (!live) return wait("Waiting for a lesson…", "Start a lesson from the Lessons page and it shows up here.");
  const slides = orderedSlides(live.slides);
  const index = Math.min(live.current || 0, slides.length - 1);
  const slide = slides[index];
  const answers = Object.entries(responses[slide?.id] || {}).map(([sid, r]) => ({ sid, value: String(r?.value ?? ""), at: r?.at || 0 })).sort((a, b) => a.at - b.at);
  const asks = asksForAnswer(slide);
  document.title = `${live.title || "Lesson"} · Projector`;
  $("pj-lesson").textContent = live.title || "Lesson";
  $("pj-step").textContent = `Slide ${index + 1} of ${slides.length}${live.pace === "student" ? " · Go at your own pace" : ""}`;
  $("pj-count").innerHTML = asks ? `<b>${answers.length}</b>${roster ? `of ${roster} ` : ""}answered` : "";

  const revealed = live.revealed?.[slide?.id];
  const shown = { ...slide, correct: revealed };
  const spot = live.spotlight ? answers.find((a) => a.sid === live.spotlight) : null;
  let side = "";
  if (asks && live.showResults) {
    if (spot) {
      const img = slide.type === "draw" ? safeImage(spot.value) : "";
      side = `<div class="pj-spot"><span>Spotlight</span>${img ? `<img src="${img}" alt="A student's drawing">` : `<p>${esc(spot.value)}</p>`}</div>`;
    } else {
      side = `<div class="pj-panel">${resultsHtml(shown, answers, { names: false, reveal: revealed !== undefined })}</div>`;
    }
  }
  const hint = asks
    ? `<p class="pj-hint">${live.locked ? "<b>Answers are locked.</b>" : "Answer in the <b>Class app</b> in your AntiBlocked extension."}</p>`
    : "";
  $("pj-main").className = `pj-main${side ? " split" : ""}`;
  $("pj-main").innerHTML = `
    <div class="pj-panel">${slideHtml(shown, { big: true })}${slide?.type === "dot" && !side ? dotAreaHtml(slide) : ""}${hint}</div>
    ${side}`;
}

onAuthStateChanged(getAuth(app), (user) => {
  if (!user) return wait("Sign in first", "Open the AntiBlocked dashboard in this browser and sign in, then open the projector again.");
  if (!classId) return wait("No class picked", "Open the projector from the Lessons page.");
  onValue(ref(db, `liveLesson/${classId}`), (snap) => {
    live = snap.val();
    if ((live?.sessionId || "") !== session) {
      session = live?.sessionId || "";
      stopResponses?.();
      responses = {};
      if (session) stopResponses = onValue(ref(db, `lessonResponses/${classId}/${session}`), (s) => { responses = s.val() || {}; render(); }, () => {});
    }
    render();
  }, () => wait("Can't open this lesson", "Only the class's teacher can show it."));
  onValue(ref(db, `classrooms/${classId}/students`), (snap) => {
    roster = Object.values(snap.val() || {}).filter((s) => s && s.active !== false).length;
    render();
  }, () => {});
});

$("pj-full").addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
});
