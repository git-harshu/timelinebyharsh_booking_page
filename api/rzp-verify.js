// POST /api/rzp-verify { razorpay_order_id, razorpay_payment_id, razorpay_signature } -> { paid }
// Tells the page whether the payment is real. The emails are sent by the webhook, which also works if the browser is closed.
import { capture, enabled, ourPayment, rzp, signatureOk } from "./_razorpay.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed. Use POST." });
  if (!enabled()) return res.status(503).json({ paid: false });

  try {
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const { razorpay_order_id: order, razorpay_payment_id: id, razorpay_signature: sig } = b;
    if (!/^order_\w+$/.test(order || "") || !/^pay_\w+$/.test(id || "") || !signatureOk(`${order}|${id}`, sig, process.env.RAZORPAY_KEY_SECRET))
      return res.status(400).json({ paid: false });

    let p = await rzp(`/payments/${id}`);
    if (p.order_id !== order || !(await ourPayment(p))) return res.status(400).json({ paid: false });
    p = await capture(p);
    return res.status(200).json({ paid: p.status === "captured" });
  } catch (e) {
    console.error("RZP_VERIFY_FAIL", e.message);
    return res.status(502).json({ paid: false });
  }
}
