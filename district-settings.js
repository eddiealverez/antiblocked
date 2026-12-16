// District settings (admins): the district's name, logo and color, what its
// sign-in page says, which student features are on, and what new classes start
// with. app.js hands in the open district; this module saves to:
//   districts/{id}            name, brand, features, classDefaults
//   districtSlugs/{slug}      the public copy the sign-in page reads
//   districtDirectory/{slug}  name and a small icon for the Sign in search
import { ref, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

export const FEATURE_DEFAULTS = { studentChat: true, raiseHand: true, lessons: true, teacherAi: true, aiSiteAlerts: true, aiPasteAlerts: true };
export const CLASS_DEFAULTS = { chatEnabled: true, showScreenWatchStatus: false };
const COLORS = ["#ef3434", "#d9480f", "#c28a00", "#2b8a3e", "#0b7285", "#1864ab", "#5f3dc4", "#a61e4d", "#1d1d1f"];

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function districtInitials(name) {
  const words = String(name || "").split(/\s+/).filter((w) => w && !/^(of|the|and|for)$/i.test(w));
  return words.slice(0, 4).map((w) => w[0].toUpperCase()).join("") || "?";
}

// "help@crsd.org" → mailto link; "https://…" → link; anything else → text.
export function helpHtml(help) {
  const text = String(help || "").trim();
  if (!text) return "";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return `<a href="mailto:${esc(text)}">${esc(text)}</a>`;
  if (/^https:\/\/[^\s"'<>]+$/i.test(text)) return `<a href="${esc(text)}" target="_blank" rel="noopener">${esc(text.replace(/^https:\/\//, ""))}</a>`;
  return esc(text);
}

// Shrinks a picture to fit in size×size and returns a data URL under maxChars.
async function shrinkImage(file, size, maxChars) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("That file isn't a picture we can read."));
      el.src = url;
    });
    let dim = size;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const scale = Math.min(1, dim / Math.max(img.naturalWidth || dim, img.naturalHeight || dim));
      const w = Math.max(1, Math.round((img.naturalWidth || dim) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || dim) * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      let out = canvas.toDataURL("image/webp", 0.9);
      if (!out.startsWith("data:image/webp")) out = canvas.toDataURL("image/png");
      if (out.length <= maxChars) return out;
      dim = Math.round(dim * 0.75);
    }
    throw new Error("That picture is too detailed. Try a simpler logo.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function createDistrictSettings({ db, root, toast, getUid, onSaved }) {
  root.innerHTML = `
    <div class="ds-grid">
      <div class="ds-col">
        <section class="card policy-card">
          <div class="policy-card-head">
            <span class="policy-ico"><svg class="ico"><use href="#i-building"/></svg></span>
            <div><h3>District profile</h3><p class="form-help">Your district's name, logo and color. They show on your sign-in page and in the Sign in search on antiblocked.com.</p></div>
          </div>
          <label for="ds-name">District name</label>
          <input id="ds-name" class="ds-input" maxlength="120" placeholder="Council Rock School District">
          <label>Logo</label>
          <div class="ds-logo-row">
            <div id="ds-logo-preview" class="ds-logo"></div>
            <div class="ds-logo-actions">
              <label class="btn ds-file"><input id="ds-logo-file" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml"><svg class="ico"><use href="#i-plus"/></svg><span id="ds-logo-pick">Upload logo</span></label>
              <button id="ds-logo-remove" class="btn" type="button">Remove</button>
              <p class="form-help">A square PNG, JPG, WebP or SVG works best. It's resized for you.</p>
            </div>
          </div>
          <label>Color</label>
          <div class="ds-colors" id="ds-colors">
            ${COLORS.map((c) => `<button type="button" class="ds-swatch" data-color="${c}" style="--c:${c}" aria-label="Color ${c}"></button>`).join("")}
            <label class="ds-custom" title="Pick any color"><input id="ds-color" type="color" value="#ef3434" aria-label="Custom color"><span>Custom</span></label>
          </div>
        </section>

        <section class="card policy-card">
          <div class="policy-card-head">
            <span class="policy-ico"><svg class="ico"><use href="#i-lock"/></svg></span>
            <div><h3>Sign-in page text</h3><p class="form-help">What teachers and admins see when they sign in at your district's address.</p></div>
          </div>
          <label for="ds-message">Welcome message <span class="ds-optional">optional</span></label>
          <textarea id="ds-message" class="ds-input" rows="2" maxlength="300" placeholder="Welcome! Sign in with your district email."></textarea>
          <label for="ds-email-hint">Email example <span class="ds-optional">optional</span></label>
          <input id="ds-email-hint" class="ds-input" maxlength="80" placeholder="you@crsd.org">
          <label for="ds-help">Help contact <span class="ds-optional">optional</span></label>
          <input id="ds-help" class="ds-input" maxlength="200" placeholder="helpdesk@crsd.org or https://crsd.org/help">
          <div class="ds-save-row">
            <span id="ds-status" class="form-help"></span>
            <button id="ds-save" class="btn primary" type="button">Save profile and sign-in page</button>
          </div>
        </section>

        <section class="card policy-card">
          <div class="policy-card-head">
            <span class="policy-ico"><svg class="ico"><use href="#i-students"/></svg></span>
            <div><h3>Student features</h3><p class="form-help">Turn Class app features on or off for every class in the district. Changes save right away.</p></div>
          </div>
          <div class="ds-toggles">
            <label class="ds-toggle"><input type="checkbox" data-feature="studentChat"><span><strong>Student chat</strong><small>Students can message their teachers from the Class app. Teachers can still turn it off for their own class.</small></span></label>
            <label class="ds-toggle"><input type="checkbox" data-feature="raiseHand"><span><strong>Raise hand</strong><small>Students can raise a hand to ask for help.</small></span></label>
            <label class="ds-toggle"><input type="checkbox" data-feature="lessons"><span><strong>Lessons</strong><small>Teachers can present interactive lessons that students answer in the Class app.</small></span></label>
          </div>
        </section>

        <section class="card policy-card">
          <div class="policy-card-head">
            <span class="policy-ico"><svg class="ico"><use href="#i-sparkle"/></svg></span>
            <div><h3>AI</h3><p class="form-help">AI tools for teachers, and alerts when students use AI. Changes save right away.</p></div>
          </div>
          <div class="ds-toggles">
            <label class="ds-toggle"><input type="checkbox" data-feature="teacherAi"><span><strong>Teacher AI tools</strong><small>Lesson builder, quiz maker, feedback, leveling, family emails and more. Student contact details and ID numbers are removed before anything is sent, and every use is logged here.</small></span></label>
            <label class="ds-toggle"><input type="checkbox" data-feature="aiSiteAlerts"><span><strong>AI site alerts</strong><small>Tell the teacher when a student tries ChatGPT, Gemini, a homework solver or another AI site, even one inside another page.</small></span></label>
            <label class="ds-toggle"><input type="checkbox" data-feature="aiPasteAlerts"><span><strong>Big paste alerts</strong><small>Tell the teacher when a student pastes a big block of text into Google Docs, Forms or another writing box. What was pasted is never read or saved.</small></span></label>
          </div>
        </section>

        <section class="card policy-card">
          <div class="policy-card-head">
            <span class="policy-ico"><svg class="ico"><use href="#i-plus"/></svg></span>
            <div><h3>New class defaults</h3><p class="form-help">How new classes start out. Teachers can change these for their own classes.</p></div>
          </div>
          <div class="ds-toggles">
            <label class="ds-toggle"><input type="checkbox" data-default="chatEnabled"><span><strong>Chat on</strong><small>Students can message the teacher from day one.</small></span></label>
            <label class="ds-toggle"><input type="checkbox" data-default="showScreenWatchStatus"><span><strong>Show when the teacher is watching</strong><small>Students see a “teacher online” status in their extension.</small></span></label>
          </div>
        </section>
      </div>

      <aside class="ds-col ds-preview-col">
        <p class="ds-preview-label">Sign-in page preview</p>
        <div class="ds-preview" id="ds-preview"></div>
        <p class="form-help" id="ds-address-note"></p>
      </aside>
    </div>`;

  const $ = (id) => root.querySelector(`#${id}`);
  let districtId = "";
  let district = null;
  let draft = { name: "", logo: "", color: "", message: "", emailHint: "", help: "" };
  let icon = "";
  let dirty = false;
  let saving = false;

  function setDistrict(nextId, nextDistrict) {
    const changed = (nextId || "") !== districtId;
    districtId = nextId || "";
    district = nextDistrict || null;
    if (changed || !dirty) loadDraft();
    renderToggles();
    renderPreview();
  }

  function loadDraft() {
    const brand = district?.brand || {};
    draft = {
      name: district?.name || "",
      logo: brand.logo || "",
      color: brand.color || "",
      message: brand.message || "",
      emailHint: brand.emailHint || "",
      help: brand.help || ""
    };
    icon = "";
    dirty = false;
    $("ds-name").value = draft.name;
    $("ds-message").value = draft.message;
    $("ds-email-hint").value = draft.emailHint;
    $("ds-help").value = draft.help;
    $("ds-color").value = draft.color || "#ef3434";
    renderLogo();
    renderColors();
  }

  function renderLogo() {
    $("ds-logo-preview").innerHTML = draft.logo
      ? `<img src="${esc(draft.logo)}" alt="District logo">`
      : `<span style="background:${esc(draft.color || "#1d1d1f")}">${esc(districtInitials(draft.name))}</span>`;
    $("ds-logo-remove").classList.toggle("hidden", !draft.logo);
    $("ds-logo-pick").textContent = draft.logo ? "Replace logo" : "Upload logo";
  }

  function renderColors() {
    const color = (draft.color || "").toLowerCase();
    root.querySelectorAll(".ds-swatch").forEach((b) => b.classList.toggle("on", b.dataset.color === color));
    root.querySelector(".ds-custom").classList.toggle("on", Boolean(color) && !COLORS.includes(color));
  }

  function renderToggles() {
    const features = { ...FEATURE_DEFAULTS, ...(district?.features || {}) };
    const defaults = { ...CLASS_DEFAULTS, ...(district?.classDefaults || {}) };
    root.querySelectorAll("[data-feature]").forEach((input) => { input.checked = features[input.dataset.feature] !== false; input.disabled = !districtId; });
    root.querySelectorAll("[data-default]").forEach((input) => { input.checked = Boolean(defaults[input.dataset.default]); input.disabled = !districtId; });
  }

  function renderPreview() {
    const color = draft.color || "#ef3434";
    const slug = district?.slug || "";
    const mark = draft.logo
      ? `<img src="${esc(draft.logo)}" alt="">`
      : `<span style="background:${esc(draft.color || "#1d1d1f")}">${esc(districtInitials(draft.name))}</span>`;
    $("ds-preview").innerHTML = `
      <div class="ds-pv-card" style="--dc:${esc(color)}">
        <div class="ds-pv-brand"><div class="ds-pv-mark">${mark}</div><div><strong>${esc(draft.name || "Your district")}</strong><small>${esc(slug ? `${slug}.antiblocked.com` : "no address yet")}</small></div></div>
        <h4>Sign in</h4>
        <p class="ds-pv-sub">Teachers and administrators at ${esc(draft.name || "your district")}</p>
        ${draft.message ? `<p class="ds-pv-msg">${esc(draft.message)}</p>` : ""}
        <span class="ds-pv-label">Email</span><div class="ds-pv-input">${esc(draft.emailHint || "you@school.edu")}</div>
        <span class="ds-pv-label">Password</span><div class="ds-pv-input">Enter password</div>
        <div class="ds-pv-btn">Sign in</div>
        ${draft.help ? `<p class="ds-pv-help">Need help? ${helpHtml(draft.help)}</p>` : ""}
      </div>`;
    $("ds-address-note").innerHTML = slug
      ? `Live at <a href="https://${esc(slug)}.antiblocked.com" target="_blank" rel="noopener">${esc(slug)}.antiblocked.com</a> once you save.`
      : "Set your district's web address under Policies so teachers can sign in on this page.";
  }

  function touch() {
    dirty = true;
    $("ds-status").textContent = "Unsaved changes";
    renderPreview();
  }

  async function save() {
    if (!districtId || saving) return;
    const name = draft.name.trim().slice(0, 120);
    if (!name) return toast("Give your district a name.", "error");
    saving = true;
    $("ds-save").disabled = true;
    $("ds-status").textContent = "Saving…";
    const brand = {};
    ["logo", "color", "message", "emailHint", "help"].forEach((k) => { if (String(draft[k] || "").trim()) brand[k] = String(draft[k]).trim(); });
    const updates = {
      [`districts/${districtId}/name`]: name,
      [`districts/${districtId}/brand`]: Object.keys(brand).length ? brand : null
    };
    const renamed = name !== (district?.name || "");
    const slug = district?.slug;
    if (slug) {
      updates[`districtSlugs/${slug}/name`] = name;
      ["logo", "color", "message", "emailHint", "help"].forEach((k) => { updates[`districtSlugs/${slug}/${k}`] = brand[k] || null; });
      updates[`districtDirectory/${slug}`] = { districtId, name, ...(brand.logo ? { icon: icon || (await iconFromLogo(brand.logo)) } : {}) };
    }
    try {
      await update(ref(db), updates);
      dirty = false;
      $("ds-status").textContent = "Saved";
      toast("District profile saved", "ok");
      onSaved?.({ districtId, name, brand, renamed });
    } catch (error) {
      $("ds-status").textContent = "Not saved";
      toast(`Couldn't save: ${error?.message || "try again"}.`, "error");
    } finally {
      saving = false;
      $("ds-save").disabled = false;
    }
  }

  // A small copy of the logo for the Sign in search list.
  async function iconFromLogo(logo) {
    try {
      const blob = await (await fetch(logo)).blob();
      return await shrinkImage(blob, 64, 16000);
    } catch {
      return "";
    }
  }

  async function saveFlag(path, key, value) {
    if (!districtId) return;
    try {
      await update(ref(db, `districts/${districtId}/${path}`), { [key]: value });
      toast("Saved", "ok");
    } catch {
      toast("Couldn't save that setting.", "error");
      renderToggles();
    }
  }

  $("ds-name").addEventListener("input", (e) => { draft.name = e.target.value; renderLogo(); touch(); });
  $("ds-message").addEventListener("input", (e) => { draft.message = e.target.value; touch(); });
  $("ds-email-hint").addEventListener("input", (e) => { draft.emailHint = e.target.value; touch(); });
  $("ds-help").addEventListener("input", (e) => { draft.help = e.target.value; touch(); });
  $("ds-colors").addEventListener("click", (e) => {
    const swatch = e.target.closest("[data-color]");
    if (!swatch) return;
    draft.color = swatch.dataset.color;
    $("ds-color").value = draft.color;
    renderColors();
    renderLogo();
    touch();
  });
  $("ds-color").addEventListener("input", (e) => { draft.color = e.target.value.toLowerCase(); renderColors(); renderLogo(); touch(); });
  $("ds-logo-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return toast("That file is over 5 MB. Pick a smaller logo.", "error");
    try {
      draft.logo = await shrinkImage(file, 256, 68000);
      icon = await shrinkImage(file, 64, 16000);
      renderLogo();
      touch();
    } catch (error) {
      toast(error.message, "error");
    }
  });
  $("ds-logo-remove").addEventListener("click", () => { draft.logo = ""; icon = ""; renderLogo(); touch(); });
  $("ds-save").addEventListener("click", save);
  root.addEventListener("change", (e) => {
    const input = e.target;
    if (input.dataset.feature) saveFlag("features", input.dataset.feature, input.checked);
    if (input.dataset.default) saveFlag("classDefaults", input.dataset.default, input.checked);
  });

  return { setDistrict };
}
