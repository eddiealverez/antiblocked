// Stripe subscriptions for AntiBlocked plans.
// Prices are decided here (never by the browser). Accounts are only activated
// after Stripe reports the Checkout Session as paid, either when the buyer
// returns to the site (action "confirm") or through the Stripe webhook.
import crypto from "node:crypto";
import { HttpError } from "./unblock-core.js";
import { normalizeSlug, slugProblem, districtUrl } from "../../district-address.js";

const STRIPE_API = "https://api.stripe.com/v1";

/**
 * Volume tiers: "minStudents:cents,...". Every student is billed at the rate of
 * the tier the total falls in. Default: 1–4,999 $9.00, 5,000–9,999 $8.00, 10,000+ $3.00.
 */
export function parseTiers(spec) {
  const tiers = String(spec || "1:900,5000:800,10000:300")
    .split(",")
    .map((part) => part.split(":").map((n) => Math.floor(Number(n))))
    .filter(([from, cents]) => from >= 1 && cents >= 0)
    .sort((a, b) => a[0] - b[0])
    .map(([from, unitAmount]) => ({ from, unitAmount }));
  if (!tiers.length || tiers[0].from !== 1) throw new HttpError(500, "DISTRICT_TIERS must start at 1 student.");
  return tiers.map((tier, i) => ({ ...tier, upTo: tiers[i + 1] ? tiers[i + 1].from - 1 : null }));
}

export function unitAmountFor(plan, students) {
  if (!plan.tiers) return plan.unitAmount;
  let amount = plan.tiers[0].unitAmount;
  for (const tier of plan.tiers) if (students >= tier.from) amount = tier.unitAmount;
  return amount;
}

export function plans(env) {
  const interval = ["month", "year"].includes(env.BILLING_INTERVAL) ? env.BILLING_INTERVAL : "year";
  const districtTiers = parseTiers(env.DISTRICT_TIERS);
  return {
    interval,
    currency: "usd",
    district: {
      id: "district",
      name: "District plan",
      unitAmount: districtTiers[0].unitAmount,
      tiers: districtTiers,
      minStudents: 1,
      maxStudents: Number(env.DISTRICT_MAX_STUDENTS || 100000)
    },
    teacher: {
      id: "teacher",
      name: "Teacher plan",
      unitAmount: Number(env.TEACHER_PRICE_CENTS || 350),
      minStudents: 1,
      maxStudents: Number(env.TEACHER_MAX_STUDENTS || 40)
    }
  };
}

// ---------------------------------------------------------------- helpers

function clean(value, max = 120) {
  return String(value ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
}

function siteUrl(env) {
  const url = String(env.SITE_URL || "").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(url)) throw new HttpError(500, "Server is missing SITE_URL.");
  return url;
}

/** Stripe wants application/x-www-form-urlencoded with bracketed nesting. */
export function formEncode(obj, prefix = "", out = []) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === "object") formEncode(value, name, out);
    else out.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
  }
  return out.join("&");
}

async function stripe(env, deps, method, path, params) {
  if (env.MOCK_STRIPE === "1" && deps.mockStripe) return deps.mockStripe(method, path, params);
  if (!env.STRIPE_SECRET_KEY) throw new HttpError(500, "Server is missing STRIPE_SECRET_KEY.");
  const query = method === "GET" && params ? `?${formEncode(params)}` : "";
  const res = await deps.fetch(`${STRIPE_API}${path}${query}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: method === "GET" || !params ? undefined : formEncode(params)
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, body?.error?.message || `Stripe ${method} ${path} failed.`);
  return body;
}

async function rtdb(env, deps, method, path, body) {
  const base = String(env.FIREBASE_DATABASE_URL || "").replace(/\/+$/, "");
  if (!base) throw new HttpError(500, "Server is missing FIREBASE_DATABASE_URL.");
  const auth = env.FIREBASE_DB_SECRET ? `?auth=${encodeURIComponent(env.FIREBASE_DB_SECRET)}` : "";
  const res = await deps.fetch(`${base}${path}.json${auth}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (!res.ok) throw new HttpError(502, `Database ${method} ${path} failed: ${res.status}`);
  return res.json();
}

async function verifyUser(env, deps, idToken) {
  if (!idToken) throw new HttpError(401, "Sign in first.");
  if (env.MOCK_AUTH === "1" && deps.mockAuth) {
    const uid = deps.mockAuth(idToken);
    return { uid, email: `${uid}@example.test` };
  }
  const res = await deps.fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY || "")}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken }) }
  );
  const body = await res.json().catch(() => ({}));
  const user = body?.users?.[0];
  if (!res.ok || !user?.localId) throw new HttpError(401, "Your sign-in expired. Sign in again.");
  return { uid: user.localId, email: String(user.email || "").toLowerCase() };
}

