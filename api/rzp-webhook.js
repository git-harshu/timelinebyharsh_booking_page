// POST /api/rzp-webhook. Add this URL in Razorpay > Webhooks with events payment.authorized and payment.captured.
// This is the source of truth: it accepts the booking in Cal.com and emails Harsh and the customer, even if the customer closed the page.
import { capture, enabled, ourPayment, signatureOk } from "./_razorpay.js";
import { sendPaidBooking } from "./_mail.js";
import { calOn, confirmPaid, getBooking, uidOk } from "./_cal.js";
import { get, put } from "./_state.js";

async function raw(req) {
  const chunks = [];
  for await (const c of req) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

// A mail failure must not make Razorpay disable the webhook. The payment is still in the Razorpay dashboard.
async function mail(p, info) {
  try {
    const out = await sendPaidBooking(p, info);
    out.forEach((r) => r.status === "rejected" && console.error("RZP_MAIL_FAIL", p.id, r.reason?.message));
  } catch (e) { console.error("RZP_MAIL_FAIL", p.id, e.message); }
}

// Less than the price arrived: keep the slot and let Harsh decide. It is never confirmed automatically.
async function review(p, uncaptured) {
  const uid = p.notes.booking;
  if (uidOk(uid)) await put(`claim:${uid}`, p.id);
  const booking = calOn() && uidOk(uid) ? await getBooking(uid).catch(() => null) : null;
  await mail(p, { short: true, uncaptured, attendee: booking?.attendees?.[0] });
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed. Use POST." });
  if (!enabled()) return res.status(503).json({ error: "Not configured." });

  const body = await raw(req);
  if (!signatureOk(body, req.headers["x-razorpay-signature"], process.env.RAZORPAY_WEBHOOK_SECRET))
    return res.status(400).json({ error: "Bad signature." });

  const evt = JSON.parse(body.toString("utf8"));
  if (evt.event !== "payment.authorized" && evt.event !== "payment.captured") return res.status(200).json({ ok: true, ignored: true });
  let p;
  try { p = await ourPayment(evt?.payload?.payment?.entity); }
  catch (e) { console.error("RZP_LOOKUP_FAIL", e.message); return res.status(500).json({ error: "Lookup failed." }); }   // Razorpay tries again later
  if (!p) return res.status(200).json({ ok: true, ignored: true });

  if (evt.event === "payment.authorized") {
    try {
      const now = await capture(p);   // Razorpay then sends payment.captured
      if (p.short && now.status === "authorized" && !(await get(`held:${p.id}`))) { await review(p, true); await put(`held:${p.id}`, 1); }
    }
    catch (e) { console.error("RZP_CAPTURE_FAIL", p.id, e.message); return res.status(500).json({ error: "Capture failed." }); }
  } else if (evt.event === "payment.captured") {
    if (await get(`done:${p.id}`)) return res.status(200).json({ ok: true, repeat: true });   // Razorpay sometimes sends the same event twice
    if (p.short) {
      await review(p, false);
      await put(`done:${p.id}`, 1);
      return res.status(200).json({ ok: true, review: true });
    }
    const uid = p.notes.booking;
    const earlier = await get(`paid:${uid}`);
    const duplicate = uid !== "-" && !!earlier && earlier !== p.id;
    if (!duplicate) await put(`paid:${uid}`, p.id);
    const { confirmed, booking } = await confirmPaid(uid);
    await mail(p, { confirmed, duplicate, attendee: booking?.attendees?.[0] });
    await put(`done:${p.id}`, 1);
  }
  return res.status(200).json({ ok: true });
}
