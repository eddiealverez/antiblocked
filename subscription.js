import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getDatabase, ref, get, set } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import * as config from "./firebase-config.js";
import { normalizeSlug, slugProblem, suggestSlug, districtUrl } from "./district-address.js";

const app = initializeApp(config.firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
// The API is deployed with the site (web/api on Vercel), so by default it's this same origin.
const API = String(config.apiBaseUrl || (/^https?:$/.test(location.protocol) ? location.origin : "")).replace(/\/+$/, "");

const $ = (id) => document.getElementById(id);
const els = {
  planView: $("plan-view"),
  resultView: $("result-view"),
  banner: $("page-banner"),
  activePlan: $("active-plan"),
  activeTitle: $("active-plan-title"),
  activeSub: $("active-plan-sub"),
  manageBtn: $("manage-billing-btn"),
  form: $("checkout-form"),
  accountHint: $("account-hint"),
  accountFields: $("account-fields"),
  signedInRow: $("signed-in-row"),
  signedInEmail: $("signed-in-email"),
  switchAccount: $("switch-account-btn"),
  email: $("email"),
  password: $("password"),
  detailsTitle: $("details-title"),
  districtName: $("district-name"),
  districtSlug: $("district-slug"),
  districtSlugHint: $("district-slug-hint"),
  teacherName: $("teacher-name"),
  subject: $("teacher-subject"),
  className: $("class-name"),
  students: $("students"),
  studentsHint: $("students-hint"),
  sumPlan: $("sum-plan"),
  sumStudents: $("sum-students"),
  sumUnit: $("sum-unit"),
  sumTotal: $("sum-total"),
  summaryNote: $("summary-note"),
  payBtn: $("pay-btn"),
  payLabel: $("pay-btn-label"),
  status: $("form-status"),
  resultIco: $("result-ico"),
  resultTitle: $("result-title"),
  resultText: $("result-text"),
  resultCode: $("result-code"),
  resultCodeValue: $("result-code-value"),
  resultPrimary: $("result-primary"),
  resultRetry: $("result-retry")
};

// Defaults match the server; the server's numbers win once loaded.
const pricing = {
  interval: "year",
  currency: "usd",
  plans: {
    district: {
      id: "district", name: "District plan", unitAmount: 900, minStudents: 1, maxStudents: 100000,
      tiers: [
        { from: 1, upTo: 4999, unitAmount: 900 },
        { from: 5000, upTo: 9999, unitAmount: 800 },
        { from: 10000, upTo: null, unitAmount: 300 }
      ]
    },
    teacher: { id: "teacher", name: "Teacher plan", unitAmount: 350, minStudents: 1, maxStudents: 40 }
  }
};
const DEFAULT_STUDENTS = { district: 500, teacher: 30 };

let selectedPlan = "district";
// District address check state (see "district address" below).
let slugEdited = false;
const slugState = { slug: "", taken: false };
let slugTimer = null;
let currentUser = null;
let authReady;
const authReadyPromise = new Promise((resolve) => { authReady = resolve; });

// ---------------------------------------------------------------- helpers

const money = (cents) => (cents / 100).toLocaleString(undefined, { style: "currency", currency: pricing.currency.toUpperCase() });

function icon(name) {
  return `<svg class="ico"><use href="#i-${name}"/></svg>`;
}

function showBanner(kind, text) {
  els.banner.className = `sp-banner ${kind}`;
  els.banner.innerHTML = `${icon(kind === "info" ? "info" : "alert")}<span></span>`;
  els.banner.querySelector("span").textContent = text;
}

function setStatus(text, kind = "error") {
  els.status.className = `sp-status ${text ? kind : ""}`;
  els.status.textContent = text || "";
}

function setBusy(busy, label) {
  els.payBtn.disabled = busy || !API;
  els.payBtn.classList.toggle("busy", busy);
  els.payLabel.textContent = label || "Continue to payment";
}

async function api(action, payload = {}) {
  if (!API) throw new Error("Checkout isn't set up yet. Contact sales to subscribe.");
  let res;
  try {
    res = await fetch(`${API}/api/billing`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...payload })
    });
  } catch {
    throw new Error("Couldn't reach the payment server. Check your connection and try again.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Something went wrong. Try again.");
  return body;
}