/** Same session id always gives the same code, so a repeated activation is harmless. */
function codeFrom(seed, length) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.createHash("sha256").update(seed).digest();
  let code = "";
  for (let i = 0; i < length; i += 1) code += chars[bytes[i] % chars.length];
  return code;
}

function keyFrom(prefix, seed) {
  return `${prefix}_${crypto.createHash("sha256").update(seed).digest("hex").slice(0, 20)}`;
}

// ---------------------------------------------------------------- actions

/**
 * Tiered plans use a saved Stripe Price (so seat changes in the billing portal are
 * re-priced by Stripe). Its lookup key includes the tiers, so new tiers make a new Price.
 */
const priceCache = new Map();
export function clearPriceCache() { priceCache.clear(); }
async function lineItemPrice(env, deps, plan, config) {
  if (!plan.tiers) {
    return {
      price_data: {
        currency: config.currency,
        unit_amount: plan.unitAmount,
        recurring: { interval: config.interval },
        product_data: { name: `AntiBlocked ${plan.name}` }
      }
    };
  }
  const signature = plan.tiers.map((t) => `${t.from}-${t.unitAmount}`).join("_");
  const lookupKey = `antiblocked_${plan.id}_${config.interval}_${config.currency}_${signature}`;
  if (priceCache.has(lookupKey)) return { price: priceCache.get(lookupKey) };

  const found = await stripe(env, deps, "GET", "/prices", { lookup_keys: { 0: lookupKey }, active: "true", limit: 1 });
  let priceId = found?.data?.[0]?.id;
  if (!priceId) {
    const tiers = {};
    plan.tiers.forEach((tier, i) => {
      tiers[i] = { up_to: tier.upTo ?? "inf", unit_amount: tier.unitAmount };
    });
    const created = await stripe(env, deps, "POST", "/prices", {
      currency: config.currency,
      lookup_key: lookupKey,
      recurring: { interval: config.interval, usage_type: "licensed" },
      billing_scheme: "tiered",
      tiers_mode: "volume",
      tiers,
      product_data: { name: `AntiBlocked ${plan.name}` },
      metadata: { plan: plan.id }
    });
    priceId = created.id;
  }
  priceCache.set(lookupKey, priceId);
  return { price: priceId };
}

