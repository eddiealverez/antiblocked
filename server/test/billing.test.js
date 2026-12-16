import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { handleBillingRequest, handleStripeWebhook, verifyStripeSignature, formEncode, parseTiers, unitAmountFor, plans, clearPriceCache } from "../../api/_lib/billing-core.js";
import { HttpError } from "../../api/_lib/unblock-core.js";

function setup() {
  clearPriceCache();
  const db = {};
  const stripeCalls = [];
  const sessions = new Map();
  const events = new Map();
  const prices = new Map();
  const unitFor = (item) => {
    if (item.price_data) return item.price_data.unit_amount;
    const tiers = Object.values(prices.get(item.price).tiers);
    return tiers.find((t) => t.up_to === "inf" || item.quantity <= t.up_to).unit_amount;
  };
  const fakeFetch = async (url, opts = {}) => {
    const parts = new URL(url).pathname.replace(/\.json$/, "").split("/").filter(Boolean);
    const method = opts.method || "GET";
    if (method === "GET") return new Response(JSON.stringify(parts.reduce((o, k) => o?.[k], db) ?? null));
    const parent = parts.slice(0, -1).reduce((o, k) => (o[k] ??= {}), db);
    const key = parts[parts.length - 1];
    const body = JSON.parse(opts.body);
    if (method === "PUT") parent[key] = body;
    if (method === "PATCH") parent[key] = { ...(parent[key] || {}), ...body };
    return new Response("{}");
  };
  const mockStripe = (method, path, params) => {
    stripeCalls.push({ method, path, params });
    if (method === "GET" && path === "/prices") return { data: [...prices.values()].filter((p) => p.lookup_key === params.lookup_keys[0]) };
    if (method === "POST" && path === "/prices") { const p = { id: `price_${prices.size + 1}`, ...params }; prices.set(p.id, p); return p; }
    const ev = path.match(/^\/events\/(.+)$/);
    if (ev) return events.get(ev[1]) ?? (() => { throw new HttpError(502, "No such event"); })();
    if (path === "/checkout/sessions") {
      const s = { id: `cs_test_${sessions.size + 1}`, url: "https://checkout.test", status: "open", payment_status: "unpaid",
        client_reference_id: params.client_reference_id, metadata: params.metadata,
        amount_total: params.line_items[0].quantity * unitFor(params.line_items[0]),
        line_items: { data: [{ quantity: params.line_items[0].quantity }] } };
      sessions.set(s.id, s);
      return s;
    }
    const m = path.match(/^\/checkout\/sessions\/(.+)$/);
    if (m) return sessions.get(m[1]);
    if (path === "/billing_portal/sessions") return { url: "https://portal.test" };
  };
  const deps = { fetch: fakeFetch, mockStripe, mockAuth: (t) => { if (!t.startsWith("tok-")) throw new HttpError(401, "bad"); return t.slice(4); } };
  const env = { MOCK_STRIPE: "1", MOCK_AUTH: "1", FIREBASE_DATABASE_URL: "https://db.test", SITE_URL: "https://app.test" };
  const pay = (id) => Object.assign(sessions.get(id), { status: "complete", payment_status: "paid", customer: "cus_1", subscription: "sub_1" });
  return { db, deps, env, stripeCalls, pay, sessions, events, prices };
}

const district = { action: "checkout", idToken: "tok-a1", plan: "district", students: 1200, details: { districtName: "Riverbend", districtSlug: "riverbend" } };
const teacher = { action: "checkout", idToken: "tok-t1", plan: "teacher", students: 30, details: { districtName: "Lincoln HS", className: "Algebra 1", teacherName: "Alex Smith", subject: "Math" } };

test("config exposes server-side prices", async () => {
  const { env, deps } = setup();
  const cfg = await handleBillingRequest({ action: "config" }, env, deps);
  assert.equal(cfg.interval, "year");
  assert.deepEqual(cfg.plans.map((p) => [p.id, p.unitAmount, p.maxStudents]), [["district", 900, 100000], ["teacher", 350, 40]]);
  assert.deepEqual(cfg.plans[0].tiers, [
    { from: 1, unitAmount: 900, upTo: 4999 },
    { from: 5000, unitAmount: 800, upTo: 9999 },
    { from: 10000, unitAmount: 300, upTo: null }
  ]);
  assert.equal(cfg.plans[1].tiers, null);
});

