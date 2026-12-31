// Sends website changes to the Google Calendar (scripts/calendar-push.mjs).
//
// POST: called by a Sanity webhook when an event is published, and by the
// GitHub Action as a backstop. It takes nothing from the request and does
// nothing unless a published event changed since the last run, so it needs no
// secret: calling it can only cause a sync that was already due.
//
// GET: lists what would change, without changing it. Preview deployments
// only, or with ?secret=<CRON_SECRET>.
import { runPush, pushIsDue } from "../scripts/calendar-push.mjs";

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const allowed = process.env.VERCEL_ENV === "preview" || (process.env.CRON_SECRET && req.query.secret === process.env.CRON_SECRET);
      if (!allowed) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      res.status(200).json(await runPush({ dryRun: true }));
      return;
    }
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }
    // Previews share the live calendar and content, so they never write.
    if (process.env.VERCEL_ENV !== "production" || !(await pushIsDue())) {
      res.status(200).json({ ok: true, note: "nothing to do" });
      return;
    }
    const { applied } = await runPush();
    res.status(200).json({ ok: true, changes: applied.length });
  } catch (err) {
    console.error("calendar-push failed", err);
    // 200 so Sanity doesn't keep retrying. The problem is shown on the
    // "Calendar sync" page in Studio.
    res.status(200).json({ ok: false });
  }
}