async function createCheckout(env, deps, body) {
  const user = await verifyUser(env, deps, body.idToken);
  const config = plans(env);
  const plan = config[body.plan];
  if (!plan) throw new HttpError(400, "Choose a plan.");

  const students = Math.floor(Number(body.students));
  if (!Number.isFinite(students) || students < plan.minStudents || students > plan.maxStudents) {
    throw new HttpError(400, `${plan.name} supports ${plan.minStudents}–${plan.maxStudents} students.`);
  }

  const details = body.details || {};
  const metadata = { uid: user.uid, plan: plan.id, districtName: clean(details.districtName) };
  if (!metadata.districtName) throw new HttpError(400, "Enter your district name.");
  if (plan.id === "teacher") {
    metadata.teacherName = clean(details.teacherName);
    metadata.className = clean(details.className);
    metadata.subject = clean(details.subject, 40) || "Other";
    if (!metadata.teacherName || !metadata.className) throw new HttpError(400, "Enter your name and classroom name.");
  } else {
    // The district's own sign-in page: crsd.antiblocked.com.
    const slug = normalizeSlug(details.districtSlug);
    const problem = slugProblem(slug);
    if (problem) throw new HttpError(400, problem);
    const taken = await rtdb(env, deps, "GET", `/districtSlugs/${slug}`);
    if (taken && taken.ownerUid !== user.uid) throw new HttpError(409, `${slug}.antiblocked.com is taken. Try another address.`);
    metadata.districtSlug = slug;
  }

  const base = siteUrl(env);
  const session = await stripe(env, deps, "POST", "/checkout/sessions", {
    mode: "subscription",
    client_reference_id: user.uid,
    customer_email: user.email || undefined,
    allow_promotion_codes: "true",
    billing_address_collection: "auto",
    success_url: `${base}/subscription.html?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/subscription.html?checkout=cancelled&plan=${plan.id}`,
    line_items: { 0: { quantity: students, ...(await lineItemPrice(env, deps, plan, config)) } },
    metadata,
    subscription_data: { metadata }
  });

  await rtdb(env, deps, "PATCH", `/billing/${user.uid}`, {
    plan: plan.id,
    students,
    status: "checkout_started",
    lastSessionId: session.id,
    updatedAt: Date.now()
  });

  return { url: session.url, sessionId: session.id };
}

/**
 * Claims a district web address. If someone else took it between checkout and
 * payment, the next free one (crsd-2, crsd-3…) is used; the admin can change it later.
 */
async function claimSlug(env, deps, wanted, { districtId, name, ownerUid }) {
  for (let n = 1; n <= 20; n += 1) {
    const slug = n === 1 ? wanted : `${wanted.slice(0, 27)}-${n}`;
    const current = await rtdb(env, deps, "GET", `/districtSlugs/${slug}`);
    if (current && current.districtId !== districtId) continue;
    await rtdb(env, deps, "PUT", `/districtSlugs/${slug}`, { districtId, name, ownerUid, createdAt: Date.now() });
    return slug;
  }
  return "";
}

