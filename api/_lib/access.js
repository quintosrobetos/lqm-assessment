// api/_lib/access.js
// Shared helpers for LQM payment verification. Files in api/_lib are NOT public routes.
//
// How it works:
//   1. Stripe sends the buyer back with ?session_id=cs_... after payment.
//   2. /api/verify-session asks Stripe whether that session is really paid, and for which product.
//   3. If yes, it returns a signed token (HMAC) the browser keeps. Only this server can create one.
//   4. /api/check-access re-verifies the token's signature and expiry whenever the app opens.
//
// Environment variables (set in Vercel):
//   STRIPE_RESTRICTED_KEY  read-only Stripe key (rk_live_... / rk_test_...)
//   TOKEN_SECRET           random string, 32+ characters, used to sign tokens
//   LQM_EXTRA_PLINKS       optional JSON, extra Payment Link ids (e.g. Stripe test-mode links)
//                          like {"plink_abc":["vital"]}

import crypto from "node:crypto";

// Payment Link id -> what it unlocks. "main" = the personal report, "neural" = Brain Training,
// "vital" = Quantum Living. These match the ?paid= names the app has always used.
const LIVE_PLINKS = {
  plink_1T1ZWCRxOBtpbmyH3LzCstNM: ["main"],            // £9  LQM Motivation Profile Report
  plink_1T8GTzRxOBtpbmyH9eFNWMl9: ["main"],            // £27 LQM Report, standard price
  plink_1T3fiCRxOBtpbmyHXojse0nE: ["neural"],          // £5  Brain Training
  plink_1T3fgcRxOBtpbmyH37twIaMm: ["vital"],           // £5  Quantum Living
  plink_1T8OUDRxOBtpbmyH8HIDZB9x: ["neural", "vital"], // £8  Complete System bundle
};

const VALID_PRODUCTS = ["main", "neural", "vital"];
export const TOKEN_DAYS = 30;

export function productsForPlink(plinkId) {
  if (typeof plinkId !== "string") return null;
  let map = LIVE_PLINKS;
  if (process.env.LQM_EXTRA_PLINKS) {
    try { map = { ...LIVE_PLINKS, ...JSON.parse(process.env.LQM_EXTRA_PLINKS) }; } catch { /* ignore bad JSON */ }
  }
  const list = map[plinkId];
  if (!Array.isArray(list)) return null;
  const clean = list.filter(p => VALID_PRODUCTS.includes(p));
  return clean.length ? clean : null;
}

export function getConfig() {
  const stripeKey = process.env.STRIPE_RESTRICTED_KEY;
  const secret = process.env.TOKEN_SECRET;
  if (!stripeKey || !secret || secret.length < 32) return null;
  return { stripeKey, secret };
}

const b64u = (s) => Buffer.from(s).toString("base64url");

export function signToken(payload, secret) {
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyToken(token, secret) {
  if (typeof token !== "string" || token.length > 2000) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = crypto.createHmac("sha256", secret).update(parts[0]).digest();
  let given;
  try { given = Buffer.from(parts[1], "base64url"); } catch { return null; }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); } catch { return null; }
  if (!payload || typeof payload.exp !== "number" || payload.exp < Date.now() / 1000) return null;
  if (!Array.isArray(payload.p)) return null;
  payload.p = payload.p.filter(p => VALID_PRODUCTS.includes(p));
  return payload;
}

export function mintToken(products, ref, secret) {
  const iat = Math.floor(Date.now() / 1000);
  const unique = [...new Set(products)].filter(p => VALID_PRODUCTS.includes(p));
  return signToken({ p: unique, s: ref, iat, exp: iat + TOKEN_DAYS * 86400 }, secret);
}

export async function stripeGet(path, key) {
  const r = await fetch(`https://api.stripe.com${path}`, { headers: { Authorization: `Bearer ${key}` } });
  let data = null;
  try { data = await r.json(); } catch { /* not json */ }
  return { ok: r.ok, status: r.status, data };
}

export function siteUrl() {
  if (process.env.VERCEL_ENV === "production") return "https://lqmmethod.com";
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:5173";
}

// Simple in-memory rate limiter (resets on cold start, like send-report.js)
export function makeLimiter(max, windowMs) {
  const map = new Map();
  return (key) => {
    const now = Date.now();
    const e = map.get(key);
    if (!e || now - e.first > windowMs) { map.set(key, { count: 1, first: now }); return true; }
    if (e.count >= max) return false;
    e.count++;
    return true;
  };
}

export function clientIp(req) {
  const xf = req.headers?.["x-forwarded-for"];
  return (typeof xf === "string" ? xf.split(",")[0].trim() : "") || req.socket?.remoteAddress || "unknown";
}
