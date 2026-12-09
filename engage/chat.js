// Teacher side of the private student–teacher chat, plus kudos and private notes.
import { ref, get, set, update, remove, push, onValue, query, orderByKey, limitToLast, esc, timeText, dayText, agoText, avatar } from "./shared.js";
import { emoji } from "../ab-emoji.js";

const QUICK_REPLIES = ["On my way!", "Keep going, you've got this.", "Check the instructions on the board.", "Great question. Let's talk after class."];
const MESSAGE_LIMIT = 200;

export function createChat({ db, root, toast, askText, navBadge, isVisible }) {
  root.innerHTML = `
    <div class="page-head">
      <div>
        <p class="eyebrow">Engage</p>
        <h1>Chat</h1>
      </div>
      <div class="page-head-actions">
        <label class="eg-switch-row" title="When off, students can read but not send">
          <span>Students can message you</span>
          <span class="switch"><input id="eg-chat-enabled" type="checkbox"><span class="slider"></span></span>
        </label>
      </div>
    </div>
    <p class="eg-district-off">Your district has turned student chat off. Students can read past messages but can't send new ones.</p>
    <section class="card empty-hero eg-none hidden" data-eg-none>
      <h3>Open one class to chat</h3>
      <p>Chat works one class at a time. Switch to a single class from the class picker.</p>
    </section>
    <div class="eg-chat card" data-eg-body>
      <aside class="eg-chat-list">
        <label class="search-field"><svg class="ico"><use href="#i-search"/></svg><input id="eg-chat-search" type="text" placeholder="Search students"></label>
        <div id="eg-convos" class="eg-convos"></div>
      </aside>
      <section class="eg-chat-main">
        <div id="eg-chat-placeholder" class="eg-chat-placeholder">
          <div class="empty-ico"><svg class="ico"><use href="#i-message"/></svg></div>
          <h3>Pick a student</h3>
          <p>Messages are private between you and the student. Students reply from the Class app in their extension on Chromebook, Mac or Windows.</p>
        </div>
        <div id="eg-chat-thread" class="eg-chat-thread hidden">
          <header class="eg-chat-head">
            <div id="eg-chat-who" class="eg-chat-who"></div>
            <div class="eg-chat-actions">
              <button id="eg-kudos-btn" class="btn" type="button">${emoji("star")} Give kudos</button>
              <button id="eg-clear-btn" class="btn icon" type="button" title="Clear conversation"><svg class="ico"><use href="#i-trash"/></svg></button>
            </div>
          </header>
          <div id="eg-messages" class="eg-messages"></div>
          <div id="eg-quick" class="eg-quick">${QUICK_REPLIES.map((r) => `<button type="button" class="eg-chip" data-reply="${esc(r)}">${esc(r)}</button>`).join("")}</div>
          <form id="eg-composer" class="eg-composer">
            <textarea id="eg-composer-input" rows="1" maxlength="1000" placeholder="Write a message"></textarea>
            <button class="btn primary" type="submit">Send</button>
          </form>
        </div>
      </section>
      <aside id="eg-chat-side" class="eg-chat-side hidden">
        <h4>Private notes</h4>
        <textarea id="eg-notes" placeholder="Only you can see these. Saved automatically."></textarea>
        <span id="eg-notes-status" class="eg-small"></span>
        <h4>Kudos</h4>
        <p id="eg-kudos-total" class="eg-kudos-total">${emoji("star")} <span>0</span></p>
        <p class="eg-small">Kudos show up in the student's chat with a notification.</p>
      </aside>
    </div>`;

  const el = (id) => root.querySelector(`#${id}`);
  let classId = "";
  let roster = [];
  let teacherName = "Your teacher";
  let chatEnabled = true;
  let metas = {};
  let metasReady = false;
  let selected = "";
  let messages = [];
  let stopMeta = null;
  let stopMessages = null;
  let listSig = "";
  let notesTimer = null;
  let notesFor = "";
  const announced = new Map();

  // ---------- Data ----------

  function setClass(nextId) {
    if (nextId === classId) return;
    classId = nextId || "";
    stopMeta?.();
    stopMeta = null;
    metas = {};
    metasReady = false;
    announced.clear();
    select("");
    listSig = "";
    if (!classId) return renderList();
    stopMeta = onValue(ref(db, `chatMeta/${classId}`), (snap) => {
      metas = snap.val() || {};
      announceNew();
      metasReady = true;
      renderList();
      if (selected) renderWho();
      renderNavBadge();
    }, () => {});
  }

  function setRoster(nextRoster, classroom) {
    const single = Array.isArray(nextRoster);
    root.querySelector("[data-eg-none]").classList.toggle("hidden", single);
    root.querySelector("[data-eg-body]").classList.toggle("hidden", !single);
    roster = single ? nextRoster : [];
    teacherName = classroom?.teacherName || teacherName;
    chatEnabled = classroom?.settings?.chatEnabled !== false;
    el("eg-chat-enabled").checked = chatEnabled;
    renderList();
    if (selected) renderWho();
  }

  function select(studentId) {
    if (studentId === selected) return;
    selected = studentId;
    stopMessages?.();
    stopMessages = null;
    messages = [];
    saveNotesNow();
    el("eg-chat-placeholder").classList.toggle("hidden", Boolean(studentId));
    el("eg-chat-thread").classList.toggle("hidden", !studentId);
    el("eg-chat-side").classList.toggle("hidden", !studentId);
    listSig = "";
    renderList();
    if (!studentId || !classId) return;
    renderWho();
    el("eg-messages").innerHTML = '<p class="eg-small eg-center">Loading…</p>';
    stopMessages = onValue(query(ref(db, `chatMessages/${classId}/${studentId}`), orderByKey(), limitToLast(MESSAGE_LIMIT)), (snap) => {
      messages = Object.entries(snap.val() || {}).map(([id, m]) => ({ id, ...m })).sort((a, b) => (a.at || 0) - (b.at || 0));
      renderMessages();
      markRead();
    }, () => {
      el("eg-messages").innerHTML = '<p class="eg-small eg-center">Couldn\'t load this conversation.</p>';
    });
    loadNotes(studentId);
    setTimeout(() => el("eg-composer-input").focus(), 0);
  }

  function unread(meta) {
    return (Number(meta?.lastStudentAt) || 0) > (Number(meta?.teacherReadAt) || 0);
  }

  function markRead() {
    if (!selected || !classId || !isVisible()) return;
    if (!unread(metas[selected])) return;
    update(ref(db, `chatMeta/${classId}/${selected}`), { teacherReadAt: Date.now() }).catch(() => {});
  }

  // A toast for each new student message that isn't already on screen.
  function announceNew() {
    for (const [sid, meta] of Object.entries(metas)) {
      const at = Number(meta?.lastStudentAt) || 0;
      const seen = announced.get(sid) || 0;
      announced.set(sid, Math.max(seen, at));
      if (!metasReady || at <= seen || !unread(meta)) continue;
      if (sid === selected && isVisible()) continue;
      const name = roster.find((r) => r.id === sid)?.name || "A student";
      toast(`${name}: ${String(meta.lastText || "").slice(0, 80)}`, "info", { icon: "chat" });
    }
  }

  async function sendText(text, kind) {
    if (!selected || !classId) return;
    const clean = String(text || "").trim().slice(0, 1000);
    if (!clean) return;
    const at = Date.now();
    const message = { text: clean, from: "teacher", at, name: teacherName };
    if (kind) message.kind = kind;
    const metaPatch = { lastAt: at, lastText: clean.slice(0, 120), lastKind: kind || null, lastFrom: "teacher", lastTeacherAt: at, teacherReadAt: at };
    if (kind === "kudos") metaPatch.kudos = (Number(metas[selected]?.kudos) || 0) + 1;
    try {
      await push(ref(db, `chatMessages/${classId}/${selected}`), message);
      await update(ref(db, `chatMeta/${classId}/${selected}`), metaPatch);
      return true;
    } catch {
      toast("Couldn't send that message.", "error");
      return false;
    }
  }

  async function loadNotes(studentId) {
    notesFor = studentId;
    el("eg-notes").value = "";
    el("eg-notes-status").textContent = "";
    try {
      const snap = await get(ref(db, `teacherNotes/${classId}/${studentId}`));
      if (notesFor === studentId) el("eg-notes").value = snap.val()?.text || "";
    } catch {
      el("eg-notes-status").textContent = "Couldn't load notes.";
    }
  }

  function saveNotesNow() {
    if (!notesTimer || !notesFor || !classId) return;
    clearTimeout(notesTimer);
    notesTimer = null;
    const text = el("eg-notes").value.slice(0, 5000);
    set(ref(db, `teacherNotes/${classId}/${notesFor}`), text ? { text, updatedAt: Date.now() } : null)
      .then(() => { el("eg-notes-status").textContent = "Saved"; })
      .catch(() => { el("eg-notes-status").textContent = "Couldn't save."; });
  }

  // ---------- Rendering ----------

  function renderNavBadge() {
    const count = Object.entries(metas).filter(([sid, m]) => unread(m) && !(sid === selected && isVisible())).length;
    navBadge.textContent = String(count);
    navBadge.classList.toggle("hidden", !count);
  }

  function renderList() {
    const term = el("eg-chat-search").value.trim().toLowerCase();
    const people = roster
      .filter((r) => !term || r.name.toLowerCase().includes(term))
      .map((r) => ({ ...r, meta: metas[r.id] || {} }))
      .sort((a, b) => (Number(unread(b.meta)) - Number(unread(a.meta))) || ((b.meta.lastAt || 0) - (a.meta.lastAt || 0)) || a.name.localeCompare(b.name));
    const sig = JSON.stringify([term, selected, people.map((p) => [p.id, p.name, p.online, p.meta.lastAt, p.meta.teacherReadAt, p.meta.lastText])]);
    if (sig === listSig) return;
    listSig = sig;
    el("eg-convos").innerHTML = people.length ? people.map((p) => {
      const last = p.meta.lastText ? `${p.meta.lastFrom === "teacher" ? "You: " : ""}${p.meta.lastText}` : (p.online ? "Online" : "Offline");
      const lastIcon = p.meta.lastKind === "kudos" ? emoji("star") : "";
      return `<button type="button" class="eg-convo${p.id === selected ? " active" : ""}${unread(p.meta) ? " unread" : ""}" data-sid="${esc(p.id)}">
        <span class="eg-avatar-wrap">${avatar(p.name, p.id)}<span class="eg-presence${p.online ? " on" : ""}"></span></span>
        <span class="eg-convo-text"><strong>${esc(p.name)}</strong><span>${lastIcon}${esc(last)}</span></span>
        <span class="eg-convo-meta">${p.meta.lastAt ? esc(agoText(p.meta.lastAt)) : ""}${unread(p.meta) ? '<i class="eg-dot"></i>' : ""}</span>
      </button>`;
    }).join("") : `<p class="eg-small eg-center">${roster.length ? "No match." : "No students in this class yet."}</p>`;
    renderNavBadge();
  }

  function renderWho() {
    const person = roster.find((r) => r.id === selected) || { name: "Student", online: false };
    el("eg-chat-who").innerHTML = `${avatar(person.name, selected)}<div><strong>${esc(person.name)}</strong><span>${person.online ? "Online now" : "Offline · they'll see it next time they're on"}</span></div>`;
    el("eg-kudos-total").querySelector("span").textContent = String(Number(metas[selected]?.kudos) || 0);
  }

  function renderMessages() {
    const box = el("eg-messages");
    renderWho();
    if (!messages.length) {
      box.innerHTML = '<p class="eg-small eg-center">No messages yet. Say hello, or send kudos for good work.</p>';
      return;
    }
    let lastDay = "";
    box.innerHTML = messages.map((m) => {
      const day = dayText(m.at);
      const sep = day !== lastDay ? `<div class="eg-day">${esc(day)}</div>` : "";
      lastDay = day;
      if (m.kind === "kudos") return `${sep}<div class="eg-msg kudos">${emoji("star")} Kudos: ${esc(m.text)}<time>${timeText(m.at)}</time></div>`;
      return `${sep}<div class="eg-msg ${m.from === "teacher" ? "mine" : "theirs"}">${esc(m.text)}<time>${timeText(m.at)}</time></div>`;
    }).join("");
    box.scrollTop = box.scrollHeight;
  }

  // ---------- Events ----------

  el("eg-convos").addEventListener("click", (event) => {
    const item = event.target.closest("[data-sid]");
    if (item) select(item.dataset.sid);
  });
  el("eg-chat-search").addEventListener("input", renderList);
  el("eg-composer").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = el("eg-composer-input");
    if (await sendText(input.value)) input.value = "";
  });
  el("eg-composer-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      el("eg-composer").requestSubmit();
    }
  });
  el("eg-quick").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-reply]");
    if (chip) sendText(chip.dataset.reply);
  });
  el("eg-kudos-btn").addEventListener("click", async () => {
    const reason = await askText({ title: "Give kudos", help: "The student sees this in their Class app with a notification.", placeholder: "Great focus today!", okLabel: "Send kudos", initial: "Great focus today!" });
    if (reason && await sendText(reason, "kudos")) toast("Kudos sent", "success", { icon: "star" });
  });
  el("eg-clear-btn").addEventListener("click", async () => {
    if (!selected || !confirm("Clear this whole conversation for you and the student? This can't be undone.")) return;
    try {
      await remove(ref(db, `chatMessages/${classId}/${selected}`));
      await set(ref(db, `chatMeta/${classId}/${selected}`), { teacherReadAt: Date.now(), kudos: Number(metas[selected]?.kudos) || 0 });
      toast("Conversation cleared", "success");
    } catch {
      toast("Couldn't clear the conversation.", "error");
    }
  });
  el("eg-chat-enabled").addEventListener("change", async (event) => {
    if (!classId) return;
    const on = event.target.checked;
    try {
      await update(ref(db, `classrooms/${classId}/settings`), { chatEnabled: on });
      toast(on ? "Students can message you" : "Student messages turned off", "success");
    } catch {
      event.target.checked = !on;
      toast("Couldn't change the chat setting.", "error");
    }
  });
  el("eg-notes").addEventListener("input", () => {
    el("eg-notes-status").textContent = "Saving…";
    clearTimeout(notesTimer);
    notesTimer = setTimeout(() => { notesTimer = 1; saveNotesNow(); }, 700);
  });
  el("eg-notes").addEventListener("blur", saveNotesNow);

  return {
    setClass,
    setRoster,
    open(studentId) { select(studentId); },
    onShow() { markRead(); renderNavBadge(); }
  };
}
