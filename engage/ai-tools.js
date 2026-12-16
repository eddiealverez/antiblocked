// AI Tools: the teacher's AI helpers (lesson builder, quiz maker, rubrics, feedback,
// leveling, family emails, class insights, an assistant chat…) and AI security
// (what the extension caught students doing with AI in the open class).
//
// The AI runs on the server (/api/teacher-ai). Student work is scrubbed there of
// emails, phone numbers and ID numbers; Class insights sends students as S1, S2…
// and the names are put back here, on the teacher's own screen.
//
// aiAlerts/{classId}/{id}   { studentId, name, kind, domain, detail, chars, at }  written by the extension
import { ref, set, remove, onValue, query, limitToLast, esc, agoText, avatar } from "./shared.js";
import { AI_GROUPS, AI_TOOLS, AI_TOOL_BY_ID } from "./ai-tool-catalog.js";

const ICONS = {
  slides: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  choice: '<circle cx="6" cy="7" r="2"/><circle cx="6" cy="17" r="2"/><path d="M11 7h9M11 17h9"/>',
  door: '<path d="M5 21V4a1 1 0 0 1 1-1h9l4 3v15"/><path d="M3 21h18M14 12h.01"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
  message: '<path d="M4 5h16v11H8l-4 4z"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9zM9 12h6M9 16h4"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>',
  pencil: '<path d="M4 20l4-1L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4z"/><path d="M14 7l3 3"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  students: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  users: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/><path d="M4 11h.01M20 11h.01"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  megaphone: '<path d="M4 10v4h3l8 4V6L7 10z"/><path d="M18 9a4 4 0 0 1 0 6"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  paste: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9z"/>',
  frame: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="8" y="9" width="8" height="6" rx="1"/>'
};
const icon = (name, cls = "ai-ico") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.sparkle}</svg>`;

export const AI_ALERT_KINDS = {
  "ai-site": { label: "Tried an AI site", icon: "sparkle" },
  "google-ai": { label: "Tried Google AI", icon: "sparkle" },
  "ai-frame": { label: "AI inside another page", icon: "frame" },
  paste: { label: "Pasted a big block of text", icon: "paste" }
};

const SLIDE_LABEL = { content: "Info", choice: "Multiple choice", text: "Written answer", number: "Number" };
const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const today = () => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------- Markdown

function inline(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
}

/** A small, safe Markdown renderer: everything is escaped first. */
export function markdownHtml(source) {
  const lines = String(source || "").replace(/\r/g, "").split("\n");
  const out = [];
  let list = null;
  let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.tag}>`); list = null; } };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { flushPara(); flushList(); continue; }
    const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      flushPara(); flushList();
      const level = Math.min(4, heading[1].length + 1);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) { flushPara(); flushList(); out.push("<hr>"); continue; }
    if (trimmed.startsWith("|") && lines[i + 1] && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      flushPara(); flushList();
      const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(trimmed);
      i += 1;
      const rows = [];
      while (lines[i + 1] && lines[i + 1].trim().startsWith("|")) { i += 1; rows.push(cells(lines[i])); }
      out.push(`<div class="ai-table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, j) => `<td>${inline(r[j] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    const bullet = trimmed.match(/^[-*•]\s+(.*)$/);
    const numbered = trimmed.match(/^\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      flushPara();
      const tag = bullet ? "ul" : "ol";
      if (list && list.tag !== tag) flushList();
      list ||= { tag, items: [] };
      list.items.push((bullet || numbered)[1]);
      continue;
    }
    if (list && /^\s{2,}/.test(line)) { list.items[list.items.length - 1] += ` ${trimmed}`; continue; }
    flushList();
    para.push(trimmed);
  }
  flushPara(); flushList();
  return out.join("");
}

// ---------------------------------------------------------------- Page

export function createAiTools({ db, root, toast, getUid, getIdToken, apiBase = "", openTab }) {
  let view = "tools";
  let toolId = "";
  let filter = "";
  let classId = "";
  let roster = null;
  let classroom = null;
  let alerts = [];
  let stopAlerts = null;
  let busy = false;
  let result = null; // { toolId, text?, lesson?, removed, names? }
  let chat = [];
  const formValues = {};

  root.innerHTML = `
    <div class="page-head">
      <div>
        <p class="eyebrow">Engage</p>
        <h1>AI Tools</h1>
      </div>
      <div class="seg ai-seg" role="tablist" aria-label="AI Tools">
        <button class="seg-btn active" type="button" data-ai-view="tools">Teacher tools</button>
        <button class="seg-btn" type="button" data-ai-view="security">AI security <span class="nav-badge hidden" data-ai-alert-count></span></button>
      </div>
    </div>
    <div data-ai-body></div>`;
  const body = root.querySelector("[data-ai-body]");
  const alertBadge = root.querySelector("[data-ai-alert-count]");

  // ---------- Tools view

  function catalogHtml() {
    const q = filter.trim().toLowerCase();
    const matches = AI_TOOLS.filter((t) => !q || `${t.name} ${t.blurb}`.toLowerCase().includes(q));
    const groups = AI_GROUPS.map((g) => ({ ...g, tools: matches.filter((t) => t.group === g.id) })).filter((g) => g.tools.length);
    return `
      <label class="ai-search">${icon("search", "ai-search-ico")}<input type="search" data-ai-filter placeholder="Find a tool" value="${esc(filter)}"></label>
      ${groups.length ? groups.map((g) => `
        <div class="ai-group">
          <span class="ai-group-label">${esc(g.label)}</span>
          ${g.tools.map((t) => `
            <button type="button" class="ai-tool-btn${t.id === toolId ? " active" : ""}" data-ai-tool="${t.id}">
              <span class="ai-tool-ico">${icon(t.icon)}</span>
              <span><strong>${esc(t.name)}</strong><small>${esc(t.blurb)}</small></span>
            </button>`).join("")}
        </div>`).join("") : '<p class="ai-muted">No tools match.</p>'}`;
  }

  function welcomeHtml() {
    const featured = ["lesson", "quiz", "feedback", "level", "rubric", "email"].map((id) => AI_TOOL_BY_ID[id]);
    return `
      <section class="card ai-welcome">
        <span class="ai-hero-ico">${icon("sparkle")}</span>
        <h2>Your AI teaching assistant</h2>
        <p>Build lessons and quizzes you can present right away, give feedback faster, level texts, write to families and see how your class is doing.</p>
        <div class="ai-featured">${featured.map((t) => `<button type="button" class="ai-feature" data-ai-tool="${t.id}">${icon(t.icon)}<strong>${esc(t.name)}</strong><small>${esc(t.blurb)}</small></button>`).join("")}</div>
        <ul class="ai-privacy">
          <li>${icon("lock")}<span>Emails, phone numbers and ID numbers are removed from student work before it's sent.</span></li>
          <li>${icon("shield")}<span>Class insights never sends student names; they're filled back in on your screen.</span></li>
          <li>${icon("sparkle")}<span>AI can be wrong. Read everything before you use it with students.</span></li>
        </ul>
      </section>`;
  }

  function fieldHtml(tool, field) {
    const id = `ai-f-${tool.id}-${field.key}`;
    const value = formValues[tool.id]?.[field.key] ?? field.value ?? "";
    const label = `<label class="ai-label" for="${id}">${esc(field.label)}${field.required ? "" : ""}</label>`;
    if (field.type === "select") {
      return `<div class="ai-field ai-field-narrow">${label}<select id="${id}" class="eg-input" data-ai-field="${field.key}">${field.options.map((o) => `<option${String(o) === String(value) ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></div>`;
    }
    if (field.type === "textarea") {
      return `<div class="ai-field ai-field-wide">${label}<textarea id="${id}" class="eg-input" rows="${field.rows || 4}" maxlength="${field.max || 2000}" data-ai-field="${field.key}" placeholder="${esc(field.placeholder || "")}">${esc(value)}</textarea>${field.studentData ? `<small class="ai-hint">${icon("lock", "ai-hint-ico")}Contact details and ID numbers are removed before sending.</small>` : ""}</div>`;
    }
    return `<div class="ai-field ${field.key === "topic" ? "ai-field-wide" : "ai-field-text"}">${label}<input id="${id}" class="eg-input" type="text" maxlength="${field.max || 200}" data-ai-field="${field.key}" placeholder="${esc(field.placeholder || "")}" value="${esc(value)}"></div>`;
  }

  function toolPanelHtml(tool) {
    if (tool.chat) return chatPanelHtml(tool);
    const needsClass = tool.needsClass && !classroom;
    return `
      <section class="card ai-panel">
        <div class="ai-panel-head">
          <span class="ai-tool-ico big">${icon(tool.icon)}</span>
          <div><h2>${esc(tool.name)}</h2><p>${esc(tool.blurb)}</p></div>
        </div>
        ${needsClass ? '<p class="ai-note">Open one class from the class picker to use this tool.</p>' : `
        <form class="ai-form" data-ai-form>
          ${tool.fields.map((f) => fieldHtml(tool, f)).join("")}
          ${tool.id === "insights" ? `<p class="ai-hint wide">${icon("lock", "ai-hint-ico")}Sends ${roster?.length || 0} students as S1, S2… with their current site, blocked tries and AI alerts. No names.</p>` : ""}
          <div class="ai-form-foot">
            <button class="btn primary" type="submit" ${busy ? "disabled" : ""}>${busy ? '<span class="ai-spin"></span>Working…' : `${icon("sparkle", "ai-btn-ico")}Generate`}</button>
          </div>
        </form>`}
      </section>
      <div data-ai-result>${result?.toolId === tool.id ? resultHtml(tool) : ""}</div>`;
  }

  function withNames(text) {
    if (!result?.names) return text;
    return String(text).replace(/\bS(\d{1,3})\b/g, (m, n) => result.names[Number(n) - 1] || m);
  }

  function resultHtml(tool) {
    if (!result) return "";
    const note = result.removed ? `<span class="ai-chip">${icon("lock", "ai-chip-ico")}${result.removed} contact detail${result.removed === 1 ? "" : "s"} removed before sending</span>` : "";
    if (result.lesson) {
      const slides = result.lesson.slides;
      return `
        <section class="card ai-result">
          <div class="ai-result-head">
            <div><span class="ai-eyebrow">Lesson draft</span><h3>${esc(result.lesson.title)}</h3><span class="ai-muted">${slides.length} slides · ${slides.filter((s) => s.type !== "content").length} questions</span></div>
            <div class="eg-row">${note}
              <button class="btn" type="button" data-ai-act="regen">Try again</button>
              <button class="btn primary" type="button" data-ai-act="save-lesson">Save to Lessons</button>
            </div>
          </div>
          <label class="ai-label" for="ai-lesson-title">Title</label>
          <input id="ai-lesson-title" class="eg-input" maxlength="120" value="${esc(result.lesson.title)}" data-ai-lesson-title>
          <ol class="ai-slides">
            ${slides.map((s) => `
              <li class="ai-slide">
                <span class="ai-slide-kind">${esc(SLIDE_LABEL[s.type] || "Slide")}</span>
                <strong>${esc(s.prompt)}</strong>
                ${s.details ? `<p>${esc(s.details)}</p>` : ""}
                ${s.options ? `<ul class="ai-options">${s.options.map((o, i) => `<li class="${i === s.correct ? "correct" : ""}"><b>${String.fromCharCode(65 + i)}</b>${esc(o)}${i === s.correct ? " ✓" : ""}</li>`).join("")}</ul>` : ""}
                ${s.type === "number" && s.correct !== undefined ? `<p class="ai-answer">Answer: ${esc(s.correct)}</p>` : ""}
              </li>`).join("")}
          </ol>
        </section>`;
    }
    return `
      <section class="card ai-result">
        <div class="ai-result-head">
          <div><span class="ai-eyebrow">${esc(tool.name)}</span></div>
          <div class="eg-row">${note}
            <button class="btn" type="button" data-ai-act="regen">Try again</button>
            <button class="btn" type="button" data-ai-act="download">${icon("download", "ai-btn-ico")}Download</button>
            <button class="btn primary" type="button" data-ai-act="copy">${icon("copy", "ai-btn-ico")}Copy</button>
          </div>
        </div>
        <div class="ai-md">${markdownHtml(withNames(result.text))}</div>
      </section>`;
  }

  function chatPanelHtml(tool) {
    return `
      <section class="card ai-panel ai-chat">
        <div class="ai-panel-head">
          <span class="ai-tool-ico big">${icon(tool.icon)}</span>
          <div><h2>${esc(tool.name)}</h2><p>${esc(tool.blurb)}</p></div>
          ${chat.length ? '<button class="btn eg-push" type="button" data-ai-act="new-chat">New chat</button>' : ""}
        </div>
        <div class="ai-chat-log" data-ai-chat-log>
          ${chat.length ? chat.map((m) => `<div class="ai-msg ${m.role}">${m.role === "assistant" ? markdownHtml(m.text) : `<p>${esc(m.text)}</p>`}</div>`).join("") : `
            <div class="ai-chat-empty">
              <p>Ask anything about teaching. A few ideas:</p>
              ${["Give me 5 quick brain breaks for 7th graders", "How do I explain photosynthesis to a struggling reader?", "Help me word a kind reminder about phones in class", "Ideas to get quiet students talking in discussions"].map((q) => `<button type="button" class="eg-chip" data-ai-ask="${esc(q)}">${esc(q)}</button>`).join("")}
            </div>`}
          ${busy ? '<div class="ai-msg assistant"><span class="ai-spin dark"></span></div>' : ""}
        </div>
        <form class="ai-chat-form" data-ai-chat-form>
          <textarea class="eg-input" rows="2" maxlength="4000" data-ai-chat-input placeholder="Ask the teaching assistant…"></textarea>
          <button class="btn primary" type="submit" ${busy ? "disabled" : ""}>Send</button>
        </form>
        <p class="ai-hint">${icon("lock", "ai-hint-ico")}Contact details and ID numbers are removed before sending. Leave out student names.</p>
      </section>`;
  }

  // ---------- Security view

  function alertsToday() {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    return alerts.filter((a) => Number(a.at) >= start.getTime());
  }

  function securityHtml() {
    if (!classId) {
      return `<section class="card empty-hero"><h3>Open one class to see AI security</h3><p>Switch to a single class from the class picker.</p></section>`;
    }
    const todays = alertsToday();
    const flagged = new Set(todays.map((a) => a.studentId));
    const count = (kinds) => todays.filter((a) => kinds.includes(a.kind)).length;
    const blocked = (classroom?.settings?.blockedCategories || []).includes("ai-tools");
    return `
      <div class="ai-stats">
        <div class="card ai-stat"><span>AI alerts today</span><strong>${todays.length}</strong></div>
        <div class="card ai-stat"><span>Students flagged</span><strong>${flagged.size}</strong></div>
        <div class="card ai-stat"><span>AI sites tried</span><strong>${count(["ai-site", "google-ai", "ai-frame"])}</strong></div>
        <div class="card ai-stat"><span>Big pastes</span><strong>${count(["paste"])}</strong></div>
      </div>
      <div class="ai-sec-grid">
        <section class="card ai-alerts">
          <div class="ai-result-head">
            <div><h3>Alerts in this class</h3><span class="ai-muted">The newest first. Students aren't told about alerts.</span></div>
            ${alerts.length ? '<button class="btn" type="button" data-ai-act="clear-alerts">Clear all</button>' : ""}
          </div>
          ${alerts.length ? `<ul class="ai-alert-list">${alerts.slice(0, 150).map((a) => {
            const kind = AI_ALERT_KINDS[a.kind] || AI_ALERT_KINDS["ai-site"];
            const name = studentName(a.studentId) || a.name || "Student";
            return `<li class="ai-alert ${esc(a.kind)}">
              ${avatar(name, a.studentId)}
              <div><strong>${esc(name)}</strong><span>${esc(kind.label)}${a.domain ? ` · ${esc(a.domain)}` : ""}${a.chars ? ` · ${Number(a.chars).toLocaleString()} characters` : ""}</span>${a.detail ? `<small>${esc(a.detail)}</small>` : ""}</div>
              <time title="${esc(new Date(Number(a.at)).toLocaleString())}">${esc(agoText(Number(a.at)))}</time>
            </li>`;
          }).join("")}</ul>` : '<p class="ai-note">No AI alerts yet. When a student tries an AI site or pastes a big block of text into a doc, it shows up here and on their screen.</p>'}
        </section>
        <section class="card ai-protect">
          <h3>What's protecting this class</h3>
          <ul>
            <li class="${blocked ? "on" : "off"}">${icon(blocked ? "shield" : "lock")}<div><strong>AI sites ${blocked ? "blocked" : "not blocked"}</strong><span>${blocked ? "ChatGPT, Gemini, Claude, homework solvers, paraphrasers and 100+ more." : "Turn on the AI tools category in Advanced Blocking to block them."}</span></div>${blocked ? "" : '<button class="btn small" type="button" data-ai-act="open-blocking">Open</button>'}</li>
            <li class="on">${icon("frame")}<div><strong>AI inside other pages</strong><span>Blocked AI chatbots embedded in other sites are swapped for a notice.</span></div></li>
            <li class="on">${icon("sparkle")}<div><strong>Google AI</strong><span>AI Overviews, AI Mode, Lens and Gemini stay off in Google.</span></div></li>
            <li class="on">${icon("paste")}<div><strong>Paste alerts</strong><span>Big pastes into Docs, Forms and other writing boxes are flagged. What was pasted is never read.</span></div></li>
          </ul>
          <p class="ai-muted">District admins can change alerts in District Settings.</p>
        </section>
      </div>`;
  }

  function studentName(id) {
    return roster?.find((s) => s.id === id)?.name || classroom?.students?.[id]?.displayName || "";
  }

  // ---------- Render

  function renderBadge() {
    const todays = classId ? alertsToday().length : 0;
    alertBadge.textContent = todays ? String(todays) : "";
    alertBadge.classList.toggle("hidden", !todays);
    const nav = document.getElementById("nav-ai-badge");
    if (nav) { nav.textContent = alertBadge.textContent; nav.classList.toggle("hidden", !todays); }
  }

  // Live updates redraw only the security view, so nothing typed in a tool form is lost.
  function renderLive() {
    renderBadge();
    if (view === "security") body.innerHTML = securityHtml();
  }

  function render() {
    root.querySelectorAll("[data-ai-view]").forEach((b) => b.classList.toggle("active", b.dataset.aiView === view));
    renderBadge();
    if (view === "security") {
      body.innerHTML = securityHtml();
      return;
    }
    const tool = AI_TOOL_BY_ID[toolId];
    const scroll = body.querySelector(".ai-catalog")?.scrollTop || 0;
    body.innerHTML = `
      <div class="ai-layout">
        <aside class="card ai-catalog">${catalogHtml()}</aside>
        <div class="ai-work">${tool ? toolPanelHtml(tool) : welcomeHtml()}</div>
      </div>`;
    const catalog = body.querySelector(".ai-catalog");
    if (catalog) catalog.scrollTop = scroll;
    const log = body.querySelector("[data-ai-chat-log]");
    if (log) log.scrollTop = log.scrollHeight;
  }

  function renderCatalogOnly() {
    const catalog = body.querySelector(".ai-catalog");
    if (!catalog) return render();
    const input = catalog.querySelector("[data-ai-filter]");
    const at = input?.selectionStart;
    catalog.innerHTML = catalogHtml();
    const next = catalog.querySelector("[data-ai-filter]");
    next?.focus();
    if (at !== undefined) next?.setSelectionRange(at, at);
  }

  function readForm(tool) {
    const values = {};
    body.querySelectorAll("[data-ai-field]").forEach((el) => { values[el.dataset.aiField] = el.value; });
    formValues[tool.id] = values;
    return values;
  }

  // ---------- Server

  async function callAi(payload) {
    const idToken = await getIdToken();
    if (!idToken) throw new Error("Sign in again to use AI tools.");
    const res = await fetch(`${apiBase}/api/teacher-ai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, idToken })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `AI tools aren't available right now (${res.status}).`);
    return data;
  }

  function classSnapshot() {
    const students = classroom?.students || {};
    const list = (roster || []).map((s) => ({ ...s, data: students[s.id] || {} }));
    const day = today();
    return {
      names: list.map((s) => s.name || "Student"),
      rows: list.map(({ online, data }) => {
        let site = "";
        try { site = data.currentUrl ? new URL(data.currentUrl).hostname.replace(/^www\./, "") : ""; } catch {}
        return {
          online: Boolean(online),
          site,
          blockedToday: data.blockedToday?.day === day ? data.blockedToday.count : 0,
          lastBlocked: data.lastBlocked?.domain || "",
          aiAlerts: data.aiFlag?.day === day ? data.aiFlag.count : 0,
          hand: Boolean(data.hand?.at),
          tabs: Array.isArray(data.openTabs) ? data.openTabs.length : Object.keys(data.openTabs || {}).length
        };
      })
    };
  }

  async function generate(tool) {
    if (busy) return;
    const fields = readForm(tool);
    const missing = tool.fields.find((f) => f.required && !String(fields[f.key] || "").trim());
    if (missing) return toast(`Fill in "${missing.label}".`, "error");
    const payload = { tool: tool.id, fields };
    let names = null;
    if (tool.id === "insights") {
      if (!roster?.length) return toast("This class has no students yet.", "error");
      const snap = classSnapshot();
      payload.classSnapshot = snap.rows;
      names = snap.names;
    }
    busy = true;
    render();
    try {
      const data = await callAi(payload);
      result = { toolId: tool.id, text: data.text, lesson: data.lesson, removed: data.removed || 0, names };
    } catch (error) {
      toast(error.message || "The AI couldn't answer. Try again.", "error");
    } finally {
      busy = false;
      render();
      body.querySelector("[data-ai-result]")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  async function sendChat(text) {
    const question = String(text || "").trim();
    if (!question || busy) return;
    chat.push({ role: "user", text: question });
    busy = true;
    render();
    try {
      const data = await callAi({ tool: "ask", messages: chat });
      chat.push({ role: "assistant", text: data.text });
    } catch (error) {
      chat.pop();
      toast(error.message || "The AI couldn't answer. Try again.", "error");
    } finally {
      busy = false;
      render();
      body.querySelector("[data-ai-chat-input]")?.focus();
    }
  }

  async function saveLesson() {
    const uid = getUid();
    if (!uid || !result?.lesson) return;
    const title = body.querySelector("[data-ai-lesson-title]")?.value.trim() || result.lesson.title;
    const lesson = { title: title.slice(0, 120), updatedAt: Date.now(), createdWith: "ai", slides: {} };
    result.lesson.slides.forEach((slide, i) => { lesson.slides[newId("s")] = { ...slide, order: i }; });
    try {
      await set(ref(db, `teacherLessons/${uid}/${newId("l")}`), lesson);
      toast("Saved to Lessons. Edit or present it from here.", "success");
      openTab?.("lessons");
    } catch (error) {
      toast(`Couldn't save the lesson: ${error.message}`, "error");
    }
  }

  function resultPlainText() {
    return withNames(result?.text || "");
  }

  // ---------- Events

  root.addEventListener("click", async (event) => {
    const viewBtn = event.target.closest("[data-ai-view]");
    if (viewBtn) { view = viewBtn.dataset.aiView; render(); return; }
    const toolBtn = event.target.closest("[data-ai-tool]");
    if (toolBtn) {
      const current = AI_TOOL_BY_ID[toolId];
      if (current && !current.chat && body.querySelector("[data-ai-form]")) readForm(current);
      toolId = toolBtn.dataset.aiTool;
      render();
      body.querySelector(".ai-work")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    const ask = event.target.closest("[data-ai-ask]");
    if (ask) { sendChat(ask.dataset.aiAsk); return; }
    const act = event.target.closest("[data-ai-act]")?.dataset.aiAct;
    if (!act) return;
    const tool = AI_TOOL_BY_ID[toolId];
    if (act === "regen" && tool) generate(tool);
    if (act === "save-lesson") saveLesson();
    if (act === "new-chat") { chat = []; render(); }
    if (act === "open-blocking") openTab?.("blocking");
    if (act === "copy") {
      try { await navigator.clipboard.writeText(resultPlainText()); toast("Copied.", "success"); }
      catch { toast("Couldn't copy. Select the text and copy it instead.", "error"); }
    }
    if (act === "download" && tool) {
      const blob = new Blob([resultPlainText()], { type: "text/markdown" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `${tool.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
    if (act === "clear-alerts" && classId) {
      if (!confirm("Clear every AI alert for this class?")) return;
      try { await remove(ref(db, `aiAlerts/${classId}`)); toast("Alerts cleared.", "success"); }
      catch (error) { toast(`Couldn't clear alerts: ${error.message}`, "error"); }
    }
  });

  root.addEventListener("input", (event) => {
    if (event.target.matches("[data-ai-filter]")) { filter = event.target.value; renderCatalogOnly(); }
  });

  root.addEventListener("submit", (event) => {
    event.preventDefault();
    const tool = AI_TOOL_BY_ID[toolId];
    if (event.target.matches("[data-ai-form]") && tool) generate(tool);
    if (event.target.matches("[data-ai-chat-form]")) sendChat(event.target.querySelector("[data-ai-chat-input]").value);
  });

  root.addEventListener("keydown", (event) => {
    if (event.target.matches("[data-ai-chat-input]") && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendChat(event.target.value);
    }
  });

  render();

  return {
    setClass(id) {
      if (id === classId) return;
      classId = id || "";
      alerts = [];
      if (stopAlerts) { stopAlerts(); stopAlerts = null; }
      if (classId) {
        stopAlerts = onValue(query(ref(db, `aiAlerts/${classId}`), limitToLast(300)), (snap) => {
          alerts = Object.entries(snap.val() || {}).map(([id, a]) => ({ id, ...a })).sort((a, b) => (b.at || 0) - (a.at || 0));
          renderLive();
        }, () => { alerts = []; renderLive(); });
      }
      if (result?.toolId === "insights") result = null;
      if (view === "security" || toolId === "insights") render(); else renderBadge();
    },
    setRoster(nextRoster, nextClassroom) {
      roster = nextRoster;
      classroom = nextRoster ? nextClassroom : null;
      renderLive();
    },
    onShow() {
      render();
    }
  };
}
