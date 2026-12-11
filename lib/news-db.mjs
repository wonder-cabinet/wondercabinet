// Newsletter database access — Supabase project `wonder-cabinet` (Frankfurt),
// Postgres schema `newsletter`. Server-side only: uses the service role key,
// which must never reach the browser.
//
// Talks to Supabase's REST layer (PostgREST) directly with fetch, no SDK, the
// same way lib/sanity-client.mjs talks to Sanity. The `newsletter` schema has
// to be listed under Supabase → Project Settings → Data API → Exposed schemas,
// and every request names it with the Content-Profile / Accept-Profile header.
//
// Env: NEWS_SUPABASE_URL (https://<ref>.supabase.co), NEWS_SUPABASE_SERVICE_KEY.

const SCHEMA = "newsletter";

function conf() {
  const url = (process.env.NEWS_SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.NEWS_SUPABASE_SERVICE_KEY || "";
  if (!url || !key) throw new Error("NEWS_SUPABASE_URL / NEWS_SUPABASE_SERVICE_KEY not set");
  return { url, key };
}

// New-style secret keys (sb_secret_…) go on the apikey header only: they aren't
// JWTs, and Supabase may reject them as a Bearer token. A legacy service_role key
// (a JWT, starts with "eyJ") still also needs the Authorization header.
function headers(key, extra) {
  return {
    apikey: key,
    ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}),
    "Content-Type": "application/json",
    "Content-Profile": SCHEMA,
    "Accept-Profile": SCHEMA,
    ...extra,
  };
}

async function failure(res, what) {
  let detail = "";
  try { detail = (await res.text()).slice(0, 300); } catch {}
  return new Error(`${what} failed: HTTP ${res.status} ${detail}`);
}

// Call a function in the newsletter schema, e.g. rpc("subscribe", { p_email }).
export async function rpc(fn, args = {}) {
  const { url, key } = conf();
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: headers(key),
    body: JSON.stringify(args),
  });
  if (!res.ok) throw await failure(res, `rpc ${fn}`);
  return res.json();
}

// Insert one row (or an array of rows) into a newsletter table.
export async function insert(table, rows) {
  const { url, key } = conf();
  const res = await fetch(`${url}/rest/v1/${table}`, {
    method: "POST",
    headers: headers(key, { Prefer: "return=minimal" }),
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw await failure(res, `insert ${table}`);
}

// Read rows: select("issues", "id=eq.<uuid>&select=*") → array
export async function select(table, query) {
  const { url, key } = conf();
  const res = await fetch(`${url}/rest/v1/${table}?${query}`, { headers: headers(key) });
  if (!res.ok) throw await failure(res, `select ${table}`);
  return res.json();
}

// Insert / update / delete that return the affected rows (Prefer: return=representation).
async function write(method, path, body) {
  const { url, key } = conf();
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: headers(key, { Prefer: "return=representation" }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw await failure(res, `${method} ${path.split("?")[0]}`);
  return res.json();
}
export const insertReturning = (table, rows) => write("POST", table, rows);
export const update = (table, query, patch) => write("PATCH", `${table}?${query}`, patch);
export const remove = (table, query) => write("DELETE", `${table}?${query}`);
