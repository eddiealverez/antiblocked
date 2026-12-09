import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getDatabase, ref, get, set, update, push } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

const inviteHeadline = document.getElementById("invite-headline");
const inviteFormCard = document.getElementById("invite-form-card");
const inviteEmail = document.getElementById("invite-email");
const invitePassword = document.getElementById("invite-password");
const inviteTeacherFields = document.getElementById("invite-teacher-fields");
const inviteTeacherName = document.getElementById("invite-teacher-name");
const inviteClassName = document.getElementById("invite-class-name");
const inviteClassSubject = document.getElementById("invite-class-subject");
const inviteAdminFields = document.getElementById("invite-admin-fields");
const inviteFirstName = document.getElementById("invite-first-name");
const inviteLastName = document.getElementById("invite-last-name");
const acceptInviteBtn = document.getElementById("accept-invite-btn");
const inviteStatus = document.getElementById("invite-status");

const token = new URLSearchParams(window.location.search).get("token") || "";
let invite = null;
let teacherAccountUid = null;
let teacherAccountEmail = "";

// tone: "" while working, "ok" when done, "bad" for a problem.
function setStatus(message, tone = "") {
  inviteStatus.textContent = message;
  inviteStatus.className = `pg-status${tone ? ` ${tone}` : ""}`;
}

// The invite can't be used: a clear card instead of the form.
function showProblem(title) {
  document.getElementById("invite-title").textContent = "Invite unavailable";
  inviteHeadline.textContent = "";
  document.getElementById("invite-problem-title").textContent = title;
  document.getElementById("invite-problem").classList.remove("hidden");
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function generateClassCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i += 1) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

async function loadInvite() {
  if (!token) {
    inviteFormCard.classList.add("hidden");
    showProblem("This invite link isn't complete");
    return;
  }

  const snap = await get(ref(db, `inviteTokens/${token}`));
  invite = snap.val();

  if (!invite || invite.used) {
    inviteFormCard.classList.add("hidden");
    showProblem("This invite has already been used");
    return;
  }

  if ((invite.expiresAt || 0) < Date.now()) {
    inviteFormCard.classList.add("hidden");
    showProblem("This invite has expired");
    return;
  }

  const roleName = invite.role === "admin" ? "District Administrator" : "Teacher";
  document.getElementById("invite-title").textContent = `Join ${invite.districtName || "your district"}`;
  inviteHeadline.textContent = invite.role === "admin"
    ? "You've been invited to help run your district on AntiBlocked. Create your account to get started."
    : "You've been invited to teach with AntiBlocked. Create your account, then set up your first class.";
  document.getElementById("invite-role-chip").textContent = roleName;
  document.querySelector("#invite-district-chip span").textContent = invite.districtName || "District";
  document.getElementById("invite-chips").classList.remove("hidden");
  document.getElementById("invite-steps").classList.toggle("hidden", invite.role === "admin");
  inviteEmail.value = invite.email || "";
  // The database only accepts the invite for the address it was sent to.
  inviteEmail.disabled = Boolean(invite.email);
  inviteTeacherFields.classList.add("hidden");
  inviteAdminFields.classList.toggle("hidden", invite.role !== "admin");
  if (invite.role === "teacher") {
    acceptInviteBtn.textContent = "Create account";
  }
}

async function acceptInvite() {
  if (!invite) return;

  const email = normalizeEmail(inviteEmail.value);
  const password = String(invitePassword.value || "");
  if (!email || !password) {
    setStatus("Enter your email and a password.", "bad");
    return;
  }

  if (invite.role === "teacher") {
    if (!teacherAccountUid) {
      setStatus("Creating account...");
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      teacherAccountUid = credential.user.uid;
      teacherAccountEmail = email;

      await set(ref(db, `users/${teacherAccountUid}`), {
        email,
        displayName: "Teacher",
        role: "teacher",
        approved: true,
        districtId: invite.districtId,
        districtName: invite.districtName || "District",
        inviteToken: token,
        updatedAt: Date.now()
      });

      inviteTeacherFields.classList.remove("hidden");
      document.getElementById("invite-account-fields").classList.add("hidden");
      document.getElementById("invite-step-1").className = "pg-step done";
      document.getElementById("invite-step-2").className = "pg-step on";
      inviteEmail.disabled = true;
      invitePassword.disabled = true;
      acceptInviteBtn.textContent = "Create class";
      setStatus("Account created. Now set up your first class.", "ok");
      return;
    }

    const displayName = String(inviteTeacherName.value || "").trim();
    const className = String(inviteClassName.value || "").trim();
    const classType = String(inviteClassSubject.value || "").trim() || "Other";
    if (!displayName || !className) {
      setStatus("Enter your name and a class name.", "bad");
      return;
    }

    await set(ref(db, `users/${teacherAccountUid}`), {
      email: teacherAccountEmail,
      displayName,
      role: "teacher",
      approved: true,
      districtId: invite.districtId,
      districtName: invite.districtName || "District",
      inviteToken: token,
      updatedAt: Date.now()
    });

    const classId = push(ref(db, "classrooms")).key;
    await set(ref(db, `classrooms/${classId}`), {
      classId,
      classCode: generateClassCode(),
      className,
      classType,
      teacherId: teacherAccountUid,
      teacherName: displayName,
      districtId: invite.districtId,
      districtName: invite.districtName || "District",
      createdAt: Date.now(),
      settings: {
        blockedDomains: [],
        blockedCategories: [],
        allowedLinks: ["antonkrupinski.com"],
        showScreenWatchStatus: false,
        testModeEnabled: false,
        testModeAllowedLinks: []
      },
      commands: {}
    });

    await update(ref(db, `users/${teacherAccountUid}`), {
      activeClassId: classId,
      updatedAt: Date.now()
    });

    await update(ref(db, `inviteTokens/${token}`), { used: true, usedAt: Date.now(), usedByUid: teacherAccountUid });
    await update(ref(db, `districtInvites/${invite.districtId}/${token}`), { used: true, usedAt: Date.now(), usedByUid: teacherAccountUid });
    setStatus("Your class is ready. Taking you to your dashboard…", "ok");
    setTimeout(() => {
      window.location.href = "./index.html";
    }, 1000);
    return;
  } else {
    const firstName = String(inviteFirstName.value || "").trim();
    const lastName = String(inviteLastName.value || "").trim();
    if (!firstName || !lastName) {
      setStatus("Enter your first and last name.", "bad");
      return;
    }

    setStatus("Creating account...");
    const credential = await createUserWithEmailAndPassword(auth, email, password);

    await set(ref(db, `users/${credential.user.uid}`), {
      email,
      displayName: `${firstName} ${lastName}`.trim(),
      role: "admin",
      approved: true,
      districtId: invite.districtId,
      districtName: invite.districtName || "District",
      inviteToken: token,
      updatedAt: Date.now()
    });

    await update(ref(db, `inviteTokens/${token}`), { used: true, usedAt: Date.now(), usedByUid: credential.user.uid });
    await update(ref(db, `districtInvites/${invite.districtId}/${token}`), { used: true, usedAt: Date.now(), usedByUid: credential.user.uid });
    setStatus("Account created. Taking you to your dashboard…", "ok");
    setTimeout(() => {
      window.location.href = "./index.html";
    }, 1000);
    return;
  }
}

acceptInviteBtn.addEventListener("click", () => {
  acceptInvite().catch((error) => {
    setStatus(error?.message || "Couldn't accept the invite. Try again.", "bad");
  });
});

loadInvite().catch((error) => {
  inviteHeadline.textContent = error?.message || "Failed to load invite.";
  inviteFormCard.classList.add("hidden");
});