function friendlyAuthError(error) {
  switch (error?.code) {
    case "auth/invalid-email": return "Enter a valid email address.";
    case "auth/weak-password": return "Use a password with at least 6 characters.";
    case "auth/wrong-password":
    case "auth/invalid-credential":
    case "auth/invalid-login-credentials":
      return "That email already has an account, and the password doesn't match. Enter its password to continue.";
    case "auth/too-many-requests": return "Too many attempts. Wait a minute and try again.";
    case "auth/network-request-failed": return "Network error. Check your connection and try again.";
    default: return error?.message || "Couldn't create your account.";
  }
}

// ---------------------------------------------------------------- pricing + plan picker

/** Volume pricing: every student pays the rate of the tier the total falls in. */
function unitAmountFor(plan, students) {
  if (!plan.tiers?.length) return plan.unitAmount;
  let amount = plan.tiers[0].unitAmount;
  for (const tier of plan.tiers) if (students >= tier.from) amount = tier.unitAmount;
  return amount;
}

function tierRange(tier) {
  return tier.upTo == null
    ? `${tier.from.toLocaleString()}+ students`
    : `${tier.from.toLocaleString()}–${tier.upTo.toLocaleString()} students`;
}

function renderTiers() {
  document.querySelectorAll("[data-tiers]").forEach((box) => {
    const plan = pricing.plans[box.dataset.tiers];
    box.innerHTML = "";
    if (!plan?.tiers?.length) return;
    const n = selectedPlan === plan.id ? studentCount() : 0;
    for (const tier of plan.tiers) {
      const row = document.createElement("div");
      const active = n >= tier.from && (tier.upTo == null || n <= tier.upTo);
      row.className = `sp-tier${active ? " active" : ""}`;
      row.innerHTML = "<span></span><strong></strong>";
      row.querySelector("span").textContent = tierRange(tier);
      row.querySelector("strong").textContent = `${money(tier.unitAmount)} each`;
      box.appendChild(row);
    }
  });
}

function applyPricing() {
  document.querySelectorAll("[data-price]").forEach((el) => {
    const plan = pricing.plans[el.dataset.price];
    if (plan) el.textContent = money(plan.unitAmount);
  });
  document.querySelectorAll("[data-price-from]").forEach((el) => {
    const plan = pricing.plans[el.dataset.priceFrom];
    if (plan) el.textContent = money(Math.min(...(plan.tiers || [plan]).map((t) => t.unitAmount)));
  });
  document.querySelectorAll("[data-max]").forEach((el) => {
    const plan = pricing.plans[el.dataset.max];
    if (plan) el.textContent = String(plan.maxStudents);
  });
  document.querySelectorAll("[data-interval]").forEach((el) => { el.textContent = pricing.interval; });
  document.querySelectorAll("[data-interval-word]").forEach((el) => { el.textContent = pricing.interval === "month" ? "monthly" : "yearly"; });
}

