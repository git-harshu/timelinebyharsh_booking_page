// GET  /api/rzp-order -> { enabled, release }   release: unpaid requests are declined after 30 minutes
// POST /api/rzp-order { slug, slot, uid } -> { order_id, key_id, amount, currency }
import { SOURCE, enabled, rzp, sessionFor } from "./_razorpay.js";
import { HOLD_MINUTES, autoRelease, calOn, getBooking, slotText, uidOk } from "./_cal.js";
import { put } from "./_state.js";

const clean = (v, n) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);

export default async function handler(req, res) {
  if (req.method === "GET") return res.status(200).json({ enabled: enabled(), release: autoRelease() });
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed. Use POST." });
  if (!enabled()) return res.status(503).json({ error: "Online payment is not available right now." });

  try {
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    let slug = b.slug, slot = clean(b.slot, 80) || "-";
    const uid = uidOk(b.uid) ? b.uid : "";

    // The real booking decides the price, not the browser. A released or finished booking cannot be paid for.
    if (calOn() && uid) {
      const booking = await getBooking(uid);
      if (booking?.status !== "pending") return res.status(409).json({ error: "This booking request is no longer open. Please choose a time again." });
      slug = booking.eventType?.slug;
      slot = slotText(booking.start);
    }
    const s = sessionFor(slug);
    if (!s) return res.status(400).json({ error: "Unknown session." });

    const order = await rzp("/orders", {
      amount: s.rupees * 100,
      currency: "INR",
      receipt: "call_" + Date.now(),
      notes: { source: SOURCE, slug, session: s.name, slot, booking: uid || "-" },
    });
    if (uid) await put(`order:${uid}`, order.id, HOLD_MINUTES * 60);   // do not release the slot while they are paying
    return res.status(200).json({ order_id: order.id, amount: order.amount, currency: order.currency, key_id: process.env.RAZORPAY_KEY_ID });
  } catch (e) {
    console.error("RZP_ORDER_FAIL", e.message);
    return res.status(502).json({ error: "Could not start the payment. Please try again, or pay by UPI below." });
  }
}
