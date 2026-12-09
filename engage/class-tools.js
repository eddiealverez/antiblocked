// Class Tools: timer, announcements, quick checks, polls, exit tickets,
// class links and attendance. Students see them in their Class app.
import { ref, set, update, remove, push, onValue, query, orderByKey, limitToLast, esc, timeText, dayText, downloadCsv, normalizeLink } from "./shared.js";
import { emoji } from "../ab-emoji.js";

const CHECK_OPTIONS = ["Got it", "Kind of", "I'm lost"];
const CHECK_ICON = { "Got it": "thumbs-up", "Kind of": "unsure", "I'm lost": "lifebuoy" };
const TIMER_PRESETS = [1, 3, 5, 10, 15];

export function createClassTools({ db, root, toast }) {
  root.innerHTML = `
    <div class="page-head">
      <div>
        <p class="eyebrow">Engage</p>
        <h1>Class Tools</h1>
      </div>
      <p class="eg-head-note">Everything here shows up in the students' Class app, with a notification.</p>
    </div>
    <section class="card empty-hero eg-none hidden" data-eg-none>
      <h3>Open one class to use Class Tools</h3>
      <p>Switch to a single class from the class picker.</p>
    </section>
    <div class="eg-tools" data-eg-body>
      <section class="card eg-tool">
        <div class="eg-tool-head"><span class="eg-tool-ico">${emoji("timer")}</span><div><strong>Class timer</strong><span>A countdown on every student's Class app</span></div></div>
        <div id="eg-timer-live" class="eg-timer-live hidden">
          <strong id="eg-timer-left">0:00</strong><span id="eg-timer-label"></span>
          <div class="eg-row"><button id="eg-timer-add" class="btn" type="button">+1 min</button><button id="eg-timer-stop" class="btn" type="button">Stop</button></div>
        </div>
        <div id="eg-timer-setup">
          <div class="eg-presets">${TIMER_PRESETS.map((m) => `<button type="button" class="eg-chip" data-minutes="${m}">${m} min</button>`).join("")}</div>
          <div class="eg-row">
            <input id="eg-timer-minutes" type="number" min="1" max="180" placeholder="Minutes" class="eg-input eg-narrow">
            <input id="eg-timer-text" type="text" maxlength="60" placeholder="Label (optional), e.g. Warm-up" class="eg-input">
            <button id="eg-timer-start" class="btn primary" type="button">Start</button>
          </div>
        </div>
      </section>

      <section class="card eg-tool">
        <div class="eg-tool-head"><span class="eg-tool-ico">${emoji("megaphone")}</span><div><strong>Announcement</strong><span>Posts to the class board</span></div></div>
        <textarea id="eg-announce-text" class="eg-input" maxlength="500" rows="3" placeholder="Reminder: quiz on Friday. Bring a calculator."></textarea>
        <div class="eg-row eg-end"><button id="eg-announce-btn" class="btn primary" type="button">Post</button></div>
        <div id="eg-announce-list" class="eg-list"></div>
      </section>

      <section class="card eg-tool">
        <div class="eg-tool-head"><span class="eg-tool-ico">${emoji("thumbs-up")}</span><div><strong>Quick check</strong><span>“Do you understand?” in one tap</span></div></div>
        <p class="eg-small">Students answer ${emoji("thumbs-up")} Got it, ${emoji("unsure")} Kind of or ${emoji("lifebuoy")} I'm lost. You see who needs help.</p>
        <input id="eg-check-q" class="eg-input" maxlength="200" placeholder="Do you understand what we just covered?">
        <div class="eg-row eg-end"><button id="eg-check-btn" class="btn primary" type="button">Ask the class</button></div>
      </section>

      <section class="card eg-tool">
        <div class="eg-tool-head"><span class="eg-tool-ico">${emoji("poll")}</span><div><strong>Poll</strong><span>Multiple choice, live results</span></div></div>
        <input id="eg-poll-q" class="eg-input" maxlength="200" placeholder="Question">
        <textarea id="eg-poll-options" class="eg-input" rows="3" maxlength="600" placeholder="One answer per line"></textarea>
        <div class="eg-row eg-end"><button id="eg-poll-btn" class="btn primary" type="button">Start poll</button></div>
      </section>

      <section class="card eg-tool">
        <div class="eg-tool-head"><span class="eg-tool-ico">${emoji("ticket")}</span><div><strong>Exit ticket</strong><span>A written answer from everyone</span></div></div>
        <input id="eg-ticket-q" class="eg-input" maxlength="200" placeholder="What's one thing you learned today?">
        <div class="eg-row eg-end"><button id="eg-ticket-btn" class="btn primary" type="button">Send exit ticket</button></div>
      </section>

      <section class="card eg-tool">
        <div class="eg-tool-head"><span class="eg-tool-ico">${emoji("link")}</span><div><strong>Class links</strong><span>Saved links students can open anytime</span></div></div>
        <div class="eg-row">
          <input id="eg-link-title" class="eg-input" maxlength="80" placeholder="Title (optional)">
          <input id="eg-link-url" class="eg-input" maxlength="500" placeholder="https://…">
          <button id="eg-link-btn" class="btn primary" type="button">Add</button>
        </div>
        <div id="eg-link-list" class="eg-list"></div>
      </section>

      <section class="card eg-tool eg-wide">
        <div class="eg-tool-head"><span class="eg-tool-ico">${emoji("chart-up")}</span><div><strong>Responses</strong><span>Quick checks, polls and exit tickets, newest first</span></div></div>
        <div id="eg-results" class="eg-results"></div>
      </section>

      <section class="card eg-tool eg-wide">
        <div class="eg-tool-head">
          <span class="eg-tool-ico">${emoji("check")}</span><div><strong>Attendance</strong><span>Who has their device online right now</span></div>
          <div class="eg-row eg-push"><button id="eg-attend-csv" class="btn" type="button">Download CSV</button><button id="eg-attend-btn" class="btn primary" type="button">Take attendance</button></div>
        </div>
        <div id="eg-attend-list" class="eg-list"></div>
      </section>
    </div>`;

  const el = (id) => root.querySelector(`#${id}`);
  let classId = "";
  let className = "Class";
  let roster = [];
  let board = {};
  let responses = {};
  let attendance = {};
  let stops = [];
  let resultsSig = "";
  const expanded = new Set();

  function setClass(nextId) {
    if (nextId === classId) return;
    classId = nextId || "";
    stops.forEach((stop) => stop());
    stops = [];
    board = {};
    responses = {};
    attendance = {};
    resultsSig = "";
    renderAll();
    if (!classId) return;
    stops.push(onValue(ref(db, `classBoard/${classId}`), (snap) => { board = snap.val() || {}; renderAll(); }, () => {}));
    stops.push(onValue(ref(db, `pollResponses/${classId}`), (snap) => { responses = snap.val() || {}; renderResults(); }, () => {}));
    stops.push(onValue(query(ref(db, `attendance/${classId}`), orderByKey(), limitToLast(30)), (snap) => { attendance = snap.val() || {}; renderAttendance(); }, () => {}));
  }

  function setRoster(nextRoster, classroom) {
    const single = Array.isArray(nextRoster);
    root.querySelector("[data-eg-none]").classList.toggle("hidden", single);
    root.querySelector("[data-eg-body]").classList.toggle("hidden", !single);
    const changed = JSON.stringify(nextRoster) !== JSON.stringify(roster);
    roster = single ? nextRoster : [];
    className = classroom?.className || classroom?.classType || "Class";
    if (changed) renderResults();
  }

  async function write(task, okText) {
    if (!classId) return false;
    try {
      await task();
      if (okText) toast(okText, "success");
      return true;
    } catch {
      toast("Couldn't save that. Check your connection and try again.", "error");
      return false;
    }
  }

  const boardRef = (path) => ref(db, `classBoard/${classId}/${path}`);
  const nameOf = (sid, fallback) => roster.find((r) => r.id === sid)?.name || fallback || "Student";

  // ---------- Timer ----------

  function startTimer(minutes) {
    const mins = Math.min(180, Math.max(1, Math.round(Number(minutes) || 0)));
    if (!mins) return toast("Enter the number of minutes.", "error");
    const now = Date.now();
    write(() => set(boardRef("timer"), { label: el("eg-timer-text").value.trim().slice(0, 60), startedAt: now, endsAt: now + mins * 60000 }), `Timer started: ${mins} min`);
  }

  function renderTimer() {
    const timer = board.timer;
    const live = timer?.endsAt && Date.now() < timer.endsAt + 15000;
    el("eg-timer-live").classList.toggle("hidden", !live);
    el("eg-timer-setup").classList.toggle("hidden", Boolean(live));
    if (!live) return;
    const left = Math.max(0, timer.endsAt - Date.now());
    el("eg-timer-left").textContent = left ? `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}` : "Time's up";
    el("eg-timer-label").textContent = timer.label || "";
  }

  // ---------- Board lists ----------

  function renderAll() {
    renderTimer();
    const announcements = Object.entries(board.announcements || {}).sort(([, a], [, b]) => (b.at || 0) - (a.at || 0));
    el("eg-announce-list").innerHTML = announcements.slice(0, 5).map(([id, a]) => `
      <div class="eg-item"><div><p>${esc(a.text)}</p><span class="eg-small">${esc(dayText(a.at))} · ${timeText(a.at)}</span></div>
      <button class="btn icon" type="button" data-del-announce="${esc(id)}" title="Delete"><svg class="ico"><use href="#i-trash"/></svg></button></div>`).join("");
    const links = Object.entries(board.links || {}).sort(([, a], [, b]) => (b.at || 0) - (a.at || 0));
    el("eg-link-list").innerHTML = links.map(([id, l]) => `
      <div class="eg-item"><div><strong>${esc(l.title || l.url)}</strong><a class="eg-small" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.url)}</a></div>
      <button class="btn icon" type="button" data-del-link="${esc(id)}" title="Remove"><svg class="ico"><use href="#i-trash"/></svg></button></div>`).join("") || '<p class="eg-small">No links yet.</p>';
    renderResults();
  }

  // ---------- Polls, quick checks, exit tickets ----------

  function startPoll(kind, question, options) {
    const q = String(question || "").trim().slice(0, 200);
    if (!q) return toast("Write a question first.", "error");
    if (kind === "choice" && options.length < 2) return toast("Add at least two answers, one per line.", "error");
    const poll = { kind, question: q, open: true, createdAt: Date.now() };
    if (kind !== "ticket") poll.options = options;
    return write(() => push(boardRef("polls"), poll), kind === "check" ? "Quick check sent" : kind === "ticket" ? "Exit ticket sent" : "Poll started");
  }

  function renderResults() {
    const polls = Object.entries(board.polls || {}).sort(([, a], [, b]) => (Number(b.open) - Number(a.open)) || ((b.createdAt || 0) - (a.createdAt || 0))).slice(0, 12);
    const sig = JSON.stringify([polls, responses, roster.map((r) => [r.id, r.name]), [...expanded]]);
    if (sig === resultsSig) return;
    resultsSig = sig;
    if (!polls.length) {
      el("eg-results").innerHTML = '<p class="eg-small">Nothing asked yet. Start a quick check, poll or exit ticket above.</p>';
      return;
    }
    el("eg-results").innerHTML = polls.map(([id, poll]) => {
      const answers = Object.entries(responses[id] || {}).map(([sid, r]) => ({ sid, name: nameOf(sid, r?.name), answer: r?.answer || "", at: r?.at || 0 }));
      const total = roster.length;
      const kindLabel = poll.kind === "check" ? "Quick check" : poll.kind === "ticket" ? "Exit ticket" : "Poll";
      const missing = roster.filter((r) => !responses[id]?.[r.id]).map((r) => r.name);
      let body;
      if (poll.kind === "ticket") {
        body = answers.length
          ? `<div class="eg-ticket-list">${answers.sort((a, b) => a.at - b.at).map((a) => `<div class="eg-ticket"><strong>${esc(a.name)}</strong><p>${esc(a.answer)}</p></div>`).join("")}</div>`
          : '<p class="eg-small">No answers yet.</p>';
      } else {
        const options = (Array.isArray(poll.options) ? poll.options : Object.values(poll.options || {}));
        body = `<div class="eg-bars">${options.map((option) => {
          const who = answers.filter((a) => a.answer === option);
          const pct = answers.length ? Math.round((who.length / answers.length) * 100) : 0;
          const label = poll.kind === "check" ? `${emoji(CHECK_ICON[option])} ${esc(option)}` : esc(option);
          return `<div class="eg-bar${poll.kind === "check" && option === "I'm lost" && who.length ? " alert" : ""}">
            <div class="eg-bar-top"><span>${label}</span><span>${who.length} · ${pct}%</span></div>
            <div class="eg-bar-track"><i style="width:${pct}%"></i></div>
            ${who.length && (expanded.has(id) || poll.kind === "check") ? `<div class="eg-small">${esc(who.map((w) => w.name).join(", "))}</div>` : ""}
          </div>`;
        }).join("")}</div>`;
      }
      return `<article class="eg-result${poll.open ? " open" : ""}">
        <header>
          <div><span class="eg-tag${poll.open ? " live" : ""}">${poll.open ? "Live" : "Closed"} · ${kindLabel}</span><strong>${esc(poll.question)}</strong>
          <span class="eg-small">${answers.length} of ${total} answered · ${esc(dayText(poll.createdAt))} ${timeText(poll.createdAt)}</span></div>
          <div class="eg-row">
            ${poll.kind === "choice" ? `<button class="btn" type="button" data-expand="${esc(id)}">${expanded.has(id) ? "Hide names" : "Show names"}</button>` : ""}
            ${poll.kind === "ticket" && answers.length ? `<button class="btn" type="button" data-csv="${esc(id)}">CSV</button>` : ""}
            <button class="btn" type="button" data-toggle-poll="${esc(id)}">${poll.open ? "Close" : "Reopen"}</button>
            <button class="btn icon" type="button" data-del-poll="${esc(id)}" title="Delete"><svg class="ico"><use href="#i-trash"/></svg></button>
          </div>
        </header>
        ${body}
        ${poll.open && missing.length && missing.length < total ? `<p class="eg-small">Still waiting on: ${esc(missing.join(", "))}</p>` : ""}
      </article>`;
    }).join("");
  }

  // ---------- Attendance ----------

  function takeAttendance() {
    if (!roster.length) return toast("There are no students in this class yet.", "error");
    const present = {};
    const absent = {};
    roster.forEach((r) => { (r.online ? present : absent)[r.id] = r.name; });
    write(() => push(ref(db, `attendance/${classId}`), { takenAt: Date.now(), className, present, absent }),
      `Attendance saved: ${Object.keys(present).length} of ${roster.length} present`);
  }

  function attendanceRecords() {
    return Object.entries(attendance).map(([id, r]) => ({ id, ...r })).sort((a, b) => (b.takenAt || 0) - (a.takenAt || 0));
  }

  function renderAttendance() {
    const records = attendanceRecords();
    el("eg-attend-csv").disabled = !records.length;
    el("eg-attend-list").innerHTML = records.length ? records.map((r) => {
      const present = Object.values(r.present || {});
      const absent = Object.values(r.absent || {});
      return `<details class="eg-attend">
        <summary><strong>${esc(dayText(r.takenAt))} · ${timeText(r.takenAt)}</strong><span>${present.length} present · ${absent.length} absent</span>
          <button class="btn icon" type="button" data-del-attend="${esc(r.id)}" title="Delete"><svg class="ico"><use href="#i-trash"/></svg></button></summary>
        <div class="eg-attend-cols">
          <div><h5>Present</h5>${present.map((n) => `<span class="eg-name ok">${esc(n)}</span>`).join("") || '<span class="eg-small">Nobody</span>'}</div>
          <div><h5>Absent</h5>${absent.map((n) => `<span class="eg-name">${esc(n)}</span>`).join("") || '<span class="eg-small">Nobody</span>'}</div>
        </div>
      </details>`;
    }).join("") : '<p class="eg-small">No attendance taken yet. A student counts as present when their extension is online.</p>';
  }

  // ---------- Events ----------

  el("eg-timer-setup").addEventListener("click", (event) => {
    const preset = event.target.closest("[data-minutes]");
    if (preset) startTimer(preset.dataset.minutes);
  });
  el("eg-timer-start").addEventListener("click", () => startTimer(el("eg-timer-minutes").value));
  el("eg-timer-stop").addEventListener("click", () => write(() => remove(boardRef("timer")), "Timer stopped"));
  el("eg-timer-add").addEventListener("click", () => {
    const endsAt = Math.max(Date.now(), board.timer?.endsAt || 0) + 60000;
    write(() => update(boardRef("timer"), { endsAt }));
  });

  el("eg-announce-btn").addEventListener("click", async () => {
    const text = el("eg-announce-text").value.trim().slice(0, 500);
    if (!text) return toast("Write the announcement first.", "error");
    if (await write(() => push(boardRef("announcements"), { text, at: Date.now() }), "Announcement posted")) el("eg-announce-text").value = "";
  });

  el("eg-check-btn").addEventListener("click", () => startPoll("check", el("eg-check-q").value.trim() || el("eg-check-q").placeholder, CHECK_OPTIONS));
  el("eg-poll-btn").addEventListener("click", async () => {
    const options = Array.from(new Set(el("eg-poll-options").value.split("\n").map((o) => o.trim().slice(0, 100)).filter(Boolean))).slice(0, 8);
    if (await startPoll("choice", el("eg-poll-q").value, options)) {
      el("eg-poll-q").value = "";
      el("eg-poll-options").value = "";
    }
  });
  el("eg-ticket-btn").addEventListener("click", () => startPoll("ticket", el("eg-ticket-q").value.trim() || el("eg-ticket-q").placeholder));

  el("eg-link-btn").addEventListener("click", async () => {
    const url = normalizeLink(el("eg-link-url").value);
    if (!url) return toast("Enter a valid web address.", "error");
    const title = el("eg-link-title").value.trim().slice(0, 80);
    if (await write(() => push(boardRef("links"), { url, title, at: Date.now() }), "Link shared")) {
      el("eg-link-url").value = "";
      el("eg-link-title").value = "";
    }
  });

  el("eg-attend-btn").addEventListener("click", takeAttendance);
  el("eg-attend-csv").addEventListener("click", () => {
    const rows = [["Date", "Time", "Class", "Student", "Status"]];
    attendanceRecords().forEach((r) => {
      const date = new Date(r.takenAt);
      Object.values(r.present || {}).forEach((n) => rows.push([date.toLocaleDateString(), date.toLocaleTimeString(), r.className || className, n, "Present"]));
      Object.values(r.absent || {}).forEach((n) => rows.push([date.toLocaleDateString(), date.toLocaleTimeString(), r.className || className, n, "Absent"]));
    });
    downloadCsv(`attendance-${className.replace(/\W+/g, "-").toLowerCase()}.csv`, rows);
  });

  root.addEventListener("click", (event) => {
    const t = event.target.closest("button");
    if (!t) return;
    const d = t.dataset;
    if (d.delAnnounce) write(() => remove(boardRef(`announcements/${d.delAnnounce}`)));
    if (d.delLink) write(() => remove(boardRef(`links/${d.delLink}`)));
    if (d.togglePoll) write(() => update(boardRef(`polls/${d.togglePoll}`), { open: !board.polls?.[d.togglePoll]?.open }));
    if (d.delPoll && confirm("Delete this and all its answers?")) {
      write(async () => {
        await remove(ref(db, `pollResponses/${classId}/${d.delPoll}`));
        await remove(boardRef(`polls/${d.delPoll}`));
      });
    }
    if (d.expand) {
      expanded.has(d.expand) ? expanded.delete(d.expand) : expanded.add(d.expand);
      renderResults();
    }
    if (d.csv) {
      const poll = board.polls?.[d.csv];
      const rows = [["Student", "Answer", "Time"]];
      Object.entries(responses[d.csv] || {}).forEach(([sid, r]) => rows.push([nameOf(sid, r?.name), r?.answer || "", new Date(r?.at || 0).toLocaleString()]));
      downloadCsv(`exit-ticket-${String(poll?.question || "answers").replace(/\W+/g, "-").toLowerCase().slice(0, 40)}.csv`, rows);
    }
    if (d.delAttend) {
      event.preventDefault();
      if (confirm("Delete this attendance record?")) write(() => remove(ref(db, `attendance/${classId}/${d.delAttend}`)));
    }
  });

  setInterval(() => { if (classId && board.timer) renderTimer(); }, 1000);

  return { setClass, setRoster };
}
