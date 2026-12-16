// Student sign in. A district admin shares a student link (join.html?invite=TOKEN);
// students open it, sign in with Google, and join the district. The AntiBlocked
// extension then signs in with the same account (see extension/site-signin.js).
// Without a link, this page signs a student who already joined back in.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, getAdditionalUserInfo } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getDatabase, ref, get, set, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

const $ = (id) => document.getElementById(id);
const token = String(new URLSearchParams(window.location.search).get("invite") || "").trim();
let invite = null;

function setStatus(message, tone = "") {
  $("join-status").textContent = message;
  $("join-status").className = `pg-status${tone ? ` ${tone}` : ""}`;
}

function show(id) {
  ["join-card", "join-done", "join-problem"].forEach((part) => $(part).classList.toggle("hidden", part !== id));
}

function showProblem(title, text, { retry = false } = {}) {
  $("join-problem-title").textContent = title;
  $("join-problem-text").textContent = text;
  $("problem-retry-btn").classList.toggle("hidden", !retry);
  show("join-problem");
}

function cleanName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 60);
}

// Google gives a first and last name; fall back to splitting the full name.
function namesFrom(user, profile) {
  const parts = cleanName(user.displayName).split(" ").filter(Boolean);
  const firstName = cleanName(profile?.given_name) || parts[0] || cleanName(String(user.email || "").split("@")[0]);
  const lastName = cleanName(profile?.family_name) || parts.slice(1).join(" ");
  return { firstName, lastName, displayName: cleanName(`${firstName} ${lastName}`) || firstName };
}

// ---------- The extension ----------
// The extension's content script marks the page and relays the sign-in.
function extensionInstalled() {
  return document.documentElement.dataset.antiblocked === "1";
}

function sendToExtension(refreshToken) {
  if (!extensionInstalled()) return Promise.resolve({ ok: false, missing: true });
  return new Promise((resolve) => {
    const timer = setTimeout(() => { window.removeEventListener("message", onReply); resolve({ ok: false, error: "The extension didn't answer." }); }, 15000);
    function onReply(event) {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (event.data?.source !== "antiblocked-extension" || event.data?.type !== "signin-result") return;
      clearTimeout(timer);
      window.removeEventListener("message", onReply);
      resolve(event.data);
    }
    window.addEventListener("message", onReply);
    window.postMessage({ source: "antiblocked-page", type: "signin", refreshToken }, window.location.origin);
  });
}

// ---------- Loading ----------
async function load() {
  if (!token) {
    $("join-eyebrow").textContent = "Student sign in";
    $("join-title").textContent = "Sign in to AntiBlocked";
    $("join-sub").textContent = "Sign in with the Google account you joined your school with. New here? Open the student link from your teacher.";
    show("join-card");
    return;
  }
  try {
    invite = (await get(ref(db, `studentInvites/${token}`))).val();
  } catch {
    invite = null;
  }
  if (!invite?.districtId) {
    $("join-title").textContent = "Link unavailable";
    $("join-sub").textContent = "";
    showProblem("This student link doesn't work anymore", "Your district may have made a new one. Ask your teacher for the current link.");
    return;
  }
  const name = invite.districtName || "your school";
  $("join-eyebrow").textContent = "Student invite";
  $("join-title").textContent = `Join ${name}`;
  $("join-sub").textContent = "Sign in with Google to join. Your teacher then adds you to your classes.";
  $("join-chips").classList.remove("hidden");
  $("join-district-chip").querySelector("span").textContent = name;
  show("join-card");
}

// ---------- Signing in ----------
async function signInWithGoogle() {
  const button = $("google-btn");
  button.disabled = true;
  setStatus("Opening Google…");
  try {
    const provider = new GoogleAuthProvider();
    provider.addScope("email");
    provider.addScope("profile");
    provider.setCustomParameters({ prompt: "select_account" });
    const result = await signInWithPopup(auth, provider);
    setStatus("Signing you in…");
    await finishSignIn(result.user, getAdditionalUserInfo(result)?.profile || {});
  } catch (error) {
    const code = String(error?.code || "");
    if (code.includes("popup-closed") || code.includes("cancelled-popup")) setStatus("");
    else if (code.includes("popup-blocked")) setStatus("Your browser blocked the Google window. Allow pop-ups for this site and try again.", "bad");
    else setStatus(error?.message && !code ? error.message : "Couldn't sign you in with Google. Try again.", "bad");
  } finally {
    button.disabled = false;
  }
}

