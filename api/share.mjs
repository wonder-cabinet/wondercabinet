// Link previews for event, artist, project and reservation pages.
//
// WhatsApp, Instagram, Facebook, iMessage, Slack, X etc. build their link
// preview (title, text, image) from the <meta> tags in the HTML they download,
// and they don't run JavaScript. The detail pages (event.html, artist.html,
// project.html) fill their content in the browser, so on their own every link
// previewed as the generic site card.
//
// vercel.json rewrites /events/:slug, /artists/:slug, /projects/:slug and
// /reserve/:name/:period here.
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
      "loc": location->name, cover,
      "blocks": content[_type in ["contentImage","contentFullBleedPhoto","contentTwoColumn","contentGallery"]][0...12]{_type, image, "first": images[0]}}`,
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
      "blocks": content[_type in ["contentImage","contentFullBleedPhoto","contentTwoColumn","contentGallery"]][0...12]{_type, image, "first": images[0]},
      "editionCover": *[_type=="residency" && project._ref==^._id && defined(coverImage)] | order(year desc)[0].coverImage}`,
  },
  // A reservation page is keyed by its link name plus the month of its first
  // night (/reserve/fukasa/122026), so every page with that link name is
  // fetched and the right month is picked in pick().
  reserve: {
    file: "reserve/index.html",
    path: "reserve",
    query: `*[_type=="reservationPage" && slug.current==$id && !(_id in path("drafts.**"))]{
      title, headline, intro, "slug": slug.current, nights,
      "ev": events[0]->{cover, coverImage,
        "blocks": content[_type in ["contentImage","contentFullBleedPhoto","contentTwoColumn","contentGallery"]][0...12]{_type, image, "first": images[0]}}}`,
  },
};

// Same key as reserve/index.html: link name + MMYYYY of the first night.
function reserveKey(p) {
  const d = (p.nights || []).map((n) => n && n.date).filter(Boolean).sort()[0];
  return d ? `${p.slug}/${d.slice(5, 7)}${d.slice(0, 4)}` : null;
}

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

// Sanity image → path of its 1200×630 preview on our own domain
// (/og/<id>.jpg, served by api/og-image.mjs, which keeps it small enough for
// WhatsApp). Honours the editor's hotspot if set. share() prefixes the origin.
function imageUrl(img) {
  const ref = img && img.asset && img.asset._ref;
  const m = ref && ref.match(/^image-([a-f0-9]+)-(\d+x\d+)-(\w+)$/);
  if (!m) return null;
  let u = `/og/${m[1]}-${m[2]}-${m[3]}.jpg`;
  if (img.hotspot && typeof img.hotspot.x === "number") {
    u += `?x=${img.hotspot.x.toFixed(3)}&y=${img.hotspot.y.toFixed(3)}`;
  }
  return u;
}

// First picture in a page's content blocks (image, full-bleed photo,
// two-column image, or the first picture of a gallery).
function firstBlockImage(blocks) {
  for (const b of blocks || []) {
    const img = b && (b._type === "contentGallery" ? b.first : b.image);
    if (imageUrl(img)) return img;
  }
  return null;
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
      // The event page shows its content pictures first (the cover only when
      // there are none), so the preview uses the first picture on the page.
      image: imageUrl(firstBlockImage(doc.blocks)) || imageUrl(doc.cover),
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
  if (type === "reserve") {
    const tEn = en(doc.title) || ar(doc.title);
    const head = en(doc.headline).split(/\n+/).map((l) => l.trim()).filter(Boolean).join(" · ");
    return {
      tab: `${tEn} · Reserve a table · ${SITE}`,
      title: `${tEn} · Reserve a table`,
      desc: clip([head, en(doc.intro).split(/\n\s*\n/)[0]].filter(Boolean).join(". ")) || DEFAULT_DESC,
      image: doc.ev ? imageUrl(firstBlockImage(doc.ev.blocks)) || imageUrl(doc.ev.cover) || imageUrl(doc.ev.coverImage) : null,
      ogType: "website",
    };
  }
  const tEn = en(doc.title), tAr = ar(doc.title);
  return {
    tab: tAr && tEn ? `${tEn} · ${tAr} – ${SITE}` : `${tEn || tAr} – ${SITE}`,
    title: tEn || tAr,
    desc: clip(en(doc.subtitle) ? `${en(doc.subtitle)}. ${en(doc.description)}` : en(doc.description)) || DEFAULT_DESC,
    image: imageUrl(doc.coverImage) || imageUrl(doc.editionCover) || imageUrl(firstBlockImage(doc.blocks)),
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
    `<meta property="og:image:secure_url" content="${esc(image)}">`,
    `<meta property="og:image:type" content="image/jpeg">`,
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
  // /reserve/:name/:period → look up the link name, then match the month.
  const [name, period] = type === "reserve" ? id.split("/") : [id];
  let html = template(cfg.file);

  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "wondercabinet.space").split(",")[0].trim();
  const origin = `https://${host}`;

  if (id) {
    try {
      let doc = await lookup(cfg.query, type === "reserve" ? name : id);
      if (type === "reserve") doc = (doc || []).find((p) => reserveKey(p) === `${name}/${period}`);
      if (doc) {
        const m = describe(type, doc);
        html = withMeta(html, {
          ...m,
          image: origin + (m.image || DEFAULT_IMAGE),
          url: `${origin}/${cfg.path}/${id.split("/").map(encodeURIComponent).join("/")}`,
        });
      }
    } catch (err) {
      console.error(`[share] ${type} ${id}:`, err.message || err);
    }
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(200).send(html);
}
