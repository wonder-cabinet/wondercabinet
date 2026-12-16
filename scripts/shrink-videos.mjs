#!/usr/bin/env node
// Shrink uploaded videos into small, web-friendly MP4s.
//
// Editors upload whatever the camera or editing app gives them (.mov files of
// 10 to 150 MB). The website plays these straight from Sanity's CDN, and every
// byte counts against Sanity's monthly bandwidth. This script finds every
// video file that a document uses, converts it to an H.264/AAC MP4 at most
// 1280 px wide (720p for 16:9) with fast start, uploads that copy to Sanity,
// and points the documents at the copy. The original stays in Sanity's media
// library, unused, so nothing is lost.
//
// Runs in GitHub Actions (.github/workflows/shrink-videos.yml) every hour and
// on demand. Needs ffmpeg on the PATH and SANITY_TOKEN with write access.
//
//   node scripts/shrink-videos.mjs             # convert and swap
//   node scripts/shrink-videos.mjs --dry-run   # only list what it would convert
//
// A converted copy is named "<original name>-web.mp4"; files with that suffix
// are never converted again. An .mp4 under 8 MB is left alone.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const run = promisify(execFile);

const PROJECT_ID = 'xdtj605l';
const DATASET = 'production';
const API_VERSION = 'v2024-01-01';
const API = `https://${PROJECT_ID}.api.sanity.io/${API_VERSION}`;
const SUFFIX = '-web.mp4';
const KEEP_MP4_UNDER = 8 * 1000 * 1000;   // an .mp4 under 8 MB is left as it is
const MAX_PER_RUN = 10;                   // keeps one run well inside the job's time limit

const DRY = process.argv.includes('--dry-run');
const TOKEN = process.env.SANITY_TOKEN;
if (!TOKEN && !DRY) { console.error('SANITY_TOKEN is not set'); process.exit(1); }
const auth = TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {};

async function groq(query, params = {}) {
  const u = new URL(`${API}/data/query/${DATASET}`);
  u.searchParams.set('query', query);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(`$${k}`, JSON.stringify(v));
  u.searchParams.set('perspective', 'raw');   // drafts too, so a draft never keeps the big file
  const res = await fetch(u, { headers: auth });
  if (!res.ok) throw new Error(`Sanity query failed: ${res.status} ${await res.text()}`);
  return (await res.json()).result;
}

async function mutate(mutations) {
  const res = await fetch(`${API}/data/mutate/${DATASET}?returnIds=true`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mutations }),
  });
  if (!res.ok) throw new Error(`Sanity mutate failed: ${res.status} ${await res.text()}`);
  return res.json();
}

// Every path in `doc` where a reference points at `assetId`, written so a
// Sanity patch can set it, e.g. content[_key=="abc"].videoFile.asset._ref
function refPaths(node, assetId, at = '') {
  if (Array.isArray(node)) {
    return node.flatMap((item, i) => {
      const seg = item && typeof item === 'object' && item._key ? `[_key=="${item._key}"]` : `[${i}]`;
      return refPaths(item, assetId, at + seg);
    });
  }
  if (node && typeof node === 'object') {
    if (node._ref === assetId) return [`${at}._ref`];
    return Object.entries(node).flatMap(([k, v]) => (k.startsWith('_') ? [] : refPaths(v, assetId, at ? `${at}.${k}` : k)));
  }
  return [];
}

const candidates = await groq(`*[_type == "sanity.fileAsset" && mimeType match "video/*"
    && !(originalFilename match $suffix)
    && count(*[references(^._id)]) > 0
    && !(mimeType == "video/mp4" && size < $keepUnder)]
  | order(_createdAt desc) { _id, originalFilename, mimeType, size, url }`,
  { suffix: `*${SUFFIX}`, keepUnder: KEEP_MP4_UNDER });

if (!candidates.length) { console.log('No videos to shrink.'); process.exit(0); }
console.log(`${candidates.length} video(s) to shrink${candidates.length > MAX_PER_RUN ? `, doing ${MAX_PER_RUN} this run` : ''}:`);
for (const a of candidates) console.log(`  ${a.originalFilename} (${(a.size / 1e6).toFixed(1)} MB, ${a.mimeType})`);
if (DRY) process.exit(0);

let failed = 0;
for (const asset of candidates.slice(0, MAX_PER_RUN)) {
  const dir = await mkdtemp(path.join(tmpdir(), 'shrink-'));
  try {
    const src = path.join(dir, 'in');
    const out = path.join(dir, 'out.mp4');
    const dl = await fetch(asset.url);
    if (!dl.ok) throw new Error(`download failed: ${dl.status}`);
    await writeFile(src, Buffer.from(await dl.arrayBuffer()));

    // H.264 High, at most 1280 px wide (never upscaled), constant quality with
    // a bitrate cap, 30 fps at most, AAC audio, index up front so playback
    // starts before the whole file has loaded.
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', "scale='min(1280,iw)':-2:flags=lanczos,fps=fps='min(30,source_fps)'",
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-maxrate', '1800k', '-bufsize', '3600k',
      '-profile:v', 'high', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
      '-movflags', '+faststart', out], { maxBuffer: 1 << 24 });

    const newSize = (await stat(out)).size;
    const base = (asset.originalFilename || 'video').replace(/\.[^.]+$/, '');
    const filename = `${base}${SUFFIX}`;
    const up = await fetch(`${API}/assets/files/${DATASET}?filename=${encodeURIComponent(filename)}`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'video/mp4' }, body: await readFile(out),
    });
    if (!up.ok) throw new Error(`upload failed: ${up.status} ${await up.text()}`);
    const newId = (await up.json()).document._id;

    const docs = await groq(`*[references($id)]`, { id: asset._id });
    const mutations = [];
    for (const doc of docs) {
      const set = Object.fromEntries(refPaths(doc, asset._id).map((p) => [p, newId]));
      if (Object.keys(set).length) mutations.push({ patch: { id: doc._id, ifRevisionID: doc._rev, set } });
    }
    if (mutations.length) await mutate(mutations);
    console.log(`✓ ${asset.originalFilename}: ${(asset.size / 1e6).toFixed(1)} MB → ${(newSize / 1e6).toFixed(1)} MB, ${mutations.length} document(s) updated`);
  } catch (err) {
    failed++;
    console.error(`✗ ${asset.originalFilename}: ${err.message}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
process.exit(failed ? 1 : 0);