async function finishSignIn(user, profile) {
  const uid = user.uid;
  const email = String(user.email || profile.email || "").trim().toLowerCase();
  if (!email) {
    await signOut(auth);
    throw new Error("This Google account has no email address. Use your school account.");
  }

  // Teachers and admins have their own accounts; they don't join as students.
  const staff = (await get(ref(db, `users/${uid}`)).catch(() => null))?.val();
  if (staff?.role) {
    await signOut(auth);
    showProblem("This is a teacher account", "Sign in with a student Google account, or use the teacher sign in.", { retry: true });
    return;
  }

  const { firstName, lastName, displayName } = namesFrom(user, profile);
  const now = Date.now();
  const account = (await get(ref(db, `studentAccounts/${uid}`))).val();
  const profileFields = { accountId: uid, email, firstName, lastName, displayName, updatedAt: now };
  if (!account) profileFields.createdAt = now;

  let districtName = account?.districtName || "";
  let waitingForClass = false;

  if (invite) {
    const districtId = invite.districtId;
    districtName = invite.districtName || districtName;
    const moving = account?.districtId !== districtId;
    await update(ref(db, `studentAccounts/${uid}`), {
      ...profileFields,
      districtId,
      districtName,
      invite: token,
      pendingId: uid,
      // A new district starts with no classes.
      ...(moving ? { classes: null, classId: null, studentId: null, classCode: null, classType: "", teacherName: "" } : {})
    });
    const pendingRef = ref(db, `districtPending/${districtId}/${uid}`);
    const pending = (await get(pendingRef).catch(() => null))?.val();
    if (!pending || pending.status === "removed") {
      await set(pendingRef, {
        accountId: uid,
        email,
        firstName,
        lastName,
        displayName,
        invite: token,
        status: "pending",
        requestedAt: now,
        updatedAt: now
      });
    }
    waitingForClass = !account?.classId || moving;
  } else {
    await update(ref(db, `studentAccounts/${uid}`), profileFields);
    if (!account?.districtId) {
      showProblem(
        "You haven't joined a school yet",
        `Signed in as ${email}. Open the student link from your teacher to join your school.`,
        { retry: true }
      );
      // Still sign the extension in, so the link is all that's left.
      sendToExtension(user.refreshToken).catch(() => {});
      return;
    }
    waitingForClass = !account?.classId;
  }

  const extension = await sendToExtension(user.refreshToken);
  showDone({ firstName, email, districtName, extension, waitingForClass });
}

function showDone({ firstName, email, districtName, extension, waitingForClass }) {
  $("join-eyebrow").textContent = districtName || "AntiBlocked";
  $("join-title").textContent = invite ? "You've joined" : "Welcome back";
  $("join-sub").textContent = "";
  $("join-chips").classList.add("hidden");
  $("join-done-title").textContent = `You're signed in, ${firstName}`;
  $("join-done-email").textContent = `Signed in as ${email}`;

  const steps = [];
  if (extension?.ok) {
    $("join-done-text").textContent = "AntiBlocked is connected on this computer. You can close this tab.";
    steps.push({ done: true, text: districtName ? `Joined ${districtName}` : "Signed in" });
    steps.push({ done: !waitingForClass, text: waitingForClass ? "Your teacher adds you to your classes" : "You're in your classes" });
  } else if (extension?.missing) {
    $("join-done-text").textContent = "One more step: AntiBlocked isn't on this browser yet.";
    steps.push({ done: true, text: districtName ? `Joined ${districtName}` : "Signed in" });
    steps.push({ done: false, text: "Add the AntiBlocked extension (your school may add it for you)" });
    steps.push({ done: false, text: "Click the AntiBlocked icon and choose Sign in with Google" });
  } else {
    $("join-done-text").textContent = `You joined, but the extension didn't connect${extension?.error ? `: ${extension.error}` : "."} Click the AntiBlocked icon and choose Sign in with Google.`;
  }
  $("join-done-steps").innerHTML = "";
  steps.forEach((step, index) => {
    const li = document.createElement("li");
    li.className = step.done ? "done" : "";
    const badge = document.createElement("b");
    badge.textContent = step.done ? "✓" : String(index + 1);
    li.append(badge, document.createTextNode(step.text));
    $("join-done-steps").appendChild(li);
  });
  show("join-done");
}

async function startOver() {
  await signOut(auth).catch(() => {});
  setStatus("");
  if (invite || !token) {
    show("join-card");
    signInWithGoogle();
  } else {
    load();
  }
}

$("google-btn").addEventListener("click", signInWithGoogle);
$("switch-account-btn").addEventListener("click", startOver);
$("problem-retry-btn").addEventListener("click", startOver);

load();
