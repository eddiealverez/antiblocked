// Vercel serverless function: POST /api/teacher-ai
import { HttpError } from "./_lib/unblock-core.js";
import { handleTeacherAiRequest } from "./_lib/teacher-ai-core.js";

export const config = { api: { bodyParser: { sizeLimit: "256kb" } }, maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const result = await handleTeacherAiRequest(body, process.env, { fetch });
    return res.status(200).json(result);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status >= 500) console.error("[teacher-ai]", error);
    return res.status(status).json({ error: status >= 500 && !(error instanceof HttpError) ? "Server error." : error.message });
  }
}
