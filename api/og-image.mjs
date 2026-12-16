// Link-preview picture for event, artist and project pages.
//
// api/share.mjs points og:image at /og/<sanity image id>.jpg on our own
// domain (vercel.json rewrites that here). This function fetches a 1200×630
// JPEG crop of that Sanity image and returns it.
//
// Why not link cdn.sanity.io directly (as before): WhatsApp shows no picture
// when the image is slow to arrive or too heavy (keep it under ~300 KB), and
// the on-the-fly crop of a multi-MB original from Sanity can be both. Serving
// it from our domain lets us check the size, step the quality down until it
// fits, and keep the result in Vercel's cache so later shares are instant
// (and don't add to the Sanity bandwidth).
//
// Only images of this site's Sanity project can be fetched (the id is checked
// against Sanity's image id pattern), so this is not an open proxy.

const PROJECT_ID = "xdtj605l";
const DATASET = "production";
const MAX_BYTES = 290 * 1024;
const FALLBACK = "/assets/share/default.jpg";

// Tried in order until one comes in under MAX_BYTES.
const STEPS = [
  { w: 1200, h: 630, q: 75 },
  { w: 1200, h: 630, q: 60 },
  { w: 1000, h: 525, q: 55 },
  { w: 800, h: 420, q: 50 },
];

const num01 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
};

export default async function handler(req, res) {
  const q = req.query || {};
  const id = String(q.i || "").replace(/\.jpg$/i, "");
  const m = id.match(/^(?:image-)?([a-f0-9]{20,64})-(\d{1,5}x\d{1,5})-(jpg|jpeg|png|webp|gif|tif|tiff|avif|heic)$/i);
  if (!m) return res.redirect(302, FALLBACK);

  const fx = num01(q.x), fy = num01(q.y);
  const base = `https://cdn.sanity.io/images/${PROJECT_ID}/${DATASET}/${m[1]}-${m[2]}.${m[3]}`;

  for (const s of STEPS) {
    let u = `${base}?w=${s.w}&h=${s.h}&fit=crop&fm=jpg&q=${s.q}`;
    if (fx !== null && fy !== null) u += `&crop=focalpoint&fp-x=${fx.toFixed(3)}&fp-y=${fy.toFixed(3)}`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const r = await fetch(u, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
      if (!r.ok) throw new Error(`Sanity HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_BYTES && s !== STEPS[STEPS.length - 1]) continue;
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Content-Length", String(buf.length));
      res.setHeader("X-Preview-Size", `${s.w}x${s.h} q${s.q}`);
      return res.status(200).send(buf);
    } catch (err) {
      console.error(`[og-image] ${id}:`, err.message || err);
      break;
    }
  }
  // Something went wrong: send the site's default card rather than nothing.
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("CDN-Cache-Control", "no-store");
  res.setHeader("Vercel-CDN-Cache-Control", "no-store");
  return res.redirect(302, FALLBACK);
}
