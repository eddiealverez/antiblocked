// Co-teachers: other teachers in the district a class's owner adds to the class.
// They see the class's screens and run it like the owner (controls, chat,
// lessons), but only the owner or a district admin adds and removes them.
//
//   classTeachers/{classId}/{uid}     { name, email, addedAt, addedBy }
//   teacherCoClasses/{uid}/{classId}  { className, ownerName, addedAt }  (their dashboard's list)
//   districtTeachers/{districtId}/{uid} { name, email }                   (who can be picked)
import { ref, onValue, update, get, query, orderByChild, equalTo } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const initial = (name) => String(name || "T").trim().charAt(0).toUpperCase() || "T";

// Each teacher lists themself so others in the district can add them to a class.
export async function listSelfAsTeacher(db, uid, profile) {
  if (!uid || !profile?.districtId || !profile.approved) return;
  if (profile.role !== "teacher" && profile.role !== "admin") return;
  const name = String(profile.displayName || profile.email || "Teacher").slice(0, 120);
  try {
    const now = (await get(ref(db, `districtTeachers/${profile.districtId}/${uid}`))).val();
    if (now?.name === name && now?.email === (profile.email || "")) return;
    await update(ref(db, `districtTeachers/${profile.districtId}/${uid}`), { name, email: String(profile.email || "").slice(0, 200), role: profile.role });
  } catch {
    // Older rules, or offline: the picker also finds teachers through their classes.
  }
}

// Admins: list every approved teacher in the district at once.
export async function listDistrictTeachers(db, districtId, users) {
  if (!districtId) return;
  const updates = {};
  Object.entries(users || {}).forEach(([uid, u]) => {
    if (!u?.approved || u.districtId !== districtId || (u.role !== "teacher" && u.role !== "admin")) return;
    updates[`districtTeachers/${districtId}/${uid}`] = { name: String(u.displayName || u.email || "Teacher").slice(0, 120), email: String(u.email || "").slice(0, 200), role: u.role };
  });
  if (!Object.keys(updates).length) return;
  try { await update(ref(db), updates); } catch { /* not allowed or offline */ }
}

// The co-taught classes for this teacher, kept live. onChange gets an array of rooms.
export function watchCoClasses(db, uid, onChange) {
  const rooms = {};
  const stops = {};
  const emit = () => onChange(Object.values(rooms).filter(Boolean));
  const stopList = onValue(ref(db, `teacherCoClasses/${uid}`), (snap) => {
    const ids = Object.keys(snap.val() || {});
    Object.keys(stops).forEach((id) => {
      if (ids.includes(id)) return;
      stops[id]();
      delete stops[id];
      delete rooms[id];
    });
    ids.forEach((id) => {
      if (stops[id]) return;
      stops[id] = onValue(ref(db, `classrooms/${id}`), (roomSnap) => {
        rooms[id] = roomSnap.exists() ? { ...roomSnap.val(), classId: id, coTeaching: true } : null;
        emit();
      }, () => {
        // Removed from the class: it drops off the list.
        rooms[id] = null;
        emit();
      });
    });
    emit();
  }, () => onChange([]));
  return () => {
    stopList();
    Object.values(stops).forEach((stop) => stop());
  };
}