function selectPlan(planId, { keepStudents = false } = {}) {
  if (!pricing.plans[planId]) planId = "district";
  selectedPlan = planId;
  const plan = pricing.plans[planId];
  const isTeacher = planId === "teacher";

  document.querySelectorAll(".sp-plan").forEach((btn) => {
    const on = btn.dataset.plan === planId;
    btn.setAttribute("aria-checked", String(on));
    btn.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll(".teacher-only").forEach((el) => el.classList.toggle("hidden", !isTeacher));
  document.querySelectorAll(".district-only").forEach((el) => el.classList.toggle("hidden", isTeacher));
  els.detailsTitle.textContent = isTeacher ? "Classroom details" : "District details";
  els.email.placeholder = isTeacher ? "teacher@school.edu" : "admin@district.edu";
  els.districtName.placeholder = isTeacher ? "Lincoln High School" : "Riverbend School District";
  els.students.max = String(plan.maxStudents);
  els.studentsHint.textContent = isTeacher
    ? `Up to ${plan.maxStudents} students. Change it later in billing.`
    : "Change it later in billing.";
  els.summaryNote.textContent = isTeacher
    ? "Your classroom is created as soon as payment goes through."
    : "District plans are reviewed by AntiBlocked before your dashboard opens, usually within one business day.";

  const current = Number(els.students.value);
  if (!keepStudents || !current || current > plan.maxStudents) els.students.value = String(Math.min(DEFAULT_STUDENTS[planId], plan.maxStudents));
  updateSummary();
}

function studentCount() {
  const n = Math.floor(Number(els.students.value));
  return Number.isFinite(n) ? n : 0;
}

function updateSummary() {
  const plan = pricing.plans[selectedPlan];
  const n = studentCount();
  const valid = n >= plan.minStudents && n <= plan.maxStudents;
  els.sumPlan.textContent = plan.name;
  els.sumStudents.textContent = valid ? n.toLocaleString() : "—";
  const unit = unitAmountFor(plan, valid ? n : plan.minStudents);
  els.sumUnit.textContent = money(unit);
  els.sumTotal.textContent = valid ? money(unit * n) : "—";
  renderTiers();

  // Point out the next volume tier, and say so plainly when more students would cost less.
  const hint = $("tier-hint");
  const next = valid ? plan.tiers?.find((t) => t.from > n && t.unitAmount < unit) : null;
  if (!next || next.from > plan.maxStudents) {
    hint.classList.add("hidden");
  } else {
    const nextTotal = next.unitAmount * next.from;
    const more = next.from - n;
    hint.textContent = nextTotal <= unit * n
      ? `Adding ${more.toLocaleString()} more student${more === 1 ? "" : "s"} drops the price to ${money(next.unitAmount)} each and lowers your total to ${money(nextTotal)}.`
      : `At ${next.from.toLocaleString()}+ students the price drops to ${money(next.unitAmount)} each.`;
    hint.classList.remove("hidden");
  }
}

document.querySelectorAll(".sp-plan").forEach((btn) => {
  btn.addEventListener("click", () => selectPlan(btn.dataset.plan, { keepStudents: true }));
});
document.querySelector(".sp-plans").addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const next = selectedPlan === "district" ? "teacher" : "district";
  selectPlan(next, { keepStudents: true });
  document.querySelector(`.sp-plan[data-plan="${next}"]`).focus();
});
els.students.addEventListener("input", () => {
  els.students.classList.remove("invalid");
  updateSummary();
});
els.form.addEventListener("input", (event) => {
  if (event.target.classList?.contains("invalid")) event.target.classList.remove("invalid");
  if (els.status.classList.contains("error")) setStatus("");
});

// ---------------------------------------------------------------- account state

function renderAccount() {
  const signedIn = Boolean(currentUser);
  els.accountFields.classList.toggle("hidden", signedIn);
  els.signedInRow.classList.toggle("hidden", !signedIn);
  els.accountHint.textContent = signedIn
    ? "Your plan will be attached to this account."
    : "You'll use this email and password to sign in to the dashboard.";
  if (signedIn) els.signedInEmail.textContent = currentUser.email || "your account";
}

async function loadBillingStatus() {
  els.activePlan.classList.add("hidden");
  if (!currentUser || !API) return;
  try {
    const status = await api("status", { idToken: await currentUser.getIdToken() });
    if (status.status === "none" || status.status === "checkout_started") return;
    const plan = pricing.plans[status.plan]?.name || "Your plan";
    const active = status.status === "active";
    els.activeTitle.textContent = active
      ? `${plan} is active`
      : `${plan} is ${String(status.status).replace(/_/g, " ")}`;
    els.activeSub.textContent = active
      ? `${Number(status.students || 0).toLocaleString()} students, billed ${status.interval === "month" ? "monthly" : "yearly"}. Change seats, payment method or cancel in Stripe.`
      : "Update your payment method in Stripe to keep access.";
    els.manageBtn.classList.toggle("hidden", !status.canManage);
    els.activePlan.classList.remove("hidden");
  } catch {
    // Not fatal: the checkout form still works.
  }
}

