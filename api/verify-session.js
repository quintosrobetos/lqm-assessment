// api/verify-session.js
// GET /api/verify-session?session_id=cs_...
// Asks Stripe whether a Checkout Session is really paid, and for which LQM product.
// Returns a signed access token when it is. Never trusts anything the browser says.

import { getConfig, productsForPlink, mintToken, stripeGet, makeLimiter, clientIp } from "./_lib/access.js";

const allow = makeLimiter(30, 60 * 60 * 1000); // 30 checks per IP per hour

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ ok: false, error: "method" });

  if (!allow(clientIp(req))) return res.status(429).json({ ok: false, error: "rate_limited" });

  const id = String(req.query?.session_id || "");
  if (!/^cs_(live|test)_[A-Za-z0-9]{10,250}$/.test(id)) {
    return res.status(400).json({ ok: false, error: "bad_session" });
  }

  const cfg = getConfig();
  if (!cfg) {
    console.error("verify-session: STRIPE_RESTRICTED_KEY / TOKEN_SECRET not configured");
    return res.status(500).json({ ok: false, error: "not_configured" });
  }

  let r;
  try { r = await stripeGet(`/v1/checkout/sessions/${id}`, cfg.stripeKey); }
  catch (e) { console.error("verify-session: Stripe unreachable", e?.message); return res.status(502).json({ ok: false, error: "stripe_unreachable" }); }

  if (!r.ok || !r.data) {
    const e = r.data && r.data.error ? r.data.error : {};
    console.error("verify-session: Stripe answered", r.status, e.type || "", e.code || "", String(e.message || "").slice(0, 200));
    if (r.status === 401 || r.status === 403) return res.status(502).json({ ok: false, error: "stripe_auth" });
    if (r.status === 429 || r.status >= 500) return res.status(502).json({ ok: false, error: "stripe_unreachable" });
    return res.status(404).json({ ok: false, error: "not_found" });
  }

  const s = r.data;
  if (s.mode !== "payment") return res.status(403).json({ ok: false, error: "wrong_mode" });

  const products = productsForPlink(s.payment_link);
  if (!products) return res.status(403).json({ ok: false, error: "unknown_product" });

  if (s.payment_status !== "paid") {
    // Still processing (or unpaid). The app tells the buyer to retry shortly.
    return res.status(200).json({ ok: false, pending: true });
  }

  const token = mintToken(products, s.id, cfg.secret);
  return res.status(200).json({ ok: true, products, token });
}
