// GET  /api/rzp-order -> { enabled }
// POST /api/rzp-order { slug, slot, uid } -> { order_id, key_id, amount, currency }
import { SOURCE, enabled, rzp, sessionFor } from "./_razorpay.js";

const clean = (v, n) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);

export default async function handler(req, res) {
  if (req.method === "GET") return res.status(200).json({ enabled: enabled() });
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed. Use POST." });
  if (!enabled()) return res.status(503).json({ error: "Online payment is not available right now." });

  try {
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const s = sessionFor(b.slug);
    if (!s) return res.status(400).json({ error: "Unknown session." });

    const order = await rzp("/orders", {
      amount: s.rupees * 100,
      currency: "INR",
      receipt: "call_" + Date.now(),
      notes: { source: SOURCE, slug: b.slug, session: s.name, slot: clean(b.slot, 80) || "-", booking: clean(b.uid, 80) || "-" },
    });
    return res.status(200).json({ order_id: order.id, amount: order.amount, currency: order.currency, key_id: process.env.RAZORPAY_KEY_ID });
  } catch (e) {
    console.error("RZP_ORDER_FAIL", e.message);
    return res.status(502).json({ error: "Could not start the payment. Please try again." });
  }
}