els.switchAccount.addEventListener("click", async () => {
  await signOut(auth);
  els.email.value = "";
  els.password.value = "";
  els.email.focus();
});

els.manageBtn.addEventListener("click", async () => {
  els.manageBtn.disabled = true;
  try {
    const { url } = await api("portal", { idToken: await currentUser.getIdToken() });
    window.location.assign(url);
  } catch (error) {
    showBanner("error", error.message);
    els.manageBtn.disabled = false;
  }
});

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  authReady();
  renderAccount();
  loadBillingStatus();
});

// ---------------------------------------------------------------- checkout

function validate() {
  const isTeacher = selectedPlan === "teacher";
  const plan = pricing.plans[selectedPlan];
  const problems = [];
  const mark = (el, message) => { el.classList.add("invalid"); problems.push({ el, message }); };

  if (!currentUser) {
    if (!/^\S+@\S+\.\S+$/.test(els.email.value.trim())) mark(els.email, "Enter a valid email address.");
    if (els.password.value.length < 6) mark(els.password, "Use a password with at least 6 characters.");
  }
  if (!els.districtName.value.trim()) mark(els.districtName, "Enter your district or school name.");
  if (!isTeacher) {
    const problem = slugProblem(normalizeSlug(els.districtSlug.value)) || (slugState.taken ? `${slugState.slug}.antiblocked.com is taken. Try another address.` : "");
    if (problem) mark(els.districtSlug, problem);
  }
  if (isTeacher && !els.teacherName.value.trim()) mark(els.teacherName, "Enter your name.");
  if (isTeacher && !els.className.value.trim()) mark(els.className, "Enter a classroom name.");
  const n = studentCount();
  if (n < plan.minStudents || n > plan.maxStudents || String(n) !== String(Number(els.students.value))) {
    mark(els.students, `${plan.name} supports ${plan.minStudents.toLocaleString()}–${plan.maxStudents.toLocaleString()} students.`);
  }
  if (problems.length) {
    problems[0].el.focus();
    setStatus(problems[0].message);
    return false;
  }
  return true;
}

async function ensureAccount() {
  if (currentUser) return currentUser;
  const email = els.email.value.trim().toLowerCase();
  const password = els.password.value;
  try {
    return (await createUserWithEmailAndPassword(auth, email, password)).user;
  } catch (error) {
    if (error?.code !== "auth/email-already-in-use") throw new Error(friendlyAuthError(error));
  }
  // Coming back to finish an earlier checkout: sign in with the same details.
  try {
    return (await signInWithEmailAndPassword(auth, email, password)).user;
  } catch (error) {
    throw new Error(friendlyAuthError(error));
  }
}

async function ensureProfile(user) {
  const profileRef = ref(db, `users/${user.uid}`);
  const snap = await get(profileRef);
  if (snap.exists()) return;
  await set(profileRef, {
    email: String(user.email || "").toLowerCase(),
    displayName: selectedPlan === "teacher" ? els.teacherName.value.trim() : "District Administrator",
    role: selectedPlan === "teacher" ? "teacher" : "admin",
    approved: false,
    billingStatus: "checkout",
    districtId: null,
    districtName: els.districtName.value.trim(),
    updatedAt: Date.now()
  });
}

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus("");
  if (!API) {
    setStatus("Checkout isn't set up yet. Contact sales to subscribe.");
    return;
  }
  if (!validate()) return;

  setBusy(true, currentUser ? "Starting checkout…" : "Creating your account…");
  try {
    const user = await ensureAccount();
    await ensureProfile(user);
    setBusy(true, "Opening Stripe…");
    const { url } = await api("checkout", {
      idToken: await user.getIdToken(),
      plan: selectedPlan,
      students: studentCount(),
      details: {
        districtName: els.districtName.value.trim(),
        districtSlug: normalizeSlug(els.districtSlug.value),
        teacherName: els.teacherName.value.trim(),
        className: els.className.value.trim(),
        subject: els.subject.value
      }
    });
    saveDraft();
    window.location.assign(url);
  } catch (error) {
    setStatus(error.message || "Couldn't start checkout.");
    setBusy(false);
  }
});

