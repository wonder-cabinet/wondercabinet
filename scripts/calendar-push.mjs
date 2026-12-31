// Wonder Cabinet — Sanity → Google Calendar (the other half of
// calendar-sync.mjs). Runs only on Vercel, which holds the Google key.
//
// Who is in charge of what:
//  - Date and time: the calendar. Never changed here, with one exception: an
//    all-day entry whose event has an hour on the website gets that hour.
//  - Title (so also "POSTPONED - ..."): the website, once someone has edited
//    it there. Until then calendar title edits still flow to the website.
//  - A published upcoming event with no calendar entry gets one.
//  - Each linked entry's description gets a link to the event page. The rest
//    of the description is left alone.
//  - Nothing is ever deleted, and an entry deleted on the calendar is not
//    recreated.
// Weekly events (one doc that rolls forward) are skipped. Dated episodes only
// get their title.
import { createHash } from "node:crypto";
import { getGoogleAccessToken } from "../lib/google-auth.mjs";
import { sanityQuery, sanityMutate } from "../lib/sanity-client.mjs";
import { sameEventTitle, parseCalendarTitle, utcToHebronIso, calendarDate, EVENT_PAGE_LINE_RE, ASSUMED_DURATION_MS } from "./calendar-sync.mjs";

const CALENDAR_ID = "c_869ed25e6012728063fdfceaca41691722afc92fa977221ef092fe1b38b744f8@group.calendar.google.com";
const API = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(CALENDAR_ID)}/events`;
const SITE = "https://www.wondercabinet.space";
const DAY_MS = 86400000;
const WINDOW_FUTURE_DAYS = 180;
// A run normally changes a handful of entries. More than this means something
// is wrong, so nothing is written.
const MAX_CHANGES = 25;

const EVENTS_QUERY = `*[_type=="event" && !(_id in path("drafts.**")) && defined(startDateTime)]{
  _id,title,"slug":slug.current,startDateTime,endDateTime,eventType,recurring,timezone,
  googleCalendarEventId,calendarSyncTitleEn,calendarEndAssumed,"location":location->name}`;

const hebronIso = (iso) => utcToHebronIso(new Date(iso));
const dateOf = (iso) => calendarDate(hebronIso(iso));
const nextDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

// Same rule as the site: midnight means "no time given".
function hasHour(iso) {
  return !!iso && iso.slice(11, 16) !== "00:00" && hebronIso(iso).slice(11, 16) !== "00:00";
}

const calStartDate = (ev) => ev.start.date || dateOf(ev.start.dateTime);
const pageUrl = (doc) => `${SITE}/events/${doc.slug || doc._id}`;

function withPageLink(description, url) {
  const rest = (description || "").replace(EVENT_PAGE_LINE_RE, "").trimEnd();
  return `${rest ? `${rest}<br><br>` : ""}Event page: <a href="${url}">${url}</a>`;
}

function timedRange(doc) {
  const start = new Date(doc.startDateTime);
  const given = doc.endDateTime && new Date(doc.endDateTime) > start ? new Date(doc.endDateTime) : null;
  const end = given || new Date(start.getTime() + ASSUMED_DURATION_MS);
  const timeZone = doc.timezone?.trim() || "Asia/Hebron";
  return {
    assumed: !given,
    start: { dateTime: start.toISOString(), timeZone },
    end: { dateTime: end.toISOString(), timeZone },
  };
}

// Pure: what would change, given both sides. Each item:
// { kind, docId, title, date, notes, sanitySet?, insert?, patch?: {eventId, body} }
export function planPush(docs, calEvents, now) {
  const plan = [];
  const byId = new Map(calEvents.map((e) => [e.id, e]));
  const linkedIds = new Set(docs.map((d) => d.googleCalendarEventId).filter(Boolean));
  const horizon = new Date(now.getTime() + WINDOW_FUTURE_DAYS * DAY_MS);

  for (const doc of docs) {
    const title = (doc.title?.en || "").trim();
    const start = new Date(doc.startDateTime);
    if (!title || doc.recurring || !(start > now) || start > horizon) continue;
    const date = dateOf(doc.startDateTime);
    const item = { docId: doc._id, title, date };

    // A dated episode of a recurring show: "<series id>_<YYYYMMDD>".
    const episode = doc.googleCalendarEventId?.match(/^(.+)_(\d{8})$/);
    if (episode) {
      const inst = calEvents.find((e) => e.recurringEventId === episode[1] && calStartDate(e).replace(/-/g, "") === episode[2]);
      if (inst && (inst.summary || "").trim() !== title) {
        plan.push({ ...item, kind: "update", notes: `title "${(inst.summary || "").trim()}" -> "${title}"`, patch: { eventId: inst.id, body: { summary: title } } });
      }
      continue;
    }

    let ev = doc.googleCalendarEventId ? byId.get(doc.googleCalendarEventId) : null;
    const sanitySet = {};
    let baseline = doc.calendarSyncTitleEn;

    if (!doc.googleCalendarEventId) {
      ev = calEvents.find((e) => !e.recurringEventId && !linkedIds.has(e.id) && calStartDate(e) === date && sameEventTitle(parseCalendarTitle(e.summary, e.description), title));
      if (!ev) {
        const id = `site${createHash("sha1").update(doc._id).digest("hex")}`;
        const body = { id, summary: title, description: withPageLink("", pageUrl(doc)) };
        if (doc.location) body.location = doc.location;
        const set = { googleCalendarEventId: id, calendarSyncTitleEn: title };
        if (doc.eventType === "Exhibition" || !hasHour(doc.startDateTime)) {
          const last = doc.endDateTime && dateOf(doc.endDateTime) > date ? dateOf(doc.endDateTime) : date;
          body.start = { date };
          body.end = { date: nextDay(last) };
        } else {
          const r = timedRange(doc);
          body.start = r.start;
          body.end = r.end;
          if (r.assumed) set.calendarEndAssumed = true;
        }
        plan.push({ ...item, kind: "create", notes: body.start.date ? "new all-day entry" : `new entry at ${hebronIso(doc.startDateTime).slice(11, 16)}`, sanitySet: set, insert: body });
        continue;
      }
      linkedIds.add(ev.id);
      sanitySet.googleCalendarEventId = ev.id;
      baseline = parseCalendarTitle(ev.summary, ev.description);
      sanitySet.calendarSyncTitleEn = baseline;
    }
    if (!ev) continue; // removed from the calendar: the pull warns about it

    const body = {};
    const notes = [];
    const calTitle = parseCalendarTitle(ev.summary, ev.description);
    const editedOnSite = baseline != null && baseline !== title;
    const structured = /START PUBLIC INFO/i.test(ev.description || "");
    if (editedOnSite && calTitle !== title && !(structured && (ev.summary || "").trim() === title)) {
      body.summary = title;
      notes.push(`title "${calTitle}" -> "${title}"`);
    }
    if (!(ev.description || "").includes(pageUrl(doc))) {
      body.description = withPageLink(ev.description, pageUrl(doc));
      notes.push("link to the event page");
    }
    const singleAllDay = ev.start.date && ev.end?.date === nextDay(ev.start.date);
    if (singleAllDay && ev.start.date === date && hasHour(doc.startDateTime) && doc.eventType !== "Exhibition") {
      const r = timedRange(doc);
      body.start = { ...r.start, date: null };
      body.end = { ...r.end, date: null };
      if (r.assumed) sanitySet.calendarEndAssumed = true;
      notes.push(`all day -> ${hebronIso(doc.startDateTime).slice(11, 16)}`);
    }
    const changesCalendar = Object.keys(body).length > 0;
    if (!changesCalendar && !Object.keys(sanitySet).length) continue;
    plan.push({
      ...item,
      kind: changesCalendar ? "update" : "link",
      notes: notes.join("; ") || "linked to its calendar entry",
      ...(Object.keys(sanitySet).length ? { sanitySet } : {}),
      ...(changesCalendar ? { patch: { eventId: ev.id, body } } : {}),
    });
  }
  return plan;
}

async function google(token, method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.ok) return res.json();
  const err = new Error(`Google Calendar ${method} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  err.status = res.status;
  throw err;
}

