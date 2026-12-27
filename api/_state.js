// Small key-value memory (Cloudflare KV, binding STATE): which bookings were paid, claimed by UPI, or are being paid right now.
import { env } from "cloudflare:workers";

const DAY = 86400;
export const hasState = () => !!env.STATE;
export const get = async (k) => (env.STATE ? env.STATE.get(k) : null);
export const put = async (k, v, ttl = 60 * DAY) => { if (env.STATE) await env.STATE.put(k, String(v), { expirationTtl: ttl }); };
