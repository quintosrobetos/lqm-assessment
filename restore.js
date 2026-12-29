// api/restore.js
// POST /api/restore  { email }
// "Restore my purchase": finds paid Stripe sessions for that email and emails a sign-in link.
// Always answers the same way, so it can't be used to find out who has bought.

import { getConfig, productsForPlink, mintToken, stripeGet, makeLimiter, clientIp, siteUrl } from "./_lib/access.js";

const allowIp = makeLimiter(5, 60 * 60 * 1000);
const allowEmail = makeLimiter(3, 60 * 60 * 1000);

const GENERIC = { ok: true, message: "If that email has a purchase, we've sent a sign-in link. Check your inbox and spam folder." };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });

  const raw = req.body && typeof req.body === "object" ? String(req.body.email || "") : "";
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ ok: false, error: "bad_email" });
  }

  if (!allowIp(clientIp(req)) || !allowEmail(email)) {
    return res.status(429).json({ ok: false, error: "rate_limited", message: "Too many attempts. Please try again in an hour." });
  }

  const cfg = getConfig();
  const resendKey = process.env.RESEND_API_KEY;
  if (!cfg || !resendKey) {
    console.error("restore: STRIPE_RESTRICTED_KEY / TOKEN_SECRET / RESEND_API_KEY not configured");
    return res.status(500).json({ ok: false, error: "not_configured" });
  }

  try {
    const q = new URLSearchParams({ "customer_details[email]": email, limit: "100" });
    const r = await stripeGet(`/v1/checkout/sessions?${q.toString()}`, cfg.stripeKey);
    if (!r.ok || !r.data || !Array.isArray(r.data.data)) {
      console.error("restore: Stripe list failed", r.status, JSON.stringify(r.data?.error || {}).slice(0, 300));
      return res.status(200).json(GENERIC);
    }

    const products = new Set();
    for (const s of r.data.data) {
      if (s.mode !== "payment" || s.payment_status !== "paid") continue;
      if ((s.customer_details?.email || "").toLowerCase() !== email) continue;
      const p = productsForPlink(s.payment_link);
      if (p) p.forEach(x => products.add(x));
    }

    if (products.size === 0) return res.status(200).json(GENERIC);

    const token = mintToken([...products], "restore", cfg.secret);
    const link = `${siteUrl()}/?access=${encodeURIComponent(token)}`;
    const names = { main: "Your personal report", neural: "Brain Training", vital: "Quantum Living" };
    const list = [...products].map(p => `<li>${names[p]}</li>`).join("");

    const mail = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "LQM <noreply@lqmmethod.com>",
        to: [email],
        subject: "Your LQM sign-in link",
        html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#0D1830">
          <h2>Welcome back to LQM</h2>
          <p>Tap the button to restore your purchases on this device:</p>
          <ul>${list}</ul>
          <p><a href="${link}" style="display:inline-block;background:#0EA5E9;color:#fff;padding:14px 24px;border-radius:8px;text-decoration:none;font-weight:bold">Restore my access</a></p>
          <p style="font-size:13px;color:#555">This link works for 30 days. If you didn't ask for it, you can ignore this email.</p>
          <p style="font-size:13px;color:#555">Need help? lqm@lqmmethod.com</p>
        </div>`,
      }),
    });
    if (!mail.ok) console.error("restore: Resend failed", mail.status);
  } catch (e) {
    console.error("restore: error", e?.message);
  }

  return res.status(200).json(GENERIC);
}