test("checkout price comes from the server, not the browser", async () => {
  const { env, deps, stripeCalls } = setup();
  const res = await handleBillingRequest({ ...district, unitAmount: 1, amount: 1 }, env, deps);
  assert.equal(res.url, "https://checkout.test");
  const priceCall = stripeCalls.find((c) => c.method === "POST" && c.path === "/prices").params;
  assert.equal(priceCall.billing_scheme, "tiered");
  assert.equal(priceCall.tiers_mode, "volume");
  assert.deepEqual(priceCall.tiers, { 0: { up_to: 4999, unit_amount: 900 }, 1: { up_to: 9999, unit_amount: 800 }, 2: { up_to: "inf", unit_amount: 300 } });
  const p = stripeCalls.find((c) => c.path === "/checkout/sessions").params;
  assert.equal(p.mode, "subscription");
  assert.equal(p.line_items[0].price, "price_1");
  assert.equal(p.line_items[0].price_data, undefined);
  assert.equal(p.line_items[0].quantity, 1200);
  assert.equal(p.metadata.uid, "a1");
  assert.match(p.success_url, /^https:\/\/app\.test\/subscription\.html\?checkout=success&session_id=\{CHECKOUT_SESSION_ID\}$/);
});

test("checkout rejects bad input and missing sign-in", async () => {
  const { env, deps } = setup();
  await assert.rejects(handleBillingRequest({ ...teacher, students: 41 }, env, deps), /1–40 students/);
  await assert.rejects(handleBillingRequest({ ...district, students: 0 }, env, deps), /students/);
  await assert.rejects(handleBillingRequest({ ...district, plan: "free" }, env, deps), /Choose a plan/);
  await assert.rejects(handleBillingRequest({ ...teacher, details: { districtName: "X" } }, env, deps), /classroom name/);
  await assert.rejects(handleBillingRequest({ ...district, idToken: "" }, env, deps), /Sign in/);
});

test("unpaid sessions don't activate; other accounts can't confirm", async () => {
  const { env, deps, db } = setup();
  const { sessionId } = await handleBillingRequest(district, env, deps);
  const unpaid = await handleBillingRequest({ action: "confirm", idToken: "tok-a1", sessionId }, env, deps);
  assert.equal(unpaid.activated, false);
  assert.equal(db.districts, undefined);
  await assert.rejects(handleBillingRequest({ action: "confirm", idToken: "tok-zz", sessionId }, env, deps), /different account/);
});

test("paid district plan creates a pending district request, once", async () => {
  const { env, deps, db, pay } = setup();
  const { sessionId } = await handleBillingRequest(district, env, deps);
  pay(sessionId);
  const res = await handleBillingRequest({ action: "confirm", idToken: "tok-a1", sessionId }, env, deps);
  assert.equal(res.activated, true);
  assert.equal(res.review, true);
  const [d] = Object.values(db.districts);
  assert.equal(d.name, "Riverbend");
  assert.equal(d.status, "pending");
  assert.equal(d.subscription.amount, 10800);
  assert.equal(d.subscription.pricePerStudent, 9);
  assert.equal(d.subscription.stripeSubscriptionId, "sub_1");
  assert.match(d.studentInvite, /^inv_[0-9a-f]{20}$/);
  assert.equal(db.studentInvites[d.studentInvite].districtId, d.districtId);
  assert.equal(d.slug, "riverbend");
  assert.equal(db.districtSlugs.riverbend.districtId, d.districtId);
  assert.equal(res.districtUrl, "https://riverbend.antiblocked.com");
  const [r] = Object.values(db.districtRequests);
  assert.equal(r.status, "pending");
  assert.equal(db.users.a1.role, "admin");
  assert.equal(db.users.a1.approved, false);
  assert.equal(db.billing.a1.status, "active");

  // A second confirm (or the webhook) changes nothing.
  const again = await handleBillingRequest({ action: "confirm", idToken: "tok-a1", sessionId }, env, deps);
  assert.equal(again.already, true);
  assert.equal(Object.keys(db.districts).length, 1);
  assert.equal(Object.keys(db.districtRequests).length, 1);
});

