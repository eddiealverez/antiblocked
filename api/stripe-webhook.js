// Vercel serverless function: POST /api/stripe-webhook
// In Stripe: Developers -> Webhooks -> add this URL, with events
// checkout.session.completed, checkout.session.async_payment_succeeded,
// customer.subscription.updated, customer.subscription.deleted.
import { handleStripeWebhook } from "./_lib/billing-core.js";
import { HttpError } from "./_lib/unblock-core.js";

// The signature is computed over the exact bytes Stripe sent, so read the raw stream.
export const config = { api: { bodyParser: false } };

async function readRaw(req) {
  if (typeof req.body === "string") return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString("utf8");
  if (req.body && typeof req.body === "object") return JSON.stringify(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString("utf8");
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  try {
    const raw = await readRaw(req);
    const result = await handleStripeWebhook(raw, req.headers["stripe-signature"], process.env, { fetch });
    return res.status(200).json({ received: true, result });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    console.error("[stripe-webhook]", error);
    return res.status(status).json({ error: error instanceof HttpError ? error.message : "Server error." });
  }
}