/** Write the district/classroom/user records for a paid Checkout Session. */
export async function activateSession(env, deps, session) {
  const meta = session.metadata || {};
  const uid = meta.uid || session.client_reference_id;
  if (!uid || !meta.plan) throw new HttpError(400, "This checkout isn't an AntiBlocked plan.");
  if (session.status !== "complete" || !["paid", "no_payment_required"].includes(session.payment_status)) {
    return { activated: false, status: session.payment_status || session.status || "unpaid" };
  }

  const existing = await rtdb(env, deps, "GET", `/billing/${uid}`);
  if (existing?.activatedSessionId === session.id) {
    return { activated: true, already: true, ...existing.result };
  }

  const config = plans(env);
  const plan = config[meta.plan];
  const students = Number(session.line_items?.data?.[0]?.quantity || existing?.students || 0);
  const amount = Number(session.amount_total || 0) / 100;
  const now = Date.now();
  const email = String(session.customer_details?.email || session.customer_email || "").toLowerCase();
  const subscription = {
    plan: plan.id,
    pricePerStudent: unitAmountFor(plan, students) / 100,
    interval: config.interval,
    students,
    amount,
    provider: "stripe",
    status: "active",
    stripeCustomerId: session.customer || "",
    stripeSubscriptionId: session.subscription || "",
    paidAt: now
  };

  const districtId = keyFrom("dist", session.id);
  const districtName = meta.districtName || "District";
  // The district's student link (join.html?invite=...): students sign in with Google there.
  const studentInvite = keyFrom("inv", `${session.id}:students`);
  await rtdb(env, deps, "PUT", `/studentInvites/${studentInvite}`, { districtId, districtName, createdAt: now, createdBy: uid });
  let result;

  if (plan.id === "district") {
    const requestId = keyFrom("req", session.id);
    await rtdb(env, deps, "PUT", `/districts/${districtId}`, {
      districtId,
      name: districtName,
      studentInvite,
      createdBy: uid,
      createdAt: now,
      status: "pending",
      subscription
    });
    const slug = meta.districtSlug ? await claimSlug(env, deps, meta.districtSlug, { districtId, name: districtName, ownerUid: uid }) : "";
    if (slug) await rtdb(env, deps, "PATCH", `/districts/${districtId}`, { slug });
    await rtdb(env, deps, "PUT", `/districtRequests/${requestId}`, {
      requestId,
      districtId,
      districtName,
      adminUid: uid,
      adminEmail: email,
      subscription,
      status: "pending",
      createdAt: now
    });
    await rtdb(env, deps, "PATCH", `/users/${uid}`, {
      email,
      displayName: "District Administrator",
      role: "admin",
      approved: false,
      billingStatus: "active",
      districtId,
      districtName,
      updatedAt: now
    });
    result = { plan: "district", districtName, review: true, ...(slug ? { slug, districtUrl: districtUrl(slug) } : {}) };
  } else {
    const classId = keyFrom("class", session.id);
    const classCode = codeFrom(`${session.id}:class`, 6);
    await rtdb(env, deps, "PUT", `/districts/${districtId}`, {
      districtId,
      name: districtName,
      studentInvite,
      createdBy: uid,
      createdAt: now,
      status: "active",
      standalone: true,
      subscription
    });
    await rtdb(env, deps, "PUT", `/classrooms/${classId}`, {
      classId,
      classCode,
      className: meta.className,
      classType: meta.subject || "Other",
      teacherId: uid,
      teacherName: meta.teacherName,
      districtId,
      districtName,
      createdAt: now,
      subscription: { plan: "teacher", maxStudents: plan.maxStudents, purchasedStudents: students },
      settings: {
        blockedDomains: [],
        blockedCategories: [],
        allowedLinks: [],
        showScreenWatchStatus: false,
        testModeEnabled: false,
        testModeAllowedLinks: []
      }
    });
    await rtdb(env, deps, "PATCH", `/users/${uid}`, {
      email,
      displayName: meta.teacherName,
      role: "teacher",
      approved: true,
      billingStatus: "active",
      districtId,
      districtName,
      activeClassId: classId,
      updatedAt: now
    });
    result = { plan: "teacher", districtName, className: meta.className, classCode, studentInvite, review: false };
  }

  await rtdb(env, deps, "PATCH", `/billing/${uid}`, {
    plan: plan.id,
    students,
    amount,
    interval: config.interval,
    status: "active",
    districtId,
    stripeCustomerId: session.customer || "",
    stripeSubscriptionId: session.subscription || "",
    activatedSessionId: session.id,
    result,
    updatedAt: now
  });

  return { activated: true, ...result };
}

async function confirmCheckout(env, deps, body) {
  const user = await verifyUser(env, deps, body.idToken);
  const sessionId = clean(body.sessionId, 200);
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) throw new HttpError(400, "Invalid checkout session.");
  const session = await stripe(env, deps, "GET", `/checkout/sessions/${sessionId}`, { expand: { 0: "line_items" } });
  const owner = session.metadata?.uid || session.client_reference_id;
  if (owner !== user.uid) throw new HttpError(403, "This checkout belongs to a different account.");
  return activateSession(env, deps, session);
}

async function billingPortal(env, deps, body) {
  const user = await verifyUser(env, deps, body.idToken);
  const billing = await rtdb(env, deps, "GET", `/billing/${user.uid}`);
  if (!billing?.stripeCustomerId) throw new HttpError(404, "No subscription found for this account.");
  const portal = await stripe(env, deps, "POST", "/billing_portal/sessions", {
    customer: billing.stripeCustomerId,
    return_url: `${siteUrl(env)}/subscription.html`
  });
  return { url: portal.url };
}

async function billingStatus(env, deps, body) {
  const user = await verifyUser(env, deps, body.idToken);
  const billing = (await rtdb(env, deps, "GET", `/billing/${user.uid}`)) || {};
  return {
    status: billing.status || "none",
    plan: billing.plan || null,
    students: billing.students || 0,
    interval: billing.interval || plans(env).interval,
    canManage: Boolean(billing.stripeCustomerId)
  };
}

