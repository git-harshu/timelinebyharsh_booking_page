// POST /api/upi-claim { email, utr, amount, session, slot, uid } -> { ok: true }
// Emails Harsh a payment to verify (and acknowledges the visitor). It does not confirm anything by itself.
import { SESSIONS, sessionFor } from "./_razorpay.js";
import { calOn, getBooking, uidOk } from "./_cal.js";
import { put } from "./_state.js";
import { sendPaymentClaim } from "./_mail.js";

const AMOUNTS = new Set(Object.values(SESSIONS).map((s) => s.rupees));
const clean = (v, n) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed. Use POST." });

  try {
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const email = clean(b.email, 120);
    const utr = clean(b.utr, 30);
    const amount = Number(b.amount);
    const session = clean(b.session, 80);
    const slot = clean(b.slot, 80) || "-";

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return res.status(400).json({ error: "Please enter the email you booked with." });
    if (!/^[A-Za-z0-9]{8,24}$/.test(utr)) return res.status(400).json({ error: "Please enter the UTR or reference number from your UPI app." });
    if (!AMOUNTS.has(amount)) return res.status(400).json({ error: "Invalid amount." });
    if (!session) return res.status(400).json({ error: "Missing session." });

    const uid = uidOk(b.uid) ? b.uid : "";
    if (uid && calOn()) {
      const booking = await getBooking(uid).catch(() => null);
      if (booking && booking.status !== "pending") return res.status(409).json({ error: "This booking request is no longer open. If you have already paid, message me on Instagram with your UTR." });
      const s = booking && sessionFor(booking.eventType?.slug);
      if (s && s.rupees !== amount) return res.status(400).json({ error: "Invalid amount." });
    }
    if (uid) await put(`claim:${uid}`, utr);   // keeps the slot until Harsh has checked the payment

    await sendPaymentClaim({ email, utr, amount, session, slot });
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: "Could not send your payment reference. Please reply to your booking email instead." });
  }
}
