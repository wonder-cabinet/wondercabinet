// Link previews for event, artist and project pages.
//
// WhatsApp, Instagram, Facebook, iMessage, Slack, X etc. build their link
// preview (title, text, image) from the <meta> tags in the HTML they download,
// and they don't run JavaScript. The detail pages (event.html, artist.html,
// project.html) fill their content in the browser, so on their own every link
// previewed as the generic site card.
//
// vercel.json rewrites /events/:slug, /artists/:slug and /projects/:slug here.
// This function takes the normal page HTML, looks the item up in Sanity, swaps
// the <head> tags for item-specific ones (tab title, description, Open Graph,
// Twitter card, canonical URL, 1200×630 image) and returns the page. The page's
// own script then runs exactly as before: it reads the slug from the URL path.
//
// If Sanity is slow or the item isn't found, the untouched page is returned,
// so the site never breaks because of this.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const PROJECT_ID = "xdtj605l";
const DATASET = "production";
const SITE = "Wonder Cabinet";
const DEFAULT_IMAGE = "/assets/share/default.jpg";
const DEFAULT_DESC = "A space for art production and cultural development in Bethlehem, Palestine.";

const TYPES = {
  event: {
    file: "event.html",
    path: "events",
    query: `*[_type=="event" && (slug.current==$id || _id==$id) && !(_id in path("drafts.**"))][0]{
      title, subtitle, shortDescription, description, startDateTime, endDateTime,
      "loc": location->name, cover}`,
  },
  artist: {
    file: "artist.html",
    path: "artists",
    query: `*[_type=="artist" && slug.current==$id && !(_id in path("drafts.**"))][0]{name, discipline, bio, photo}`,
  },
  project: {
    file: "project.html",
    path: "projects",
    query: `*[_type=="project" && slug.current==$id && !(_id in path("drafts.**"))][0]{
      title, subtitle, description, coverImage,
      "editionCover": *[_type=="residency" && project._ref==^._id && defined(coverImage)] | order(year desc)[0].coverImage}`,
  },
};

const templates = {};
function template(file) {
  if (!templates[file]) templates[file] = readFileSync(join(process.cwd(), file), "utf8");
  return templates[file];
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Locale fields are {en, ar}; long texts may be strings or Portable Text blocks.
function plain(v) {
  if (!v) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    return v.map((b) => (b && Array.isArray(b.children) ? b.children.map((c) => c.text || "").join("") : typeof b === "string" ? b : "")).join(" ");
  }
  return "";
}
const en = (v) => (v && typeof v === "object" && !Array.isArray(v) ? plain(v.en) || plain(v.ar) : plain(v)).trim();
const ar = (v) => (v && typeof v === "object" && !Array.isArray(v) ? plain(v.ar) : "").trim();

function clip(s, n = 200) {
  s = String(s || "").replace(/\s+/g, " ").trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), n - 40)).replace(/[\s,;:.–-]+$/, "") + "…";
}

// Sanity image → 1200×630 JPEG crop, honouring the editor's hotspot if set.
function imageUrl(img) {
  const ref = img && img.asset && img.asset._ref;
  const m = ref && ref.match(/^image-([a-f0-9]+)-(\d+x\d+)-(\w+)$/);
  if (!m) return null;
  let u = `https://cdn.sanity.io/images/${PROJECT_ID}/${DATASET}/${m[1]}-${m[2]}.${m[3]}?w=1200&h=630&fit=crop&fm=jpg&q=80`;
  if (img.hotspot && typeof img.hotspot.x === "number") {
    u += `&crop=focalpoint&fp-x=${img.hotspot.x.toFixed(3)}&fp-y=${img.hotspot.y.toFixed(3)}`;
  }
  return u;
}

function eventWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Hebron", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(d);
  const hasTime = /T\d\d:\d\d/.test(iso) && !/T00:00/.test(iso);
  const time = hasTime ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Hebron", hour: "2-digit", minute: "2-digit", hour12: false }).format(d) : "";
  return [day.replace(/,/g, ""), time].filter(Boolean).join(", ");
}