test("paid teacher plan creates an approved teacher with a classroom", async () => {
  const { env, deps, db, pay } = setup();
  const { sessionId } = await handleBillingRequest(teacher, env, deps);
  pay(sessionId);
  const res = await handleBillingRequest({ action: "confirm", idToken: "tok-t1", sessionId }, env, deps);
  assert.equal(res.plan, "teacher");
  assert.match(res.classCode, /^[A-Z2-9]{6}$/);
  assert.equal(res.studentInvite, Object.values(db.districts)[0].studentInvite);
  assert.equal(db.studentInvites[res.studentInvite].districtName, Object.values(db.districts)[0].name);
  const [c] = Object.values(db.classrooms);
  assert.equal(c.className, "Algebra 1");
  assert.equal(c.teacherId, "t1");
  assert.equal(c.subscription.purchasedStudents, 30);
  assert.equal(db.users.t1.approved, true);
  assert.equal(db.users.t1.activeClassId, c.classId);
  assert.equal(Object.values(db.districts)[0].status, "active");
});

test("webhook activates and tracks cancellations", async () => {
  const { env, deps, db, pay } = setup();
  const { sessionId } = await handleBillingRequest(teacher, env, deps);
  pay(sessionId);
  await handleStripeWebhook(JSON.stringify({ type: "checkout.session.completed", data: { object: { id: sessionId } } }), "", env, deps);
  assert.equal(db.users.t1.approved, true);
  assert.equal(db.users.t1.approved, true);
  await handleStripeWebhook(JSON.stringify({ type: "customer.subscription.deleted", data: { object: { id: "sub_1", status: "canceled", metadata: { uid: "t1" } } } }), "", env, deps);
  assert.equal(db.billing.t1.status, "canceled");
  assert.equal(db.users.t1.billingStatus, "canceled");
  assert.equal(Object.values(db.districts)[0].subscription.status, "canceled");
});

test("portal needs a paid subscription", async () => {
  const { env, deps, pay } = setup();
  await assert.rejects(handleBillingRequest({ action: "portal", idToken: "tok-t1" }, env, deps), /No subscription/);
  const { sessionId } = await handleBillingRequest(teacher, env, deps);
  pay(sessionId);
  await handleBillingRequest({ action: "confirm", idToken: "tok-t1", sessionId }, env, deps);
  assert.equal((await handleBillingRequest({ action: "portal", idToken: "tok-t1" }, env, deps)).url, "https://portal.test");
});

