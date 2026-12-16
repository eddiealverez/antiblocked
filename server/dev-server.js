// Local copy of the Vercel deployment: serves the website and /api/* on one port.
// Run from the web folder: npm run dev:api  (reads web/.env if present)
// MOCK_BEDROCK=1, MOCK_AUTH=1 and MOCK_STRIPE=1 let you try the flows without AWS, a real sign-in or Stripe keys.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleUnblockRequest, HttpError, parseModelJson } from "../api/_lib/unblock-core.js";
import { handleTeacherAiRequest } from "../api/_lib/teacher-ai-core.js";
import { handleBillingRequest, handleStripeWebhook } from "../api/_lib/billing-core.js";

if (fs.existsSync(".env")) {
  for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// Simple stand-in model for local testing.
function mockModel({ system, messages }) {
  if (system.startsWith("You are the AntiBlocked teaching assistant")) return mockTeacherModel({ system, messages });
  const last = messages[messages.length - 1]?.content?.map((c) => c.text || "").join(" ").toLowerCase() || "";
  if (system.startsWith("You classify")) {
    const url = last;
    if (/youtube|wikipedia|khan|desmos|edu|nasa|britannica|news/.test(url)) {
      return JSON.stringify({ category: /youtube/.test(url) ? "video" : "education", educational: true, confidence: 0.9, summary: "A learning or reference site." });
    }
    return JSON.stringify({ category: "other", educational: false, confidence: 0.5, summary: "A general website." });
  }
  if (/\d+\s*[+*/x-]\s*\d+|solve|what is the|write me|essay for me/.test(last)) {
    return JSON.stringify({ reply: "I can only help with unblocking this site. Which class do you need it for?", decision: "continue", summary: "" });
  }
  if (/(class|assignment|project|teacher|homework|lab|research)/.test(last) && last.length > 25) {
    return "```json\n" + JSON.stringify({ reply: "Thanks, that's a clear school reason. I've unblocked it for you.", decision: "unblock", summary: "Student needs the site for a class assignment." }) + "\n```";
  }
  if (/(fun|bored|play|friends)/.test(last)) {
    return JSON.stringify({ reply: "That isn't a school reason, so I can't unblock it.", decision: "deny", summary: "Student wanted the site for fun." });
  }
  return JSON.stringify({ reply: "Which class or assignment do you need this site for?", decision: "continue", summary: "" });
}

// Stand-in for the teacher AI tools: echoes what it was asked, in the right shape.
function mockTeacherModel({ system, messages }) {
  const asked = messages[messages.length - 1]?.content?.[0]?.text || "";
  const topic = (asked.match(/Topic: (.*)/) || [])[1] || "Practice";
  if (system.includes('"slides"')) {
    return JSON.stringify({ title: `${topic} (mock)`, slides: [
      { type: "content", prompt: `Today: ${topic}`, details: "A mock lesson from the local test server." },
      { type: "choice", prompt: `Which one is about ${topic}?`, options: ["This one", "Not this", "Nor this", "Nope"], correct: 0 },
      { type: "text", prompt: "What did you learn today?" },
      { type: "number", prompt: "What is 6 × 7?", correct: 42 }
    ] });
  }
  const task = (system.match(/Task: ([^.]*)\./) || [])[1] || "Teaching assistant";
  return `## ${task} (mock)\n\nThe local test server answered instead of the real AI.\n\n- First point about **${topic}**\n- Second point\n\n| Part | Notes |\n| --- | --- |\n| Asked | ${asked.slice(0, 80).replace(/[\n|]/g, " ")} |\n`;
}

const deps = {
  fetch,
  mockModel,
  mockAuth: (token) => String(token).replace(/^mock-/, "") || "u1"
};

// Stand-in for Stripe when MOCK_STRIPE=1: Checkout sends you to a local "pay" page.
const mockSessions = new Map();
const mockPrices = new Map();
function mockUnitAmount(item) {
  if (item.price_data) return item.price_data.unit_amount;
  const price = mockPrices.get(item.price);
  const tiers = Object.values(price.tiers);
  return (tiers.find((t) => t.up_to === "inf" || item.quantity <= t.up_to) || tiers.at(-1)).unit_amount;
}
function mockStripe(method, path, params) {
  if (method === "GET" && path === "/prices") {
    const key = params.lookup_keys[0];
    return { data: [...mockPrices.values()].filter((p) => p.lookup_key === key) };
  }
  if (method === "POST" && path === "/prices") {
    const price = { id: `price_mock${mockPrices.size + 1}`, ...params };
    mockPrices.set(price.id, price);
    return price;
  }
  if (method === "POST" && path === "/checkout/sessions") {
    const id = `cs_test_mock${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const item = params.line_items[0];
    const session = {
      id, status: "open", payment_status: "unpaid", mode: "subscription",
      client_reference_id: params.client_reference_id, customer_email: params.customer_email,
      metadata: params.metadata, success_url: params.success_url, cancel_url: params.cancel_url,
      amount_total: item.quantity * mockUnitAmount(item),
      line_items: { data: [{ quantity: item.quantity }] },
      url: `http://localhost:${port}/mock-checkout?session=${id}`
    };
    mockSessions.set(id, session);
    return session;
  }
  const m = path.match(/^\/checkout\/sessions\/(.+)$/);
  if (method === "GET" && m) {
    const session = mockSessions.get(m[1]);
    if (!session) throw new HttpError(404, "No such checkout session.");
    return session;
  }
  if (method === "POST" && path === "/billing_portal/sessions") return { url: `http://localhost:${port}/mock-portal` };
  throw new HttpError(500, `mockStripe: ${method} ${path} not implemented`);
}
deps.mockStripe = mockStripe;