// Keep the form (never the password) so a cancelled checkout doesn't lose it.
const DRAFT_KEY = "antiblocked.checkoutDraft";
function saveDraft() {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
      plan: selectedPlan,
      email: els.email.value.trim(),
      districtName: els.districtName.value,
      districtSlug: els.districtSlug.value,
      teacherName: els.teacherName.value,
      className: els.className.value,
      subject: els.subject.value,
      students: els.students.value
    }));
  } catch { /* storage blocked */ }
}
function restoreDraft() {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null");
    if (!draft) return false;
    selectPlan(draft.plan);
    els.email.value = draft.email || "";
    els.districtName.value = draft.districtName || "";
    els.districtSlug.value = draft.districtSlug || "";
    slugEdited = Boolean(draft.districtSlug);
    els.teacherName.value = draft.teacherName || "";
    els.className.value = draft.className || "";
    if (draft.subject) els.subject.value = draft.subject;
    if (draft.students) els.students.value = draft.students;
    updateSummary();
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- return from Stripe

function showResult({ state, title, text, code, codeLabel, primary, retry }) {
  els.planView.classList.add("hidden");
  els.resultView.classList.remove("hidden");
  els.resultIco.className = `sp-result-ico ${state}`;
  els.resultIco.innerHTML = state === "loading"
    ? '<span class="sp-spinner"></span>'
    : icon(state === "ok" ? "check" : state === "wait" ? "info" : "alert");
  els.resultTitle.textContent = title;
  els.resultText.textContent = text;
  els.resultCode.classList.toggle("hidden", !code);
  els.resultCodeValue.textContent = code || "";
  els.resultCode.querySelector("span").textContent = codeLabel || "Your sign-in page";
  els.resultCodeValue.style.wordBreak = "break-all";
  els.resultPrimary.classList.toggle("hidden", !primary);
  if (primary) {
    els.resultPrimary.textContent = primary.label;
    els.resultPrimary.href = primary.href;
  }
  els.resultRetry.classList.toggle("hidden", !retry);
}

async function confirmReturn(sessionId) {
  showResult({ state: "loading", title: "Confirming your payment…", text: "This only takes a moment." });
  await authReadyPromise;
  if (!currentUser) {
    showResult({
      state: "bad",
      title: "Sign in to finish",
      text: "Your payment went to Stripe, but this browser isn't signed in to the account that started it. Sign in, then open this page again.",
      primary: { label: "Go to sign in", href: "./index.html" }
    });
    return;
  }

  for (let attempt = 0; attempt < 8; attempt += 1) {
    let result;
    try {
      result = await api("confirm", { idToken: await currentUser.getIdToken(), sessionId });
    } catch (error) {
      showResult({ state: "bad", title: "We couldn't confirm your payment", text: error.message, retry: true, primary: { label: "Back to sign in", href: "./index.html" } });
      return;
    }
    if (result.activated) {
      try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
      history.replaceState(null, "", "./subscription.html");
      if (result.plan === "teacher") {
        showResult({
          state: "ok",
          title: "Your classroom is ready",
          text: `Payment received. ${result.className || "Your classroom"} is set up. Share this student link: students open it and sign in with Google, then you add them to your classroom from the dashboard.`,
          code: result.studentInvite ? `www.antiblocked.com/join.html?invite=${result.studentInvite}` : undefined,
          codeLabel: "Student link",
          primary: { label: "Go to dashboard", href: "./index.html" }
        });
      } else {
        showResult({
          state: "ok",
          title: "Payment received",
          text: `Thanks! ${result.districtName || "Your district"} is now waiting for a quick review by AntiBlocked. Your dashboard opens automatically once it's approved, usually within one business day.${result.districtUrl ? " Your district's sign-in page:" : ""}`,
          code: result.districtUrl ? result.districtUrl.replace(/^https:\/\//, "") : undefined,
          primary: { label: result.districtUrl ? "Open your sign-in page" : "Go to dashboard", href: result.districtUrl || "./index.html" }
        });
      }
      return;
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  showResult({
    state: "wait",
    title: "Payment is processing",
    text: "Stripe hasn't confirmed the payment yet. Your plan turns on automatically once it does. You can close this page.",
    retry: true,
    primary: { label: "Go to dashboard", href: "./index.html" }
  });
}

els.resultRetry.addEventListener("click", () => {
  const sessionId = new URLSearchParams(location.search).get("session_id");
  if (sessionId) confirmReturn(sessionId);
});

// ---------------------------------------------------------------- start

async function loadPricing() {
  if (!API) return;
  try {
    const cfg = await api("config");
    pricing.interval = cfg.interval || pricing.interval;
    pricing.currency = cfg.currency || pricing.currency;
    for (const plan of cfg.plans || []) if (pricing.plans[plan.id]) pricing.plans[plan.id] = plan;
    applyPricing();
    selectPlan(selectedPlan, { keepStudents: true });
  } catch {
    // Keep the defaults.
  }
}

const params = new URLSearchParams(location.search);
applyPricing();
selectPlan(params.get("plan") === "teacher" ? "teacher" : "district");
setBusy(false);

if (!API) {
  showBanner("warn", "Online checkout isn't turned on yet. To subscribe now, contact sales.");
} else if (params.get("checkout") === "cancelled") {
  restoreDraft();
  showBanner("info", "Checkout was cancelled and you weren't charged. Your details are still here when you're ready.");
}

loadPricing();
if (params.get("checkout") === "success" && params.get("session_id")) {
  confirmReturn(params.get("session_id"));
}

// ---------------------------------------------------------------- district address

// The address follows the district name ("Council Rock School District" → crsd)
// until the person types their own, and is checked against taken addresses as they type.

function setSlugHint(text, tone = "") {
  els.districtSlugHint.textContent = text;
  els.districtSlugHint.classList.toggle("is-ok", tone === "ok");
  els.districtSlugHint.classList.toggle("is-bad", tone === "bad");
}

function checkSlugSoon() {
  clearTimeout(slugTimer);
  const slug = normalizeSlug(els.districtSlug.value);
  els.districtSlug.classList.remove("invalid");
  slugState.slug = slug;
  slugState.taken = false;
  if (!slug) {
    setSlugHint("Your teachers and admins sign in here, on a page with your district's name.");
    return;
  }
  const problem = slugProblem(slug);
  if (problem) {
    setSlugHint(problem, "bad");
    return;
  }
  setSlugHint(`Checking ${slug}.antiblocked.com…`);
  slugTimer = setTimeout(async () => {
    try {
      const snap = await get(ref(db, `districtSlugs/${slug}`));
      if (normalizeSlug(els.districtSlug.value) !== slug) return;
      const mine = snap.exists() && currentUser && snap.val()?.ownerUid === currentUser.uid;
      slugState.taken = snap.exists() && !mine;
      if (slugState.taken) setSlugHint(`${slug}.antiblocked.com is taken. Try another address.`, "bad");
      else setSlugHint(`${districtUrl(slug).replace(/^https:\/\//, "")} is available.`, "ok");
    } catch {
      setSlugHint(`${slug}.antiblocked.com — we'll confirm it's free at checkout.`);
    }
  }, 350);
}

els.districtName.addEventListener("input", () => {
  if (slugEdited || selectedPlan === "teacher") return;
  els.districtSlug.value = suggestSlug(els.districtName.value);
  checkSlugSoon();
});
els.districtSlug.addEventListener("input", () => {
  slugEdited = els.districtSlug.value.trim() !== "";
  checkSlugSoon();
});
els.districtSlug.addEventListener("blur", () => {
  const clean = normalizeSlug(els.districtSlug.value);
  if (clean !== els.districtSlug.value) els.districtSlug.value = clean;
});
if (els.districtSlug.value) checkSlugSoon();
