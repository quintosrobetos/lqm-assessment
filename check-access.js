// api/check-access.js
// POST /api/check-access  { token }
// Verifies an access token's signature and expiry. The app calls this every time it opens,
// so a hand-edited or invented token gives nothing.

import { getConfig, verifyToken } from "./_lib/access.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });

  const cfg = getConfig();
  if (!cfg) {
    console.error("check-access: TOKEN_SECRET not configured");
    return res.status(500).json({ ok: false, error: "not_configured" });
  }

  const token = req.body && typeof req.body === "object" ? req.body.token : undefined;
  const payload = verifyToken(token, cfg.secret);
  if (!payload) return res.status(200).json({ ok: false });

  return res.status(200).json({ ok: true, products: payload.p, exp: payload.exp });
}