function mockCheckoutPage(session) {
  const total = (session.amount_total / 100).toFixed(2);
  const paid = session.success_url.replace("{CHECKOUT_SESSION_ID}", session.id);
  return `<!doctype html><meta charset="utf-8"><title>Mock Stripe Checkout</title>
<body style="font:15px system-ui;max-width:420px;margin:80px auto;padding:24px;border:1px solid #ddd;border-radius:12px">
<h2>Mock Stripe Checkout</h2><p>${session.metadata.plan} plan · ${session.line_items.data[0].quantity} students</p>
<p><b>$${total}</b></p>
<form method="post" action="/mock-checkout?session=${session.id}"><button id="pay" style="padding:10px 18px">Pay (test)</button></form>
<p><a id="cancel" href="${session.cancel_url}">Cancel</a></p><script>window.__paid=${JSON.stringify(paid)}</script></body>`;
}

const port = Number(process.env.PORT || 8787);
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".ico": "image/x-icon" };
function serveStatic(pathname, res) {
  const file = path.resolve(webRoot, "." + decodeURIComponent(pathname === "/" ? "/index.html" : pathname));
  const blocked = ["server", "api", ".env", ".git"].some((p) => file.startsWith(path.join(webRoot, p)));
  if (!file.startsWith(webRoot + path.sep) || blocked || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    return res.writeHead(404).end("Not found");
  }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}
http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  const url = new URL(req.url, `http://localhost:${port}`);

  if (url.pathname === "/mock-checkout") {
    const session = mockSessions.get(url.searchParams.get("session"));
    if (!session) return res.writeHead(404).end("No such session");
    if (req.method === "POST") {
      Object.assign(session, { status: "complete", payment_status: "paid", customer: "cus_mock", subscription: "sub_mock" });
      return res.writeHead(303, { Location: session.success_url.replace("{CHECKOUT_SESSION_ID}", session.id) }).end();
    }
    return res.writeHead(200, { "Content-Type": "text/html" }).end(mockCheckoutPage(session));
  }

  const routes = {
    "/api/unblock": (raw) => handleUnblockRequest(JSON.parse(raw || "{}"), process.env, deps),
    "/api/teacher-ai": (raw) => handleTeacherAiRequest(JSON.parse(raw || "{}"), process.env, deps),
    "/api/billing": (raw) => handleBillingRequest(JSON.parse(raw || "{}"), process.env, deps),
    "/api/stripe-webhook": (raw) => handleStripeWebhook(raw, req.headers["stripe-signature"], process.env, deps)
  };
  const route = routes[url.pathname];
  if (!route && req.method === "GET") return serveStatic(url.pathname, res);
  if (!route || req.method !== "POST") return res.writeHead(404).end();
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try {
    const result = await route(raw);
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status >= 500) console.error(error);
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ error: error.message }));
  }
}).listen(port, () => console.log(`AntiBlocked running on http://localhost:${port} (site + /api/unblock, /api/teacher-ai, /api/billing, /api/stripe-webhook)`));

export { parseModelJson };
