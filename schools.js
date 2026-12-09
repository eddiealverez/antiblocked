// Schools: a district's admins add the district's schools and sort teachers
// into them. Schools live at districts/{districtId}/schools; a teacher's school
// is users/{uid}/schoolId. app.js tells this module which district is open and
// hands in the district's people as they change.
import { ref, push, set, update, onValue } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

const UNASSIGNED = "__none__";

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function createSchools({ db, root, toast, askText }) {
  root.innerHTML = `
    <section class="card district-admin-table-card">
      <div class="admin-panel-head">
        <h3>Schools</h3>
        <p class="form-help">The schools in your district. Sort teachers into them below so you can see who teaches where.</p>
      </div>
      <form id="school-add-form" class="sc-add">
        <input id="school-add-name" maxlength="80" placeholder="School name, e.g. Lincoln High School" aria-label="School name" autocomplete="off">
        <button class="btn primary" type="submit"><svg class="ico"><use href="#i-plus"/></svg>Add school</button>
      </form>
      <div id="school-list" class="sc-schools"></div>
    </section>

    <section class="card district-admin-table-card">
      <div class="admin-panel-head sc-head">
        <div>
          <h3>Teachers by school</h3>
          <p class="form-help">Pick each teacher's school. Teachers who work at more than one school go under their main one.</p>
        </div>
        <div class="sc-filters">
          <label class="search-field sc-search"><svg class="ico"><use href="#i-search"/></svg><input id="school-teacher-search" type="text" placeholder="Search teachers" aria-label="Search teachers"></label>
          <select id="school-filter" aria-label="Show teachers from"></select>
        </div>
      </div>
      <div id="school-teachers" class="sc-teachers"></div>
    </section>`;

  const $ = (id) => root.querySelector(`#${id}`);
  let districtId = "";
  let schools = {};
  let people = {};
  let filter = "";
  let stop = null;

  function setDistrict(nextId) {
    if ((nextId || "") === districtId) return;
    districtId = nextId || "";
    stop?.();
    stop = null;
    schools = {};
    filter = "";
    render();
    if (!districtId) return;
    stop = onValue(ref(db, `districts/${districtId}/schools`), (snap) => {
      schools = snap.val() || {};
      if (filter && filter !== UNASSIGNED && !schools[filter]) filter = "";
      render();
    }, () => {});
  }

  // users/* for the district (admins get them already for the People view).
  function setPeople(users) {
    people = users || {};
    render();
  }

  const teachers = () => Object.entries(people)
    .filter(([, u]) => u?.approved && (u.role === "teacher" || u.role === "admin") && (!districtId || u.districtId === districtId))
    .map(([uid, u]) => ({ uid, name: u.displayName || u.email || "Teacher", email: u.email || "", role: u.role, schoolId: schools[u.schoolId] ? u.schoolId : "" }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const schoolList = () => Object.entries(schools)
    .map(([id, s]) => ({ id, name: s?.name || "School" }))
    .sort((a, b) => a.name.localeCompare(b.name));

  function render() {
    const list = schoolList();
    const all = teachers();
    const counts = {};
    all.forEach((t) => { counts[t.schoolId || UNASSIGNED] = (counts[t.schoolId || UNASSIGNED] || 0) + 1; });

    $("school-list").innerHTML = list.length
      ? list.map((s) => `
        <div class="sc-school">
          <span class="sc-school-ico"><svg class="ico"><use href="#i-building"/></svg></span>
          <div class="sc-school-main"><strong>${esc(s.name)}</strong><span>${counts[s.id] || 0} teacher${counts[s.id] === 1 ? "" : "s"}</span></div>
          <button class="btn" type="button" data-show="${esc(s.id)}">Show teachers</button>
          <button class="btn icon" type="button" data-rename="${esc(s.id)}" title="Rename"><svg class="ico"><use href="#i-settings"/></svg></button>
          <button class="btn icon" type="button" data-delete="${esc(s.id)}" title="Delete"><svg class="ico"><use href="#i-trash"/></svg></button>
        </div>`).join("")
      : '<p class="admin-empty">No schools yet. Add your district\'s schools above.</p>';

    const options = [
      ["", `All teachers (${all.length})`],
      ...list.map((s) => [s.id, `${s.name} (${counts[s.id] || 0})`]),
      [UNASSIGNED, `No school yet (${counts[UNASSIGNED] || 0})`]
    ];
    $("school-filter").innerHTML = options.map(([v, label]) => `<option value="${esc(v)}" ${v === filter ? "selected" : ""}>${esc(label)}</option>`).join("");

    const q = $("school-teacher-search").value.trim().toLowerCase();
    const shown = all.filter((t) => {
      if (filter === UNASSIGNED ? t.schoolId : filter && t.schoolId !== filter) return false;
      return !q || t.name.toLowerCase().includes(q) || t.email.toLowerCase().includes(q);
    });
    const schoolOptions = (selected) => `<option value="">No school</option>${list.map((s) => `<option value="${esc(s.id)}" ${s.id === selected ? "selected" : ""}>${esc(s.name)}</option>`).join("")}`;
    $("school-teachers").innerHTML = shown.length
      ? shown.map((t) => `
        <div class="sc-teacher">
          <div class="sc-teacher-main"><strong>${esc(t.name)}</strong><span>${esc(t.email)}${t.role === "admin" ? " · District admin" : ""}</span></div>
          <select data-teacher="${esc(t.uid)}" aria-label="School for ${esc(t.name)}" ${list.length ? "" : "disabled"}>${schoolOptions(t.schoolId)}</select>
        </div>`).join("")
      : `<p class="admin-empty">${all.length ? "No teachers match." : "No approved teachers in this district yet."}</p>`;
  }

  async function save(task, ok) {
    try {
      await task();
      if (ok) toast(ok, "ok");
    } catch {
      toast("Couldn't save that. Only district admins can change schools.", "error");
    }
  }

  $("school-add-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $("school-add-name");
    const name = input.value.trim().slice(0, 80);
    if (!name || !districtId) return;
    if (schoolList().some((s) => s.name.toLowerCase() === name.toLowerCase())) return toast(`${name} is already on the list.`, "error");
    input.value = "";
    save(() => set(push(ref(db, `districts/${districtId}/schools`)), { name, createdAt: Date.now() }), `Added ${name}`);
  });

  $("school-list").addEventListener("click", async (event) => {
    const show = event.target.closest("[data-show]");
    if (show) {
      filter = show.dataset.show;
      render();
      $("school-teachers").scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    const rename = event.target.closest("[data-rename]");
    if (rename) {
      const id = rename.dataset.rename;
      const name = await askText({ title: "Rename school", placeholder: "School name", okLabel: "Save", initial: schools[id]?.name || "" });
      const clean = String(name || "").trim().slice(0, 80);
      if (clean && clean !== schools[id]?.name) save(() => update(ref(db, `districts/${districtId}/schools/${id}`), { name: clean }), "School renamed");
      return;
    }
    const del = event.target.closest("[data-delete]");
    if (del) {
      const id = del.dataset.delete;
      const affected = teachers().filter((t) => t.schoolId === id);
      const note = affected.length ? ` Its ${affected.length} teacher${affected.length === 1 ? "" : "s"} will have no school.` : "";
      if (!window.confirm(`Delete ${schools[id]?.name || "this school"}?${note}`)) return;
      const changes = { [`districts/${districtId}/schools/${id}`]: null };
      await save(async () => {
        await update(ref(db), changes);
        await Promise.all(affected.map((t) => update(ref(db, `users/${t.uid}`), { schoolId: null })));
      }, "School deleted");
    }
  });

  $("school-teachers").addEventListener("change", (event) => {
    const select = event.target.closest("[data-teacher]");
    if (!select) return;
    const uid = select.dataset.teacher;
    const schoolId = select.value || null;
    save(() => update(ref(db, `users/${uid}`), { schoolId, schoolName: schoolId ? schools[schoolId]?.name || "" : null }), schoolId ? `Moved to ${schools[schoolId]?.name}` : "School cleared");
  });
  $("school-filter").addEventListener("change", (event) => { filter = event.target.value; render(); });
  $("school-teacher-search").addEventListener("input", render);

  return { setDistrict, setPeople };
}
