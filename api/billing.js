// Vercel serverless function: POST /api/billing
// Actions: config, checkout, confirm, portal, status
import { handleBillingRequest } from "./_lib/billing-core.js";
import { HttpError } from "./_lib/unblock-core.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    return res.status(200).json(await handleBillingRequest(body, process.env, { fetch }));
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status >= 500) console.error("[billing]", error);
    return res.status(status).json({ error: error instanceof HttpError ? error.message : "Server error." });
  }
}