export function createCoTeachers({ db, root, toast, getUid, getProfile, onLeaving, onLeft }) {
  root.innerHTML = `
    <section class="card ct-card">
      <div class="ct-head">
        <div>
          <h3>Teachers in this class</h3>
          <p class="form-help">Co-teachers see every student's screen and can run the class with you: controls, chat and lessons.</p>
        </div>
        <button id="ct-add-btn" class="btn" type="button"><svg class="ico"><use href="#i-plus"/></svg>Add teacher</button>
      </div>
      <div id="ct-list" class="ct-list"></div>
    </section>
    <div id="ct-modal" class="modal hidden">
      <div class="modal-content">
        <h3>Add a teacher</h3>
        <p class="form-help">Teachers in your district. They'll see this class on their dashboard right away.</p>
        <div class="sp-tools">
          <label class="search-field sp-search"><svg class="ico"><use href="#i-search"/></svg><input id="ct-search" type="search" placeholder="Search teachers by name or email" autocomplete="off"></label>
        </div>
        <div id="ct-pick" class="class-students-list"></div>
        <div class="row-between">
          <span class="form-help" id="ct-pick-note"></span>
          <button id="ct-cancel" class="btn" type="button">Done</button>
        </div>
      </div>
    </div>`;

  const $ = (id) => root.querySelector(`#${id}`);
  let classId = "";
  let room = null;
  let coTeachers = {};
  let directory = {};
  let stopTeachers = null;
  let stopDirectory = null;
  let busy = false;

  const isOwner = () => {
    const uid = getUid();
    const profile = getProfile() || {};
    return Boolean(room && (room.teacherId === uid || (profile.role === "admin" && profile.approved && profile.districtId === room.districtId)));
  };

  function setClass(nextId, nextRoom) {
    if ((nextId || "") !== classId) {
      stopTeachers?.();
      stopTeachers = null;
      coTeachers = {};
      classId = nextId || "";
      if (classId) {
        stopTeachers = onValue(ref(db, `classTeachers/${classId}`), (snap) => { coTeachers = snap.val() || {}; render(); }, () => { coTeachers = {}; render(); });
      }
    }
    room = nextRoom || null;
    root.classList.toggle("hidden", !classId || !room);
    render();
  }

  function render() {
    if (!room) return;
    const uid = getUid();
    const owner = isOwner();
    $("ct-add-btn").classList.toggle("hidden", !owner);
    const rows = [
      `<div class="ct-row">
        <span class="ct-avatar owner">${esc(initial(room.teacherName))}</span>
        <span class="ct-main"><strong>${esc(room.teacherName || "Class owner")}${room.teacherId === uid ? " (you)" : ""}</strong><small>Created this class</small></span>
        <span class="ct-tag owner">Owner</span>
      </div>`
    ];
    Object.entries(coTeachers).sort((a, b) => (a[1].addedAt || 0) - (b[1].addedAt || 0)).forEach(([id, t]) => {
      const me = id === uid;
      rows.push(`<div class="ct-row">
        <span class="ct-avatar">${esc(initial(t.name))}</span>
        <span class="ct-main"><strong>${esc(t.name || "Teacher")}${me ? " (you)" : ""}</strong><small>${esc(t.email || "")}</small></span>
        <span class="ct-tag">Co-teacher</span>
        ${owner ? `<button class="btn ct-remove" data-remove="${esc(id)}" type="button">Remove</button>` : me ? `<button class="btn ct-remove" data-leave="${esc(id)}" type="button">Leave class</button>` : ""}
      </div>`);
    });
    if (!Object.keys(coTeachers).length && owner) rows.push('<p class="ct-empty">No co-teachers yet. Add a teacher from your district to share this class.</p>');
    $("ct-list").innerHTML = rows.join("");
    if (!$("ct-modal").classList.contains("hidden")) renderPicker();
  }

  // Teachers who list themselves, plus anyone with a class in the district.
  async function loadDirectory() {
    const districtId = room?.districtId;
    if (!districtId) return;
    stopDirectory?.();
    stopDirectory = onValue(ref(db, `districtTeachers/${districtId}`), (snap) => {
      directory = { ...directory, ...(snap.val() || {}) };
      renderPicker();
    }, () => {});
    try {
      const snap = await get(query(ref(db, "classrooms"), orderByChild("districtId"), equalTo(districtId)));
      Object.values(snap.val() || {}).forEach((r) => {
        if (r?.teacherId && !directory[r.teacherId]) directory[r.teacherId] = { name: r.teacherName || "Teacher", email: "" };
      });
      renderPicker();
    } catch { /* the list above is enough */ }
  }

  function renderPicker() {
    const list = $("ct-pick");
    if (!room) return;
    const q = $("ct-search").value.trim().toLowerCase();
    const all = Object.entries(directory)
      .filter(([id]) => id !== room.teacherId)
      .sort((a, b) => String(a[1].name || "").localeCompare(String(b[1].name || "")));
    const shown = all.filter(([, t]) => !q || `${t.name || ""} ${t.email || ""}`.toLowerCase().includes(q));
    if (!all.length) {
      list.innerHTML = '<div class="sp-empty">No other teachers in your district yet. Teachers appear here once they\'ve signed in.</div>';
      return;
    }
    if (!shown.length) {
      list.innerHTML = `<div class="sp-empty">No teachers match “${esc(q)}”.</div>`;
      return;
    }
    list.innerHTML = shown.map(([id, t]) => {
      const added = Boolean(coTeachers[id]);
      return `<div class="class-student-row sp-row">
        <span class="sp-avatar">${esc(initial(t.name))}</span>
        <span class="sp-main"><strong>${esc(t.name || "Teacher")}</strong><small>${esc(t.email || (t.role === "admin" ? "District admin" : "Teacher"))}</small></span>
        ${added ? '<span class="sp-tag new">Added</span>' : `<button class="btn primary ct-pick-add" data-add="${esc(id)}" type="button">Add</button>`}
      </div>`;
    }).join("");
  }

  async function addTeacher(id) {
    if (busy || !classId || !room) return;
    const t = directory[id] || {};
    busy = true;
    try {
      const now = Date.now();
      await update(ref(db), {
        [`classTeachers/${classId}/${id}`]: { name: String(t.name || "Teacher").slice(0, 120), email: String(t.email || "").slice(0, 200), addedAt: now, addedBy: getUid() || "" },
        [`teacherCoClasses/${id}/${classId}`]: { className: String(room.className || room.classType || "Class").slice(0, 120), ownerName: String(room.teacherName || "").slice(0, 120), addedAt: now }
      });
      toast(`${t.name || "Teacher"} can now see this class`, "success");
    } catch (error) {
      toast(/permission/i.test(error?.message || "") ? "That teacher can't be added. They must be an approved teacher in this district." : "Couldn't add that teacher.", "error");
    } finally {
      busy = false;
    }
  }

  async function removeTeacher(id, leaving) {
    if (!classId) return;
    const name = coTeachers[id]?.name || "this teacher";
    if (!window.confirm(leaving ? "Leave this class? You'll stop seeing its screens." : `Remove ${name} from this class? They'll stop seeing its screens.`)) return;
    try {
      // Go offline in the class while still allowed to say so.
      if (leaving) await onLeaving?.(classId);
      await update(ref(db), { [`classTeachers/${classId}/${id}`]: null, [`teacherCoClasses/${id}/${classId}`]: null });
      toast(leaving ? "You left the class" : `${name} removed`, "success");
      if (leaving) onLeft?.(classId);
    } catch {
      toast("Couldn't update the class's teachers.", "error");
    }
  }

  $("ct-add-btn").addEventListener("click", () => {
    $("ct-search").value = "";
    $("ct-modal").classList.remove("hidden");
    renderPicker();
    loadDirectory();
    setTimeout(() => $("ct-search").focus(), 30);
  });
  $("ct-cancel").addEventListener("click", () => $("ct-modal").classList.add("hidden"));
  $("ct-search").addEventListener("input", renderPicker);
  $("ct-pick").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-add]");
    if (btn) addTeacher(btn.dataset.add);
  });
  $("ct-list").addEventListener("click", (e) => {
    const remove = e.target.closest("[data-remove]");
    if (remove) removeTeacher(remove.dataset.remove, false);
    const leave = e.target.closest("[data-leave]");
    if (leave) removeTeacher(leave.dataset.leave, true);
  });

  return { setClass };
}
