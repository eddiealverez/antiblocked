// The district's student link. A district admin makes it; teachers share it from
// their classes; students open it and sign in with Google (join.html).
import { ref, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// Students always sign in on the main site: Google sign-in only works on
// addresses the Firebase project lists, and district addresses aren't on it.
export function studentJoinUrl(token, loc = window.location) {
  if (!token) return "";
  const onMainSite = /(^|\.)antiblocked\.com$/i.test(loc.hostname);
  const base = onMainSite ? "https://www.antiblocked.com/" : `${loc.origin}${loc.pathname.replace(/[^/]*$/, "")}`;
  return `${base}join.html?invite=${encodeURIComponent(token)}`;
}

// What to show in a narrow spot: the address without https:// and with the token shortened.
export function shortJoinUrl(token, loc = window.location) {
  const url = studentJoinUrl(token, loc).replace(/^https?:\/\/(www\.)?/, "");
  return url.replace(/invite=([^&]{6})[^&]*/, "invite=$1…");
}

function newToken() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
}

// Makes a new link and retires the old one: students who already joined stay joined.
export async function createStudentInvite(db, { districtId, districtName, uid, oldToken }) {
  const token = newToken();
  const updates = {
    [`studentInvites/${token}`]: { districtId, districtName: String(districtName || "").slice(0, 120), createdAt: Date.now(), createdBy: uid || "" },
    [`districts/${districtId}/studentInvite`]: token
  };
  if (oldToken && oldToken !== token) updates[`studentInvites/${oldToken}`] = null;
  await update(ref(db), updates);
  return token;
}

// The link page shows the district's name; keep it current after a rename.
const syncedNames = new Set();
export function syncInviteName(db, districtId, token, name) {
  const key = `${token}:${name}`;
  if (!token || !name || syncedNames.has(key)) return;
  syncedNames.add(key);
  update(ref(db, `studentInvites/${token}`), { districtId, districtName: String(name).slice(0, 120) }).catch(() => syncedNames.delete(key));
}
