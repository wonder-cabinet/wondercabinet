#!/usr/bin/env node
// Send a newsletter issue. Talks to the live site's /api/news?a=send, so the
// provider keys stay in Vercel; this script only needs the admin token.
//
//   export NEWS_ADMIN_TOKEN=…            (same value as in Vercel)
//   export NEWS_API=https://www.wondercabinet.space   (optional, this is the default)
//
//   node scripts/news-send.mjs status  <issue-id>
//   node scripts/news-send.mjs preview <issue-id> [en|ar]        → writes news-preview-<lang>.html
//   node scripts/news-send.mjs test    <issue-id> <email>[,<email>…] [en|ar|both]
//   node scripts/news-send.mjs send    <issue-id>                 → asks you to type the audience size
//   node scripts/news-send.mjs retry   <issue-id>                 → resend the ones that failed

import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

const API = (process.env.NEWS_API || "https://www.wondercabinet.space").replace(/\/+$/, "");
const TOKEN = process.env.NEWS_ADMIN_TOKEN;
const [cmd, issue, a3, a4] = process.argv.slice(2);

function usage(msg) {
  if (msg) console.error(msg);
  console.error("usage: news-send.mjs status|preview|test|send|retry <issue-id> …  (see the top of this file)");
  process.exit(1);
}
if (!TOKEN) usage("NEWS_ADMIN_TOKEN is not set");
if (!cmd || !issue) usage();

async function call(body) {
  const res = await fetch(`${API}/api/news?a=send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ issue, ...body }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${out.error || JSON.stringify(out)}`);
  return out;
}

const show = (x) => console.log(JSON.stringify(x, null, 2));

try {
  if (cmd === "status") show(await call({ mode: "status" }));
  else if (cmd === "preview") {
    const lang = a3 === "ar" ? "ar" : "en";
    const r = await call({ mode: "preview", lang });
    const file = `news-preview-${lang}.html`;
    writeFileSync(file, r.html);
    console.log(`Subject: ${r.subject}\nWrote ${file}`);
  } else if (cmd === "test") {
    if (!a3) usage("test needs an email address");
    show(await call({ mode: "test", to: a3.split(","), lang: a4 || "both" }));
  } else if (cmd === "send" || cmd === "retry") {
    const st = await call({ mode: "status" });
    show(st);
    if (st.provider === "log") throw new Error("The site's mail provider is still 'log'. Nothing would be delivered.");
    const total = st.audience.total;
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(
      `\nThis ${cmd === "retry" ? "retries failed emails of" : "sends"} "${st.issue.title || issue}" to the list (${total} active subscribers).\nType ${total} to go ahead: `
    );
    rl.close();
    if (answer.trim() !== String(total)) usage("Cancelled.");
    let mode = cmd;
    for (;;) {
      const r = await call({ mode, confirm: issue });
      const c = r.progress.counts || {};
      console.log(`${new Date().toLocaleTimeString()}  sent ${c.sent || 0} · failed ${c.failed || 0} · skipped ${c.skipped || 0} · left ${r.progress.remaining}`);
      if (!r.progress.remaining) break;
      mode = "send";
    }
    console.log("Done.");
  } else usage(`unknown command ${cmd}`);
} catch (err) {
  console.error(err.message || err);
  process.exit(1);
}
