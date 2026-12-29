// src/access.js
// Client side of LQM's payment check. The browser never decides what is paid for:
// it keeps a signed token from the server and asks the server to confirm it.

const KEY = "lqm_access";

export function getStoredToken() {
  try { return localStorage.getItem(KEY) || null; } catch { return null; }
}
export function storeToken(token) {
  try { localStorage.setItem(KEY, token); } catch { /* storage blocked */ }
}
export function clearToken() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

// Reads the claims inside a token WITHOUT checking its signature.
// Used only so the screen can draw instantly; the server check below always has the final say.
export function productsFromToken(token) {
  try {
    if (!token) return [];
    const body = token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(escape(atob(body + "=".repeat((4 - (body.length % 4)) % 4))));
    const p = JSON.parse(json);
    if (!p || typeof p.exp !== "number" || p.exp < Date.now() / 1000 || !Array.isArray(p.p)) return [];
    return p.p.filter(x => x === "main" || x === "neural" || x === "vital");
  } catch { return []; }
}

export function productsToUnlocks(products) {
  const u = {};
  (products || []).forEach(p => { u[p] = true; });
  return u;
}

// Which ?paid= style name the Stripe return flow should follow for a verified purchase
export function productsToPaid(products) {
  if (products.includes("main")) return "main";
  if (products.includes("neural") && products.includes("vital")) return "both";
  if (products.includes("neural")) return "neural";
  if (products.includes("vital")) return "vital";
  return null;
}

async function postJson(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

// -> { ok:true, token, products } | { ok:false, pending?:true, networkError?:true }
export async function verifySession(sessionId) {
  try {
    const r = await fetch("/api/verify-session?session_id=" + encodeURIComponent(sessionId));
    const data = await r.json().catch(() => ({}));
    if (r.ok && data.ok) return { ok: true, token: data.token, products: data.products };
    if (data && data.pending) return { ok: false, pending: true };
    const code = (data && data.error) ? String(data.error) : "http_" + r.status;
    if (r.status >= 500) return { ok: false, networkError: true, code };
    return { ok: false, code };
  } catch { return { ok: false, networkError: true, code: "no_connection" }; }
}

// -> { ok:true, products } | { ok:false } | { ok:false, networkError:true }
export async function checkAccess(token) {
  try {
    const { status, data } = await postJson("/api/check-access", { token });
    if (data && data.ok) return { ok: true, products: data.products };
    if (status >= 500) return { ok: false, networkError: true };
    return { ok: false };
  } catch { return { ok: false, networkError: true }; }
}

// -> { ok:true, message } | { ok:false, message }
export async function requestRestore(email) {
  try {
    const { status, data } = await postJson("/api/restore", { email });
    if (data && data.ok) return { ok: true, message: data.message };
    if (status === 429) return { ok: false, message: data.message || "Too many attempts. Please try again later." };
    if (status === 400) return { ok: false, message: "Please enter a valid email address." };
    return { ok: false, message: "Something went wrong. Please try again, or email lqm@lqmmethod.com." };
  } catch { return { ok: false, message: "Couldn't reach the server. Check your connection and try again." }; }
}
