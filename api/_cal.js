// Cal.com API v2: read, accept and decline booking requests. Requires: CAL_API_KEY (Cal.com > Settings > API keys)
import { get, hasState, put } from "./_state.js";
import { sessionFor } from "./_razorpay.js";

export const HOLD_MINUTES = 30;
export const calOn = () => !!process.env.CAL_API_KEY;
export const autoRelease = () => calOn() && hasState();
export const uidOk = (v) => /^[A-Za-z0-9_-]{6,64}$/.test(String(v ?? ""));

async function cal(path, { method = "GET", body, version = "2026-02-25" } = {}) {
  const r = await fetch((process.env.CAL_API_BASE || "https://api.cal.com") + path, {
    method,
    headers: { Authorization: `Bearer ${process.env.CAL_API_KEY}`, "cal-api-version": version, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Cal.com ${r.status} ${j?.error?.message || ""}`.trim());
  return j;
}

export async function getBooking(uid) {
  const { data } = await cal(`/v2/bookings/${uid}`);
  return Array.isArray(data) ? data[0] : data;
}

export const slotText = (start) =>
  new Date(start).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) + " IST";

// Accepts a paid booking. Cal.com then emails the Meet link. Returns { confirmed, booking }.
export async function confirmPaid(uid) {
  if (!calOn() || !uidOk(uid)) return { confirmed: false, booking: null };
  let booking = null;
  try {
    booking = await getBooking(uid);
    if (booking.status === "pending") {
      await cal(`/v2/bookings/${uid}/confirm`, { method: "POST" });
      return { confirmed: true, booking };
    }
    return { confirmed: booking.status === "accepted", booking };
  } catch (e) {
    console.error("CAL_CONFIRM_FAIL", uid, e.message);
    return { confirmed: false, booking };
  }
}

// Runs every 5 minutes. Declines requests nobody paid for, so the slot opens again.
// Requests that already existed when this was switched on are never touched.
export async function releaseUnpaid(now = Date.now()) {
  if (!autoRelease()) return;
  const since = await get("release_since");
  if (!since) return put("release_since", new Date(now).toISOString(), 10 * 365 * 86400);

  const pending = [];
  let cursor = "";
  do {
    const q = new URLSearchParams({ status: "unconfirmed", afterCreatedAt: since, limit: "50" });
    if (cursor) q.set("cursor", cursor);
    const j = await cal(`/v2/bookings?${q}`, { version: "2026-05-01" });
    pending.push(...(j.data || []));
    cursor = j.pagination?.hasMore ? j.pagination.nextCursor : "";
  } while (cursor && pending.length < 500);

  for (const b of pending) {
    try {
      if (b.status !== "pending" || !sessionFor(b.eventType?.slug)) continue;
      const created = Date.parse(b.createdAt);
      if (!(created >= Date.parse(since)) || now - created < HOLD_MINUTES * 60000) continue;
      if (await get(`paid:${b.uid}`)) { await confirmPaid(b.uid); continue; }              // paid, but accepting it failed earlier
      if ((await get(`claim:${b.uid}`)) || (await get(`order:${b.uid}`))) continue;        // UPI reference sent, or checkout just opened
      await cal(`/v2/bookings/${b.uid}/decline`, { method: "POST", body: { reason: "No payment was received, so this slot was released. You are welcome to book again on the website." } });
      console.log("RELEASED_UNPAID", b.uid);
    } catch (e) { console.error("RELEASE_FAIL", b.uid, e.message); }
  }
}