function describe(type, doc) {
  if (type === "event") {
    const titleEn = en(doc.title), titleAr = ar(doc.title);
    const when = eventWhen(doc.startDateTime);
    const text = en(doc.shortDescription) || en(doc.subtitle) || en(doc.description);
    return {
      tab: titleAr && titleEn ? `${titleEn} · ${titleAr} – ${SITE}` : `${titleEn || titleAr} – ${SITE}`,
      title: titleEn || titleAr,
      desc: clip([when, doc.loc && typeof doc.loc === "string" ? doc.loc : en(doc.loc), text].filter(Boolean).join(" · ")) || DEFAULT_DESC,
      image: imageUrl(doc.cover),
      ogType: "article",
    };
  }
  if (type === "artist") {
    const nEn = en(doc.name), nAr = ar(doc.name);
    return {
      tab: nAr && nEn ? `${nEn} · ${nAr} – ${SITE}` : `${nEn || nAr} – ${SITE}`,
      title: nEn || nAr,
      desc: clip(en(doc.bio) || en(doc.discipline)) || DEFAULT_DESC,
      image: imageUrl(doc.photo),
      ogType: "profile",
    };
  }
  const tEn = en(doc.title), tAr = ar(doc.title);
  return {
    tab: tAr && tEn ? `${tEn} · ${tAr} – ${SITE}` : `${tEn || tAr} – ${SITE}`,
    title: tEn || tAr,
    desc: clip(en(doc.subtitle) ? `${en(doc.subtitle)}. ${en(doc.description)}` : en(doc.description)) || DEFAULT_DESC,
    image: imageUrl(doc.coverImage) || imageUrl(doc.editionCover),
    ogType: "website",
  };
}

// Replace the <head> share tags of a page with the given values.
export function withMeta(html, { tab, title, desc, image, url, ogType }) {
  const head = [
    `<title>${esc(tab)}</title>`,
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:type" content="${esc(ogType)}">`,
    `<meta property="og:site_name" content="${SITE}">`,
    `<meta property="og:title" content="${esc(title)}" id="og-title-meta">`,
    `<meta property="og:description" content="${esc(desc)}" id="og-desc-meta">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:image" content="${esc(image)}" id="og-image-meta">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(title)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<meta name="twitter:image" content="${esc(image)}">`,
  ].join("\n");
  const stripped = html
    .replace(/<title>[\s\S]*?<\/title>\s*/i, "")
    .replace(/<meta\s+name="description"[^>]*>\s*/gi, "")
    .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, "")
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*>\s*/gi, "")
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, "");
  // after the viewport tag if there is one, else straight after <head>
  const vp = stripped.match(/<meta\s+name="viewport"[^>]*>/i);
  if (vp) return stripped.replace(vp[0], `${vp[0]}\n${head}`);
  return stripped.replace(/<head[^>]*>/i, (m) => `${m}\n${head}`);
}

async function lookup(query, id) {
  const url = `https://${PROJECT_ID}.apicdn.sanity.io/v2024-01-01/data/query/${DATASET}` +
    `?query=${encodeURIComponent(query)}&%24id=${encodeURIComponent(JSON.stringify(id))}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Sanity HTTP ${res.status}`);
    return (await res.json()).result;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  const q = req.query || {};
  const type = TYPES[q.t] ? q.t : null;
  if (!type) return res.status(404).send("Not found");
  const cfg = TYPES[type];
  const id = String(q.id || "").slice(0, 200);
  let html = template(cfg.file);

  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "wondercabinet.space").split(",")[0].trim();
  const origin = `https://${host}`;

  if (id) {
    try {
      const doc = await lookup(cfg.query, id);
      if (doc) {
        const m = describe(type, doc);
        html = withMeta(html, {
          ...m,
          image: m.image || origin + DEFAULT_IMAGE,
          url: `${origin}/${cfg.path}/${encodeURIComponent(id)}`,
        });
      }
    } catch (err) {
      console.error(`[share] ${type} ${id}:`, err.message || err);
    }
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(200).send(html);
}
