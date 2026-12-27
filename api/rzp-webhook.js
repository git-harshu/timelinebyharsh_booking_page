// POST /api/rzp-webhook. Add this URL in Razorpay > Webhooks with events payment.authorized and payment.captured.
// This is the source of truth: it emails Harsh and the customer even if the customer closed the page.
import { capture, enabled, isOurs, signatureOk } from "./_razorpay.js";
import { sendPaidBooking } from "./_mail.js";

async function raw(req) {
  const chunks = [];
  for await (const c of req) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed. Use POST." });
  if (!enabled()) return res.status(503).json({ error: "Not configured." });

  const body = await raw(req);
  if (!signatureOk(body, req.headers["x-razorpay-signature"], process.env.RAZORPAY_WEBHOOK_SECRET))
    return res.status(400).json({ error: "Bad signature." });

  const evt = JSON.parse(body.toString("utf8"));
  const p = evt?.payload?.payment?.entity;
  if (!isOurs(p)) return res.status(200).json({ ok: true, ignored: true });

  if (evt.event === "payment.authorized") {
    try { await capture(p); }   // Razorpay then sends payment.captured
    catch (e) { console.error("RZP_CAPTURE_FAIL", p.id, e.message); return res.status(500).json({ error: "Capture failed." }); }
  } else if (evt.event === "payment.captured") {
    // A mail failure must not make Razorpay disable the webhook. The payment is still in the Razorpay dashboard.
    try {
      const out = await sendPaidBooking(p);
      out.forEach((r) => r.status === "rejected" && console.error("RZP_MAIL_FAIL", p.id, r.reason?.message));
    } catch (e) { console.error("RZP_MAIL_FAIL", p.id, e.message); }
  }
  return res.status(200).json({ ok: true });
}
