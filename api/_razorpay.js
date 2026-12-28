// Shared Razorpay helpers. Prices live here, on the server: the browser only sends which session was booked.
// Requires: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET
import crypto from "crypto";

export const SOURCE = "timeline-booking";
export const SESSIONS = {
  "clarity-call-30": { name: "Clarity Call", rupees: 1499 },
  "dincharya-45": { name: "Dincharya Reset", rupees: 1999 },
  "deep-dive-60": { name: "Deep Dive", rupees: 2499 },
};
export const sessionFor = (slug) => (Object.hasOwn(SESSIONS, String(slug)) ? SESSIONS[slug] : null);

// Off until all three values are set. Test keys never work on the live site unless RAZORPAY_ALLOW_TEST=1.
export function enabled() {
  const { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, RAZORPAY_ALLOW_TEST } = process.env;
  if (!id || !RAZORPAY_KEY_SECRET || !RAZORPAY_WEBHOOK_SECRET) return false;
  return id.startsWith("rzp_live_") || (id.startsWith("rzp_test_") && RAZORPAY_ALLOW_TEST === "1");
}

export async function rzp(path, body) {
  const { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET } = process.env;
  const r = await fetch((process.env.RAZORPAY_API_BASE || "https://api.razorpay.com/v1") + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Basic " + Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString("base64"),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.description || `Razorpay ${r.status}`);
  return j;
}

export function signatureOk(message, signature, secret) {
  if (!secret || typeof signature !== "string") return false;
  const want = Buffer.from(crypto.createHmac("sha256", secret).update(message).digest("hex"));
  const got = Buffer.from(signature);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// Looks up the order behind a payment. Only this server can create orders, so its notes and amount can be trusted;
// notes on the payment itself may be missing or set by the browser.
// Returns null if the payment is not for a call. short: less than the price arrived (for example, a Razorpay offer).
export async function ourPayment(p) {
  if (!p || p.currency !== "INR" || !/^order_\w+$/.test(p.order_id || "")) return null;
  const order = await rzp(`/orders/${p.order_id}`);
  const s = sessionFor(order.notes?.slug);
  if (!s || order.notes.source !== SOURCE || order.currency !== "INR" || order.amount !== s.rupees * 100) return null;
  return { ...p, notes: order.notes, price: s.rupees, short: p.amount < order.amount };
}

// Razorpay refunds payments that are authorised but never captured, so capture here if the account does not do it itself.
export async function capture(p) {
  if (p.status !== "authorized") return p;
  try { return await rzp(`/payments/${p.id}/capture`, { amount: p.amount, currency: p.currency }); }
  catch { return rzp(`/payments/${p.id}`); }   // already captured in the meantime
}