test("Stripe signatures are verified", () => {
  const secret = "whsec_test";
  const raw = JSON.stringify({ type: "x" });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  assert.deepEqual(verifyStripeSignature(raw, `t=${t},v1=${sig}`, secret), { type: "x" });
  assert.throws(() => verifyStripeSignature(raw, `t=${t},v1=${"0".repeat(64)}`, secret), /doesn't match/);
  assert.throws(() => verifyStripeSignature(raw + " ", `t=${t},v1=${sig}`, secret), /doesn't match/);
  assert.throws(() => verifyStripeSignature(raw, `t=${t - 1000},v1=${sig}`, secret), /too old/);
});

test("form encoding nests like Stripe expects", () => {
  assert.equal(formEncode({ a: 1, b: { 0: { c: "x y" } }, d: undefined }), "a=1&b%5B0%5D%5Bc%5D=x%20y");
});

test("volume tiers: every student is billed at the tier the total falls in", () => {
  const district = plans({}).district;
  const cases = [[1, 900], [4999, 900], [5000, 800], [9999, 800], [10000, 300], [50000, 300]];
  for (const [n, cents] of cases) assert.equal(unitAmountFor(district, n), cents, `${n} students`);
  assert.equal(unitAmountFor(plans({}).teacher, 30), 350);
  assert.deepEqual(parseTiers("1:1000,200:500").map((t) => [t.from, t.upTo, t.unitAmount]), [[1, 199, 1000], [200, null, 500]]);
  assert.throws(() => parseTiers("10:500"), /start at 1/);
});

test("checkout totals follow the tiers and the Stripe price is reused", async () => {
  const { env, deps, stripeCalls, sessions } = setup();
  const totals = [];
  for (const students of [4999, 5000, 10000]) {
    const { sessionId } = await handleBillingRequest({ ...district, students }, env, deps);
    totals.push(sessions.get(sessionId).amount_total);
  }
  assert.deepEqual(totals, [4999 * 900, 5000 * 800, 10000 * 300]);
  assert.equal(stripeCalls.filter((c) => c.method === "POST" && c.path === "/prices").length, 1);
});

test("a tier change creates a new Stripe price", async () => {
  const { env, deps, stripeCalls } = setup();
  await handleBillingRequest(district, env, deps);
  await handleBillingRequest(district, { ...env, DISTRICT_TIERS: "1:1000,5000:700" }, deps);
  const created = stripeCalls.filter((c) => c.method === "POST" && c.path === "/prices");
  assert.equal(created.length, 2);
  assert.notEqual(created[0].params.lookup_key, created[1].params.lookup_key);
});

test("unsigned webhooks are only trusted after Stripe confirms the event", async () => {
  const { env, deps, db, pay, events } = setup();
  const live = { ...env, MOCK_STRIPE: "1" };
  const { sessionId } = await handleBillingRequest(teacher, live, deps);
  pay(sessionId);
  // Use the real-mode path (no MOCK_STRIPE shortcut for reading the event).
  const realMode = { ...env, MOCK_STRIPE: "1", STRIPE_WEBHOOK_SECRET: "whsec_x" };
  const forged = JSON.stringify({ id: "evt_forged", type: "checkout.session.completed", data: { object: { id: sessionId } } });
  const depsNoShortcut = { ...deps, mockStripe: deps.mockStripe };
  // Signature doesn't match and Stripe has no such event: rejected.
  await assert.rejects(handleStripeWebhookReal(forged, `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}`, realMode, depsNoShortcut), /No such event/);
  assert.equal(db.users?.t1?.approved, undefined);
  // Once Stripe knows the event, it's processed.
  events.set("evt_forged", JSON.parse(forged));
  await handleStripeWebhookReal(forged, "", realMode, depsNoShortcut);
  assert.equal(db.users.t1.approved, true);
});

// Run the webhook as production would, with only the Stripe API calls mocked.
async function handleStripeWebhookReal(raw, sig, env, deps) {
  const { MOCK_STRIPE, ...rest } = env;
  const fetchStripe = async (url, opts) => {
    if (!String(url).startsWith("https://api.stripe.com/")) return deps.fetch(url, opts);
    const u = new URL(url);
    const path = u.pathname.replace(/^\/v1/, "");
    try {
      return new Response(JSON.stringify(await deps.mockStripe(opts.method || "GET", path, {})));
    } catch (error) {
      return new Response(JSON.stringify({ error: { message: error.message } }), { status: 404 });
    }
  };
  return handleStripeWebhook(raw, sig, { ...rest, STRIPE_SECRET_KEY: "sk_test_x" }, { ...deps, fetch: fetchStripe, mockStripe: undefined });
}

test("district checkout needs a free, valid web address", async () => {
  const { env, deps, db } = setup();
  await assert.rejects(handleBillingRequest({ ...district, details: { districtName: "Riverbend" } }, env, deps), /web address/);
  await assert.rejects(handleBillingRequest({ ...district, details: { districtName: "R", districtSlug: "www" } }, env, deps), /reserved/);
  await assert.rejects(handleBillingRequest({ ...district, details: { districtName: "R", districtSlug: "a" } }, env, deps), /at least 3/);
  db.districtSlugs = { riverbend: { districtId: "other", ownerUid: "zz" } };
  await assert.rejects(handleBillingRequest(district, env, deps), /taken/);
});

test("if the address is claimed before payment, the next free one is used", async () => {
  const { env, deps, db, pay } = setup();
  const { sessionId } = await handleBillingRequest(district, env, deps);
  db.districtSlugs = { riverbend: { districtId: "other", ownerUid: "zz" } };
  pay(sessionId);
  const res = await handleBillingRequest({ action: "confirm", idToken: "tok-a1", sessionId }, env, deps);
  assert.equal(res.slug, "riverbend-2");
  assert.equal(db.districtSlugs.riverbend.districtId, "other");
});