export async function handleBillingRequest(body, env, deps = { fetch }) {
  switch (body?.action) {
    case "config": {
      const p = plans(env);
      return {
        interval: p.interval,
        currency: p.currency,
        plans: [p.district, p.teacher].map(({ id, name, unitAmount, tiers, minStudents, maxStudents }) => ({ id, name, unitAmount, tiers: tiers || null, minStudents, maxStudents }))
      };
    }
    case "checkout": return createCheckout(env, deps, body);
    case "confirm": return confirmCheckout(env, deps, body);
    case "portal": return billingPortal(env, deps, body);
    case "status": return billingStatus(env, deps, body);
    default: throw new HttpError(400, "Unknown action.");
  }
}

// ---------------------------------------------------------------- webhook

export function verifyStripeSignature(rawBody, header, secret, toleranceSec = 300, now = Date.now()) {
  if (!secret) throw new HttpError(500, "Server is missing STRIPE_WEBHOOK_SECRET.");
  const parts = Object.fromEntries(
    String(header || "").split(",").map((kv) => kv.split("=")).filter((p) => p.length === 2 && p[0] !== "v1")
  );
  const signatures = String(header || "").split(",").filter((kv) => kv.startsWith("v1=")).map((kv) => kv.slice(3));
  const t = Number(parts.t);
  if (!t || !signatures.length) throw new HttpError(400, "Missing Stripe signature.");
  if (Math.abs(now / 1000 - t) > toleranceSec) throw new HttpError(400, "Stripe signature is too old.");
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  const ok = signatures.some((sig) => sig.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)));
  if (!ok) throw new HttpError(400, "Stripe signature doesn't match.");
  return JSON.parse(rawBody);
}

async function setSubscriptionStatus(env, deps, subscription) {
  const uid = subscription?.metadata?.uid;
  if (!uid) return { ignored: true };
  const billing = await rtdb(env, deps, "GET", `/billing/${uid}`);
  if (!billing || (billing.stripeSubscriptionId && billing.stripeSubscriptionId !== subscription.id)) return { ignored: true };
  const status = subscription.status === "active" || subscription.status === "trialing" ? "active" : subscription.status;
  const students = Number(subscription.items?.data?.[0]?.quantity || billing.students || 0);
  await rtdb(env, deps, "PATCH", `/billing/${uid}`, { status, students, updatedAt: Date.now() });
  if (billing.districtId) {
    await rtdb(env, deps, "PATCH", `/districts/${billing.districtId}/subscription`, { status, students });
  }
  await rtdb(env, deps, "PATCH", `/users/${uid}`, { billingStatus: status, updatedAt: Date.now() });
  return { updated: status };
}

/**
 * Trust the event only if its signature checks out, or if Stripe itself returns it
 * when asked by id. (Some hosts re-encode the body, which breaks the signature.)
 */
async function readWebhookEvent(rawBody, signature, env, deps) {
  if (env.MOCK_STRIPE === "1" && deps.mockStripe) return JSON.parse(rawBody);
  if (env.STRIPE_WEBHOOK_SECRET && signature) {
    try {
      return verifyStripeSignature(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
    } catch (error) {
      if (/too old/.test(error.message)) throw error;
    }
  }
  let id;
  try { id = JSON.parse(rawBody)?.id; } catch { /* fall through */ }
  if (!/^evt_[A-Za-z0-9_]+$/.test(String(id || ""))) throw new HttpError(400, "Not a Stripe event.");
  return stripe(env, deps, "GET", `/events/${id}`);
}

export async function handleStripeWebhook(rawBody, signature, env, deps = { fetch }) {
  const event = await readWebhookEvent(rawBody, signature, env, deps);
  const object = event?.data?.object;
  switch (event?.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = await stripe(env, deps, "GET", `/checkout/sessions/${object.id}`, { expand: { 0: "line_items" } });
      return activateSession(env, deps, session);
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return setSubscriptionStatus(env, deps, object);
    default:
      return { ignored: event?.type || "unknown" };
  }
}