async function listCalendar(token, now) {
  const events = [];
  let accessRole, pageToken;
  do {
    const q = new URLSearchParams({
      singleEvents: "true",
      maxResults: "2500",
      timeMin: new Date(now.getTime() - DAY_MS).toISOString(),
      timeMax: new Date(now.getTime() + (WINDOW_FUTURE_DAYS + 1) * DAY_MS).toISOString(),
    });
    if (pageToken) q.set("pageToken", pageToken);
    const page = await google(token, "GET", `${API}?${q}`);
    accessRole = page.accessRole;
    events.push(...(page.items || []).filter((e) => e.status !== "cancelled" && e.start));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return { events, accessRole };
}

async function applyItem(token, item) {
  const set = item.sanitySet;
  // Sanity first: Google announces the change at once, and the pull that
  // follows has to find the event already linked.
  if (set) await sanityMutate([{ patch: { id: item.docId, set } }]);
  try {
    if (item.insert) await google(token, "POST", `${API}?sendUpdates=none`, item.insert);
    if (item.patch) await google(token, "PATCH", `${API}/${encodeURIComponent(item.patch.eventId)}?sendUpdates=none`, item.patch.body);
  } catch (err) {
    if (item.insert && err.status === 409) return; // already there from an earlier run
    if (set) await sanityMutate([{ patch: { id: item.docId, unset: Object.keys(set) } }]);
    throw err;
  }
}

async function setProblem(problem, extra = {}) {
  await sanityMutate([
    { createIfNotExists: { _id: "calendarSyncState", _type: "calendarSyncState" } },
    { patch: { id: "calendarSyncState", ...(problem ? { set: { ...extra, pushProblem: problem } } : { set: extra, unset: ["pushProblem"] }) } },
  ]);
}

// True when an event was published or changed since the last successful push.
export async function pushIsDue() {
  const last = await sanityQuery('*[_id=="calendarSyncState"][0].lastPushAt');
  if (!last) return true;
  return (await sanityQuery(`count(*[_type=="event" && _updatedAt > ${JSON.stringify(last)}])`)) > 0;
}

export async function runPush({ dryRun = false } = {}) {
  const now = new Date();
  try {
    const token = await getGoogleAccessToken("https://www.googleapis.com/auth/calendar.events");
    const [docs, cal] = await Promise.all([sanityQuery(EVENTS_QUERY), listCalendar(token, now)]);
    const plan = planPush(docs, cal.events, now);
    const summary = plan.map((p) => ({ kind: p.kind, title: p.title, date: p.date, notes: p.notes }));
    console.log(`calendar-push: ${dryRun ? "dry run, " : ""}access=${cal.accessRole}, ${plan.length} change(s) ${JSON.stringify(summary)}`);
    if (dryRun) return { accessRole: cal.accessRole, plan: summary };

    if (!["writer", "owner"].includes(cal.accessRole)) {
      throw new Error('The sync account can only read the calendar. Give it "Make changes to events" in the calendar\'s sharing settings.');
    }
    if (plan.length > MAX_CHANGES) throw new Error(`${plan.length} calendar changes at once is more than expected (${MAX_CHANGES}), so none were made.`);
    const failed = [];
    for (const item of plan) {
      try {
        await applyItem(token, item);
      } catch (err) {
        console.error(`calendar-push: "${item.title}" failed`, err);
        failed.push(item.title);
      }
    }
    if (failed.length) throw new Error(`Could not update the calendar for: ${failed.join(", ")}.`);
    await setProblem(null, { lastPushAt: now.toISOString() });
    return { applied: summary };
  } catch (err) {
    if (!dryRun) await setProblem(String(err.message || err)).catch(() => {});
    throw err;
  }
}
