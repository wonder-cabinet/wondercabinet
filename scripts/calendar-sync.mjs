// Wonder Cabinet — Google Calendar → Sanity event sync
//
// Reads the public "WONDER CABINET PUBLIC" Google Calendar (ICS feed) and
// upserts `event` documents into Sanity (project xdtj605l / dataset production)
// so calendar additions show up on the site automatically.
//
// Runs hourly via .github/workflows/calendar-sync.yml (+ manual dispatch).
//
// Rules (see PLAN / task spec for full detail):
//  - Window: events starting from 7 days ago to +180 days are considered for
//    one-off create/patch. Recurring masters always get their *next* upcoming
//    occurrence recomputed, regardless of window.
//  - All-day / date-only entries are never published by the sync, because the
//    calendar also holds internal ones ("WC off", a photoshoot). A new
//    upcoming one becomes a DRAFT in Sanity, once, for an editor to finish
//    and publish or discard. Once linked, its date follows the calendar.
//  - STATUS:CANCELLED events are skipped.
//  - Recurring (RRULE) events collapse to a single Sanity doc keyed by the
//    *master* UID — unless that doc has "Each occurrence is its own episode"
//    ticked (separateEpisodes), in which case see planEpisodeSeries() below:
//    one doc per occurrence, never reset by the sync.
//  - Matching order: (1) googleCalendarEventId === ICS UID (master UID for
//    recurring), stripped of any "@google.com" suffix. (2) Adoption pass —
//    for existing docs that lack googleCalendarEventId, match by same
//    Asia/Hebron calendar date + normalized title similarity, then patch
//    googleCalendarEventId onto that doc instead of creating a duplicate.
//  - New events: createIfNotExists with all parsed fields (published, no
//    draft) + googleCalendarEventId.
//  - Existing (matched via googleCalendarEventId — not a fresh adoption this
//    run): patch startDateTime / endDateTime / title.en / title.ar / body.en /
//    body.ar if they differ from the calendar. Never touch subtitle/images/
//    relatedArtists ordering/etc — those may be hand-polished in the Studio.
//  - Artist detection: inside the DESCRIPTION block, an <u>underlined name</u>
//    is treated as "this event's artist" — text before it is the event's own
//    description, text after it is that artist's bio. The name is fuzzy-
//    matched (same normalization as title adoption) against existing `artist`
//    docs; a match gets linked (relatedArtists, append-only — never removes
//    an existing link), no match creates a new artist doc (name + bio) and
//    links that instead. Only ever adds artists, never edits an existing
//    artist's bio once created (that's the Studio's job from then on).
//  - Docs that have a googleCalendarEventId, a future startDateTime, and
//    whose UID no longer appears *anywhere* in the raw feed (even in a
//    skipped/all-day/cancelled event) get a warning. Never deleted.
//  - An event deleted (or unpublished) in Sanity is not recreated while its
//    calendar entry still exists; that gets a warning too.
//  - Warnings and waiting drafts are listed in the `calendarSyncState` doc
//    ("Calendar sync" in Studio).
//  - The other direction (website -> calendar) is scripts/calendar-push.mjs.
//
// Usage:
//   node scripts/calendar-sync.mjs                 # live run, needs SANITY_TOKEN
//   node scripts/calendar-sync.mjs --dry-run        # read-only, prints a table
//
// Test-only overrides (never used in the GitHub Action):
//   --ics-file <path>          read ICS text from a local file instead of the network
//   --sanity-snapshot <path>   read existing-events JSON from a local file instead of querying Sanity
//
// Zero dependencies. Node 20+.

const PROJECT_ID = "xdtj605l";
const DATASET = "production";
const API_VERSION = "v2024-01-01";
const ICS_URL =
  "https://calendar.google.com/calendar/ical/c_869ed25e6012728063fdfceaca41691722afc92fa977221ef092fe1b38b744f8%40group.calendar.google.com/public/basic.ics";

const WINDOW_PAST_DAYS = 7;
const WINDOW_FUTURE_DAYS = 180;
// Note: the calendar only ever uses the Asia/Hebron timezone (see VTIMEZONE
// handling below), so we don't need to track TZID per-property.

const TOKEN = process.env.SANITY_TOKEN;

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const icsFileIdx = args.indexOf("--ics-file");
const ICS_FILE = icsFileIdx !== -1 ? args[icsFileIdx + 1] : null;
const snapshotIdx = args.indexOf("--sanity-snapshot");
const SANITY_SNAPSHOT = snapshotIdx !== -1 ? args[snapshotIdx + 1] : null;

const MONTH_ABBR = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];

// ---------------------------------------------------------------------------
// Asia/Hebron UTC offset
//
// The calendar's VTIMEZONE block defines the rule Google itself uses:
//   DAYLIGHT (+03:00) from the last Saturday of March, 02:00
//   STANDARD (+02:00) from the last Saturday of October, 02:00
// This mirrors Palestine's DST rule. We replicate it directly instead of
// depending on the host machine's tz database (so GitHub Actions' UTC
// runners produce identical results to any dev machine).
// ---------------------------------------------------------------------------
function lastSaturdayOfMonth(year, monthIndex0) {
  // monthIndex0: 2 = March, 9 = October
  const d = new Date(Date.UTC(year, monthIndex0 + 1, 0)); // last day of month
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = (dow - 6 + 7) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  return d; // UTC midnight of the last Saturday
}

const _hebronFmt = (() => {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Hebron", timeZoneName: "longOffset" });
  } catch { return null; }
})();

function hebronOffsetMinutes(utcDate) {
  // Prefer the real tz database: Palestine's change dates are set yearly
  // (2026: 24 Oct, not the last Saturday), so the fixed rule below drifts.
  if (_hebronFmt) {
    try {
      const part = _hebronFmt.formatToParts(utcDate).find((x) => x.type === "timeZoneName")?.value || "";
      const m = part.match(/GMT([+-])(\d{2}):(\d{2})/);
      if (m) return (m[1] === "-" ? -1 : 1) * (+m[2] * 60 + +m[3]);
    } catch { /* fall through */ }
  }
  const year = utcDate.getUTCFullYear();
  const dstStart = lastSaturdayOfMonth(year, 2); // March
  dstStart.setUTCHours(0, 0, 0, 0); // rule fires at 02:00 local +02:00 = 00:00 UTC
  const dstEnd = lastSaturdayOfMonth(year, 9); // October
  dstEnd.setUTCHours(0, 0, 0, 0); // 02:00 local +03:00 = 23:00 UTC previous day, close enough at day granularity
  if (utcDate >= dstStart && utcDate < dstEnd) return 180; // +03:00
  return 120; // +02:00
}

function offsetString(minutes) {
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

// Build an Asia/Hebron ISO string ("YYYY-MM-DDTHH:mm:ss+03:00") from a UTC Date.
function utcToHebronIso(utcDate) {
  const offMin = hebronOffsetMinutes(utcDate);
  const local = new Date(utcDate.getTime() + offMin * 60000);
  const y = local.getUTCFullYear();
  const mo = String(local.getUTCMonth() + 1).padStart(2, "0");
  const da = String(local.getUTCDate()).padStart(2, "0");
  const h = String(local.getUTCHours()).padStart(2, "0");
  const mi = String(local.getUTCMinutes()).padStart(2, "0");
  const s = String(local.getUTCSeconds()).padStart(2, "0");
  return `${y}-${mo}-${da}T${h}:${mi}:${s}${offsetString(offMin)}`;
}

// Build an Asia/Hebron ISO string directly from wall-clock fields (already
// local to Asia/Hebron, e.g. from a DTSTART;TZID=Asia/Hebron value).
function wallClockToHebronIso(y, mo, da, h, mi, s) {
  // Determine offset using a UTC instant close to this wall-clock moment.
  // We don't know the exact UTC instant yet, but the DST rule is date-based
  // (not time-of-day-sensitive at this granularity), so probing with the
  // wall-clock date at midday UTC is safe.
  const probe = new Date(Date.UTC(y, mo - 1, da, 12, 0, 0));
  const offMin = hebronOffsetMinutes(probe);
  return `${y}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}:${String(s).padStart(2, "0")}${offsetString(offMin)}`;
}

function isoToUtcDate(iso) {
  // iso already carries its own offset (e.g. +03:00) — plain `new Date()` parses that correctly.
  return new Date(iso);
}

// Monday–Sunday bounds (as plain YYYY-MM-DD calendar-date strings, Asia/Hebron
// wall-clock) of the week containing `now`. Used to auto-create this week's
// (and next week's) `weeklyIssue` doc — see main()'s weekly-issue pass below.
// Deliberately mirrors the "local calendar date, not UTC" reasoning used
// throughout this file (utcToHebronIso, calendarDate) and on the site itself
// (index.html's getMonday): computing the week boundary from a UTC instant
// directly would risk rolling the date back/forward a day around midnight.
function getHebronWeekBounds(now) {
  const hebronIso = utcToHebronIso(now);
  const [y, mo, da] = hebronIso.slice(0, 10).split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1, da)); // midnight UTC standing in for that Hebron calendar date
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = dow === 0 ? 6 : dow - 1;
  const monday = new Date(d.getTime() - diffToMonday * 86400000);
  const fmt = (x) => `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, "0")}-${String(x.getUTCDate()).padStart(2, "0")}`;
  const sunday = new Date(monday.getTime() + 6 * 86400000);
  return { weekStart: fmt(monday), weekEnd: fmt(sunday), mondayDate: monday };
}

// ---------------------------------------------------------------------------
// ICS parsing
// ---------------------------------------------------------------------------

function unfoldIcs(raw) {
  // RFC5545: continuation lines start with a single space or tab; the
  // fold (CRLF + that whitespace) must be removed with NO character
  // inserted in its place.
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const out = [];
  for (const line of lines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && out.length > 0) {
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

function parsePropertyLine(line) {
  const colonIdx = line.indexOf(":");
  if (colonIdx === -1) return null;
  const head = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const parts = head.split(";");
  const name = parts[0].toUpperCase();
  const params = {};
  for (let i = 1; i < parts.length; i++) {
    const eq = parts[i].indexOf("=");
    if (eq === -1) continue;
    params[parts[i].slice(0, eq).toUpperCase()] = parts[i].slice(eq + 1);
  }
  return { name, params, value };
}

function unescapeIcsText(value) {
  if (!value) return "";
  return value
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function parseDtProperty(prop) {
  // Returns { isDateOnly, iso } where iso is an Asia/Hebron-offset ISO string
  // (for timed values) or a plain YYYY-MM-DD (for all-day values).
  const v = prop.value.trim();
  if (prop.params.VALUE === "DATE" || /^\d{8}$/.test(v)) {
    const y = +v.slice(0, 4), mo = +v.slice(4, 6), da = +v.slice(6, 8);
    return { isDateOnly: true, dateOnly: `${v.slice(0,4)}-${v.slice(4,6)}-${v.slice(6,8)}`, y, mo, da };
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!m) return null;
  const [, y, mo, da, h, mi, s, z] = m;
  if (z === "Z") {
    const utc = new Date(Date.UTC(+y, +mo - 1, +da, +h, +mi, +s));
    return { isDateOnly: false, iso: utcToHebronIso(utc), utc };
  }
  // Local wall-clock value, either bare (floating) or with a TZID param.
  // We treat any TZID as Asia/Hebron (the only zone this calendar uses).
  const iso = wallClockToHebronIso(+y, +mo, +da, +h, +mi, +s);
  return { isDateOnly: false, iso, utc: isoToUtcDate(iso) };
}

function parseVEvents(icsText) {
  const lines = unfoldIcs(icsText);
  const events = [];
  let current = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      current = [];
      continue;
    }
    if (line === "END:VEVENT") {
      if (current) events.push(parseOneVEvent(current));
      current = null;
      continue;
    }
    if (current) current.push(line);
  }
  return events;
}

function parseOneVEvent(propLines) {
  const props = {};
  for (const line of propLines) {
    const p = parsePropertyLine(line);
    if (!p) continue;
    // DESCRIPTION/SUMMARY can only appear once; last one wins if duplicated.
    props[p.name] = p;
  }
  const uid = props.UID ? props.UID.value.trim() : null;
  const dtstart = props.DTSTART ? parseDtProperty(props.DTSTART) : null;
  const dtend = props.DTEND ? parseDtProperty(props.DTEND) : null;
  const status = props.STATUS ? props.STATUS.value.trim().toUpperCase() : "CONFIRMED";
  const summary = props.SUMMARY ? unescapeIcsText(props.SUMMARY.value.trim()) : "";
  const description = props.DESCRIPTION ? unescapeIcsText(props.DESCRIPTION.value).replace(EVENT_PAGE_LINE_RE, "") : "";
  const rrule = props.RRULE ? props.RRULE.value.trim() : null;
  const isOverrideInstance = !!props["RECURRENCE-ID"];
  return { uid, dtstart, dtend, status, summary, description, rrule, isOverrideInstance };
}

// ---------------------------------------------------------------------------
// RRULE — next-occurrence calculator
//
// Supports the common Google Calendar shapes: FREQ=DAILY/WEEKLY/MONTHLY/YEARLY
// with INTERVAL, BYDAY, COUNT, UNTIL. This is intentionally not a full
// RFC5545 implementation — it only needs to find the single next occurrence
// on/after "now", which covers weekly classes, monthly meetups, etc.
// ---------------------------------------------------------------------------

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function parseRrule(rrule) {
  const parts = {};
  for (const kv of rrule.split(";")) {
    const [k, v] = kv.split("=");
    if (k) parts[k.toUpperCase()] = v;
  }
  return {
    freq: parts.FREQ || "WEEKLY",
    interval: parts.INTERVAL ? parseInt(parts.INTERVAL, 10) : 1,
    byday: parts.BYDAY ? parts.BYDAY.split(",") : null,
    count: parts.COUNT ? parseInt(parts.COUNT, 10) : null,
    until: parts.UNTIL ? parseUntil(parts.UNTIL) : null,
  };
}

// ---------------------------------------------------------------------------
// Recurrence label — derived from the RRULE so a recurring event never falls
// back to the site's generic "Every <weekday of the next date>" (which turned
// "NTS x Wonder Cabinet", a 4-weekly Monday event, into "Every Monday";
// reported 2026-10-19). Only ever used to FILL an empty label — an editor's
// own label in Studio is never overwritten. Returns null for shapes it
// doesn't understand, which keeps the old fallback.
// ---------------------------------------------------------------------------
const DAY_EN = { SU: "Sunday", MO: "Monday", TU: "Tuesday", WE: "Wednesday", TH: "Thursday", FR: "Friday", SA: "Saturday" };
const DAY_AR = { SU: "الأحد", MO: "الاثنين", TU: "الثلاثاء", WE: "الأربعاء", TH: "الخميس", FR: "الجمعة", SA: "السبت" };
const NTH_EN = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th", "-1": "last" };
const NTH_AR = { 1: "أول", 2: "ثاني", 3: "ثالث", 4: "رابع", 5: "خامس", "-1": "آخر" };

export function recurrenceLabel(rrule) {
  if (!rrule) return null;
  const r = parseRrule(rrule);
  const n = r.interval || 1;
  const days = r.byday || [];
  const single = days.length === 1 ? days[0] : null;

  if (r.freq === "WEEKLY") {
    if (n === 1) {
      if (single && /^[A-Z]{2}$/.test(single)) {
        return { en: `Every ${DAY_EN[single]}`, ar: `كل يوم ${DAY_AR[single].replace(/^ال/, "")}` };
      }
      return null;
    }
    return { en: `Every ${n} weeks`, ar: `كل ${n} أسابيع` };
  }
  if (r.freq === "MONTHLY" && n === 1 && single) {
    const m = single.match(/^(-?\d)([A-Z]{2})$/);
    if (m && NTH_EN[m[1]] && DAY_EN[m[2]]) {
      return {
        en: `Every ${NTH_EN[m[1]]} ${DAY_EN[m[2]]} of the month`,
        ar: `كل ${NTH_AR[m[1]]} يوم ${DAY_AR[m[2]].replace(/^ال/, "")} من الشهر`,
      };
    }
    return null;
  }
  if (r.freq === "DAILY") {
    return n === 1 ? { en: "Every day", ar: "كل يوم" } : { en: `Every ${n} days`, ar: `كل ${n} أيام` };
  }
  return null;
}

function parseUntil(v) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(T(\d{2})(\d{2})(\d{2})Z?)?$/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[5] || 0), +(m[6] || 0), +(m[7] || 0)));
}

function addUtcDays(date, n) {
  return new Date(date.getTime() + n * 86400000);
}

// Midnight (00:00) Asia/Hebron on the MONDAY of the week containing `now`,
// expressed as a UTC Date. Used so a recurring master doesn't get advanced
// away from an occurrence that already happened earlier THIS week just
// because a sync run executes later in the same week — it should stay
// pointed at that occurrence (which the site shows narrowed/dimmed via
// _gsHasElapsed once its own time passes) all the way through Sunday night,
// and only roll to the next occurrence once the week is actually over. This
// matters because the homepage's "This Week" block is itself Monday–Sunday
// (see getHebronWeekBounds / weeklyIssue), so the master's stored date needs
// to stay inside that same window for as long as the block does, or the
// event vanishes from its own week partway through — confirmed: NTS x
// Wonder Cabinet aired Mon 3 Aug, then disappeared from the This Week rail
// as soon as Tue 4 Aug's sync run advanced the master to its next (4-week-
// later) occurrence. An earlier day-only floor fixed the same-day case but
// not this. Without either, a same-day/same-week occurrence whose time has
// elapsed is silently skipped with no trace left anywhere (unlike one-off
// events, a recurring master is its own only record).
function hebronWeekFloorUtc(now) {
  const { mondayDate } = getHebronWeekBounds(now);
  const y = mondayDate.getUTCFullYear(), mo = mondayDate.getUTCMonth() + 1, da = mondayDate.getUTCDate();
  const offMin = hebronOffsetMinutes(now);
  return new Date(Date.UTC(y, mo - 1, da, 0, 0, 0) - offMin * 60000);
}

// Asia/Hebron wall-clock fields (y, mo, da, h, mi, s) of a UTC instant.
function hebronLocalParts(utcDate) {
  const m = utcToHebronIso(utcDate).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);
  return { y: +m[1], mo: +m[2], da: +m[3], h: +m[4], mi: +m[5], s: +m[6] };
}

// Compute the next occurrence (as a UTC Date) at or after `now`, given the
// master's first occurrence `dtstartUtc`.
//
// Occurrences are stepped on the Asia/Hebron WALL CLOCK, the way Google
// Calendar does it: a 13:00 event stays 13:00 local all year, so its UTC
// instant moves an hour when Palestine changes its clocks (last Saturday of
// March / October). This used to step in UTC, which made every recurring
// event land an hour early (12:00 instead of 13:00) once its next occurrence
// fell after the October clock change.
function nextRecurrenceOccurrence(dtstartUtc, rrule, now) {
  const rule = parseRrule(rrule);
  const maxIterations = 5000;
  const DAY_MS = 86400000;
  const p = hebronLocalParts(dtstartUtc);
  // dtstart's local calendar date; a UTC-midnight Date stands in for it so
  // day arithmetic is plain +N*DAY_MS with no DST involved.
  const baseDay = Date.UTC(p.y, p.mo - 1, p.da);
  // Local calendar day (UTC-midnight stand-in) + dtstart's wall-clock time → real instant.
  const at = (dayMs) => {
    const d = new Date(dayMs);
    return new Date(wallClockToHebronIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), p.h, p.mi, p.s));
  };

  if (rule.freq === "WEEKLY") {
    const days = (rule.byday && rule.byday.length ? rule.byday : [DAY_CODES[new Date(baseDay).getUTCDay()]]);
    const dayNums = days.map((d) => DAY_CODES.indexOf(d)).filter((n) => n >= 0).sort((a, b) => a - b);
    // Walk week-by-week (respecting INTERVAL) from the week containing dtstart.
    const weekStart0 = baseDay - new Date(baseDay).getUTCDay() * DAY_MS; // Sunday of the start week
    for (let weekIndex = 0; weekIndex < maxIterations; weekIndex++) {
      const weekStart = weekStart0 + weekIndex * 7 * rule.interval * DAY_MS;
      for (const dn of dayNums) {
        const dayMs = weekStart + dn * DAY_MS;
        if (dayMs < baseDay) continue;
        const occ = at(dayMs);
        if (rule.until && occ > rule.until) return null;
        if (occ >= now) {
          if (rule.count) {
            const n = countWeeklyOccurrencesUpTo(baseDay, dayNums, rule.interval, dayMs);
            if (n > rule.count) return null;
          }
          return occ;
        }
      }
      if (rule.until && at(weekStart) > rule.until) return null;
    }
    return null;
  }

  if (rule.freq === "DAILY") {
    for (let n = 0; n < maxIterations; n++) {
      const occ = at(baseDay + n * rule.interval * DAY_MS);
      if (rule.until && occ > rule.until) return null;
      if (rule.count && n >= rule.count) return null;
      if (occ >= now) return occ;
    }
    return null;
  }

  if (rule.freq === "MONTHLY" || rule.freq === "YEARLY") {
    const monthsStep = rule.freq === "MONTHLY" ? rule.interval : rule.interval * 12;
    for (let n = 0; n < maxIterations; n++) {
      const occ = at(Date.UTC(p.y, p.mo - 1 + n * monthsStep, p.da));
      if (rule.until && occ > rule.until) return null;
      if (rule.count && n >= rule.count) return null;
      if (occ >= now) return occ;
    }
    return null;
  }

  return null;
}

// Count weekly occurrences from dtstart's local day up to and including occDay.
function countWeeklyOccurrencesUpTo(baseDay, dayNums, interval, occDay) {
  const DAY_MS = 86400000;
  const weekStart0 = baseDay - new Date(baseDay).getUTCDay() * DAY_MS;
  let count = 0;
  for (let weekIndex = 0; ; weekIndex++) {
    const weekStart = weekStart0 + weekIndex * 7 * interval * DAY_MS;
    if (weekStart > occDay) break;
    for (const dn of dayNums) {
      const d = weekStart + dn * DAY_MS;
      if (d < baseDay) continue;
      if (d > occDay) break;
      count++;
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// HTML / text helpers
// ---------------------------------------------------------------------------

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " ",
};

function decodeEntities(text) {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (m, code) => {
    if (code[0] === "#") {
      const num = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(num) ? String.fromCodePoint(num) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

function stripHtmlToText(html) {
  if (!html) return "";
  let t = html;
  // Paragraph / line breaks become blank-line separators before tags are dropped.
  t = t.replace(/<br\s*\/?>/gi, "\n");
  t = t.replace(/<\/(p|div|li)>/gi, "\n\n");
  t = t.replace(/<[^>]+>/g, "");
  t = decodeEntities(t);
  // Collapse the leftover markdown-ish emphasis markers used in the
  // structured template ("**bold**", "_italic_") once blocks are extracted.
  t = t.replace(/\*\*/g, "").replace(/(^|\s)_+|_+(\s|$)/g, "$1$2");
  // Normalize whitespace: collapse 3+ blank lines to 2, trim trailing spaces per line.
  t = t
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/g, "").trim())
    .join("\n");
  t = t.replace(/\n{3,}/g, "\n\n").trim();
  return t;
}

function splitParagraphs(text) {
  return text
    .split(/\n\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Registration URL extraction — must run on the raw (HTML-ish, ICS-unescaped)
// description text, before tags are stripped, so we still have hrefs.
// ---------------------------------------------------------------------------

function extractRegisterUrl(rawDescription) {
  if (!rawDescription) return null;
  const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = anchorRe.exec(rawDescription))) {
    const href = m[1];
    const text = stripHtmlToText(m[2]);
    if (/regist|سجّل|سجل/i.test(text)) return href;
  }
  const bareUrlRe = /https?:\/\/(?:events\.teams\.microsoft\.com|forms\.gle)[^\s")<\]]*/i;
  const bare = rawDescription.match(bareUrlRe);
  if (bare) return bare[0];
  return null;
}

// ---------------------------------------------------------------------------
// Structured-template description parser
//
//   *_# START PUBLIC INFO #_* ... *_# TYPE #_* ... *_# IMAGE URL #_* ...
//   *_# TITLE #_* ... *_# SUBTITLE #_* ... *_# DESCRIPTION #_* ...
//   *_# ARABIC #_* (then TITLE/SUBTITLE/DESCRIPTION again, in Arabic) ...
//   *_# END PUBLIC INFO #_*
//
// Markers are matched loosely (asterisk/underscore emphasis wrapping is
// inconsistent in the wild), keyed on the plain marker word(s) inside "#...#".
// ---------------------------------------------------------------------------

const MARKER_RE = /\*?_?#\s*\**([A-Z][A-Z \t]*?)\**\s*#\_?\*?/g;

function findMarkers(text) {
  const found = [];
  let m;
  MARKER_RE.lastIndex = 0;
  while ((m = MARKER_RE.exec(text))) {
    found.push({ name: m[1].trim().replace(/\s+/g, " "), index: m.index, end: MARKER_RE.lastIndex });
  }
  return found;
}

// Raw (HTML-still-intact) slice between two markers — needed for the artist
// extraction below, which has to see the literal <u> tag before it's stripped.
function sliceBetweenRaw(text, markers, fromName, toNames) {
  const fromIdx = markers.findIndex((mk) => mk.name === fromName);
  if (fromIdx === -1) return "";
  const from = markers[fromIdx];
  let to = null;
  for (let i = fromIdx + 1; i < markers.length; i++) {
    if (toNames.includes(markers[i].name)) {
      to = markers[i];
      break;
    }
  }
  return to ? text.slice(from.end, to.index) : text.slice(from.end);
}

function sliceBetween(text, markers, fromName, toNames) {
  return stripHtmlToText(sliceBetweenRaw(text, markers, fromName, toNames));
}

// ---------------------------------------------------------------------------
// Artist extraction — the artist's name is written as underlined text
// (<u>Name</u>) inside the DESCRIPTION block, with their bio as the text
// immediately following it. Everything before the underlined name is the
// event's own description; everything after it is the artist's bio.
// If no underlined text is found, the whole block is just the description
// and no artist is detected (existing behavior, unchanged).
// ---------------------------------------------------------------------------
function extractArtistFromBlock(rawBlockHtml) {
  const m = rawBlockHtml.match(/<u>([\s\S]*?)<\/u>/i);
  if (!m) return { body: stripHtmlToText(rawBlockHtml), artistName: "", artistBio: "" };
  const before = rawBlockHtml.slice(0, m.index);
  const after = rawBlockHtml.slice(m.index + m[0].length);
  return {
    body: stripHtmlToText(before),
    artistName: stripHtmlToText(m[1]),
    artistBio: stripHtmlToText(after),
  };
}

function parseStructuredDescription(rawDescription) {
  const hasStart = /START PUBLIC INFO/i.test(rawDescription);
  if (!hasStart) return null;

  const markers = findMarkers(rawDescription);
  const names = markers.map((m) => m.name);
  if (!names.some((n) => /^START PUBLIC INFO$/i.test(n))) return null;

  const enTitle = sliceBetween(rawDescription, markers, "TITLE", ["SUBTITLE", "DESCRIPTION", "ARABIC"]);
  const enSubtitle = sliceBetween(rawDescription, markers, "SUBTITLE", ["DESCRIPTION", "ARABIC"]);
  const enDescRaw = sliceBetweenRaw(rawDescription, markers, "DESCRIPTION", ["ARABIC"]);
  const enArtist = extractArtistFromBlock(enDescRaw);

  // Arabic section: everything after the ARABIC marker gets its own
  // TITLE/SUBTITLE/DESCRIPTION triplet (second occurrence of each name).
  const arabicIdx = markers.findIndex((mk) => /^ARABIC$/i.test(mk.name));
  let arTitle = "", arSubtitle = "";
  let arArtist = { body: "", artistName: "", artistBio: "" };
  if (arabicIdx !== -1) {
    const afterArabic = markers.slice(arabicIdx + 1);
    const arMarkersRebased = afterArabic; // indices are still absolute into rawDescription
    arTitle = sliceBetween(rawDescription, [markers[arabicIdx], ...arMarkersRebased], "TITLE", ["SUBTITLE", "DESCRIPTION", "END PUBLIC INFO"]);
    arSubtitle = sliceBetween(rawDescription, [markers[arabicIdx], ...arMarkersRebased], "SUBTITLE", ["DESCRIPTION", "END PUBLIC INFO"]);
    const arDescRaw = sliceBetweenRaw(rawDescription, [markers[arabicIdx], ...arMarkersRebased], "DESCRIPTION", ["END PUBLIC INFO"]);
    arArtist = extractArtistFromBlock(arDescRaw);
  }

  return {
    en: { title: enTitle, subtitle: enSubtitle, body: enArtist.body, artistName: enArtist.artistName, artistBio: enArtist.artistBio },
    ar: { title: arTitle, subtitle: arSubtitle, body: arArtist.body, artistName: arArtist.artistName, artistBio: arArtist.artistBio },
  };
}

// ---------------------------------------------------------------------------
// Free-form fallback parser (no structured markers): SUMMARY is the EN title;
// Arabic vs. English paragraphs are split by script majority.
// ---------------------------------------------------------------------------

function arabicRatio(str) {
  const letters = str.match(/[A-Za-z؀-ۿ]/g) || [];
  if (!letters.length) return 0;
  const arabic = str.match(/[؀-ۿ]/g) || [];
  return arabic.length / letters.length;
}

// SUMMARY on a free-form (non-structured-template) event is often typed as
// "English title  Arabic title" in one line, no separator — split it on the
// EN/AR script boundary instead of dumping the whole thing into title.en
// with title.ar left empty. Handles the common EN-then-AR order; falls back
// to AR-then-EN if the string starts with an Arabic character.
function splitTitleByScript(summary) {
  const s = (summary || "").trim();
  if (!s) return { en: "", ar: "" };
  const idx = s.search(/[؀-ۿ]/);
  if (idx === -1) return { en: s, ar: "" };
  if (idx === 0) {
    const latinIdx = s.search(/[A-Za-z]/);
    if (latinIdx > 0) return { en: s.slice(latinIdx).trim(), ar: s.slice(0, latinIdx).trim() };
    return { en: "", ar: s };
  }
  return { en: s.slice(0, idx).trim(), ar: s.slice(idx).trim() };
}

function parseFreeform(summary, rawDescription) {
  const plain = stripHtmlToText(rawDescription);
  const paragraphs = splitParagraphs(plain);
  const enParas = [];
  const arParas = [];
  for (const p of paragraphs) {
    if (arabicRatio(p) > 0.5) arParas.push(p);
    else enParas.push(p);
  }
  const titleSplit = splitTitleByScript(summary);
  // No underlined-name convention to look for outside the structured
  // template — artist detection only ever runs on structured descriptions.
  return {
    en: { title: titleSplit.en, subtitle: "", body: enParas.join("\n\n"), artistName: "", artistBio: "" },
    ar: { title: titleSplit.ar, subtitle: "", body: arParas.join("\n\n"), artistName: "", artistBio: "" },
  };
}

// ---------------------------------------------------------------------------
// eventType inference (keyword match on the EN title only)
// ---------------------------------------------------------------------------

function inferEventType(title) {
  const t = (title || "").toLowerCase();
  const rules = [
    { kw: ["film", "screening"], type: "Film" },
    { kw: ["yoga", "class"], type: "Class" },
    { kw: ["workshop", "tatreez"], type: "Workshop" },
    { kw: ["radio"], type: "Radio" },
    { kw: ["opening"], type: "Opening" },
    { kw: ["performance", "concert", "live"], type: "Performance" },
    { kw: ["reading"], type: "Reading" },
    { kw: ["dinner", "supper"], type: "Dinner" },
    { kw: ["bar"], type: "Bar" },
  ];
  for (const r of rules) {
    if (r.kw.some((k) => t.includes(k))) return r.type;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Slug / _id helpers
// ---------------------------------------------------------------------------

function slugify(title) {
  let s = (title || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // strip latin diacritics
    .replace(/[؀-ۿ]/g, "") // drop Arabic (title should be EN already)
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  if (s.length > 60) {
    // Truncate at a hyphen boundary so we don't cut a word in half.
    const cut = s.slice(0, 60);
    const lastHyphen = cut.lastIndexOf("-");
    s = lastHyphen > 20 ? cut.slice(0, lastHyphen) : cut;
  }
  return s.replace(/-+$/g, "");
}

function dateSuffix(iso) {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  return `${MONTH_ABBR[+m[2] - 1]}-${String(+m[3])}`;
}

function buildDocId(title, iso, { recurring }) {
  const base = slugify(title) || "event";
  if (recurring) return base; // stable id, no date suffix — see README note in this file's header
  return `${base}-${dateSuffix(iso)}`;
}

// ---------------------------------------------------------------------------
// Title normalization / similarity (for the adoption pass)
// ---------------------------------------------------------------------------

function normalizeTitle(title) {
  return (title || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleTokens(title) {
  return new Set(normalizeTitle(title).split(" ").filter(Boolean));
}

function titlesLikelyMatch(a, b) {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (!ta.size || !tb.size) return false;
  let intersection = 0;
  for (const tok of ta) if (tb.has(tok)) intersection++;
  const overlap = intersection / Math.min(ta.size, tb.size);
  return overlap > 0.6;
}

// titlesLikelyMatch, but words that many titles share don't count on their
// own: "Live Performance: A" and "Live Performance: B" on one date are two
// events. Used wherever a wrong match would link the wrong calendar entry.
const GENERIC_WORDS = new Set("a an and at by dj film in live concert event listening of on performance screening session set the to w wc with wonder cabinet workshop postponed".split(" "));
export function sameEventTitle(a, b) {
  if (!titlesLikelyMatch(a, b)) return false;
  const da = [...titleTokens(a)].filter((t) => !GENERIC_WORDS.has(t));
  const db = new Set([...titleTokens(b)].filter((t) => !GENERIC_WORDS.has(t)));
  if (!da.length || !db.size) return normalizeTitle(a) === normalizeTitle(b);
  return da.some((t) => db.has(t));
}

// The line calendar-push.mjs adds to a calendar entry's description. Removed
// before the description is parsed, so it never ends up in the event's text.
export const EVENT_PAGE_LINE_RE = /(?:\s|<br\s*\/?>)*Event page:\s*(?:<a\b[^>]*>[\s\S]*?<\/a>|https?:\/\/[^\s<]+)/gi;

// Length given to a calendar entry whose event has no end time on the website
// (Google needs one). `calendarEndAssumed` on the doc marks it, so the pull
// doesn't show that made-up end on the site.
export const ASSUMED_DURATION_MS = 60 * 60 * 1000;

export function parseCalendarTitle(summary, description) {
  const structured = parseStructuredDescription(description || "");
  const parsed = structured && structured.en.title ? structured : parseFreeform(summary, description || "");
  return (parsed.en.title || summary || "").trim();
}

function calendarDate(iso) {
  return iso.slice(0, 10); // YYYY-MM-DD — datetimes are stored in Hebron wall-clock already
}

// ---------------------------------------------------------------------------
// Sanity HTTP API
// ---------------------------------------------------------------------------

async function sanityQuery(query) {
  const url = `https://${PROJECT_ID}.api.sanity.io/${API_VERSION}/data/query/${DATASET}?query=${encodeURIComponent(query)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Sanity query failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  return json.result;
}

async function sanityMutate(mutations) {
  const url = `https://${PROJECT_ID}.api.sanity.io/${API_VERSION}/data/mutate/${DATASET}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ mutations }),
  });
  if (!res.ok) throw new Error(`Sanity mutate failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function fetchExistingEvents() {
  if (SANITY_SNAPSHOT) {
    const fs = await import("node:fs");
    return JSON.parse(fs.readFileSync(SANITY_SNAPSHOT, "utf8"));
  }
  return sanityQuery(
    '*[_type=="event"]{_id,title,slug,startDateTime,endDateTime,googleCalendarEventId,eventType,recurring,recurringLabel,recurringBaseTitle,separateEpisodes,episodeIdsCreated,location,admissionType,registerUrl,streamChannel,colorTheme,body,neverHighlighted,"relatedArtistRefs":relatedArtists[]._ref,calendarSyncTitleEn,calendarSyncTitleAr,calendarSyncBodyEn,calendarSyncBodyAr,calendarEndAssumed}'
  );
}

// Every artist doc's _id + English name, used to fuzzy-match a name parsed
// off the calendar against an existing artist before creating a new one.
async function fetchExistingArtists() {
  if (SANITY_SNAPSHOT) return []; // dry-run/local test path — no artist linking without live data
  const docs = await sanityQuery('*[_type=="artist"]{_id, "nameEn": name.en}');
  return (docs || []).map((d) => ({ _id: d._id, nameEn: d.nameEn || "" }));
}

// Bookkeeping between runs. allDayOffered: all-day calendar ids that already
// got a draft (so a discarded one stays gone). knownIds: calendar ids that
// have had a published doc (so a deleted event isn't recreated).
async function fetchSyncState() {
  if (SANITY_SNAPSHOT) return {};
  return (await sanityQuery('*[_id=="calendarSyncState"][0]{allDayOffered,knownIds,messages}')) || {};
}

// Titles of all-day drafts still waiting for an editor. Drafts are only
// visible with the token.
async function fetchWaitingDrafts(ids) {
  if (!TOKEN || !ids.length) return [];
  const q = encodeURIComponent('*[_type=="event" && _id in path("drafts.**") && googleCalendarEventId in $ids]{googleCalendarEventId,"t":title.en,startDateTime}');
  const url = `https://${PROJECT_ID}.api.sanity.io/${API_VERSION}/data/query/${DATASET}?query=${q}&%24ids=${encodeURIComponent(JSON.stringify(ids))}&perspective=raw`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!res.ok) throw new Error(`Sanity draft query failed: ${res.status}`);
  return (await res.json()).result || [];
}

function sameList(a, b) {
  return JSON.stringify(a || []) === JSON.stringify(b || []);
}

function randomKey() {
  return Math.random().toString(36).slice(2, 10);
}

// Resolve a parsed artist name to a Sanity reference — reusing an existing
// artist (fuzzy match, same normalization as event-title adoption) if one
// exists, otherwise queuing a createIfNotExists for a new artist doc with
// the bio text that followed their underlined name. `existingArtists` and
// `mutations` are mutated in place so the same artist mentioned in two
// events later in this same run is only ever created once.
function resolveArtistRef(nameEn, bioEn, nameAr, bioAr, existingArtists, mutations, actions) {
  if (!nameEn) return null;
  const match = existingArtists.find((a) => titlesLikelyMatch(a.nameEn, nameEn));
  if (match) return { id: match._id, created: false };

  const id = `artist-${slugify(nameEn) || "unnamed"}`;
  const doc = {
    _id: id,
    _type: "artist",
    name: { _type: "localeString", en: nameEn, ar: nameAr || undefined },
    slug: { _type: "slug", current: slugify(nameEn) || id },
    bio: bioEn || bioAr ? { _type: "localeText", en: bioEn || undefined, ar: bioAr || undefined } : undefined,
  };
  for (const k of Object.keys(doc)) if (doc[k] === undefined) delete doc[k];

  mutations.push({ createIfNotExists: doc });
  existingArtists.push({ _id: id, nameEn });
  actions.push({ action: "CREATE-ARTIST", id, title: nameEn, date: "-", notes: "auto-detected from underlined name in calendar description" });
  return { id, created: true };
}

async function fetchExistingIssues() {
  // eventsAutoAssigned (a hidden schema field, not the events array itself)
  // is the sentinel for "have we ever auto-filled this doc's events list."
  // Using a dedicated flag instead of "is events empty?" means an editor can
  // remove events down to zero on purpose without the next sync run
  // silently re-populating it — see main()'s weekly-issue pass.
  //
  // eventsEverAssigned tracks every event id auto-assign has EVER proposed
  // for that week (kept or since removed) — see main()'s weekly-issue pass
  // for how it's used to add newly-created events without re-adding ones an
  // editor deliberately removed.
  if (SANITY_SNAPSHOT) return new Map();
  const docs = await sanityQuery('*[_type=="weeklyIssue"]{_id, eventsAutoAssigned, eventsEverAssigned, "eventRefs": events[]._ref}');
  const byId = new Map();
  for (const d of docs || []) {
    byId.set(d._id, {
      autoAssigned: !!d.eventsAutoAssigned,
      everAssigned: Array.isArray(d.eventsEverAssigned) ? d.eventsEverAssigned : [],
      currentRefs: Array.isArray(d.eventRefs) ? d.eventRefs : [],
    });
  }
  return byId;
}

async function fetchIcsText() {
  if (ICS_FILE) {
    const fs = await import("node:fs");
    return fs.readFileSync(ICS_FILE, "utf8");
  }
  const res = await fetch(ICS_URL);
  if (!res.ok) throw new Error(`ICS fetch failed: ${res.status}`);
  return res.text();
}

// ---------------------------------------------------------------------------
// Episode series — a recurring calendar event whose Sanity doc has
// "Each occurrence is its own episode" ticked (field `separateEpisodes`).
//
// Instead of ONE doc that keeps rolling to the next date (and gets its
// title reset), every occurrence is its own `event` doc, so each episode has
// its own title / guest / image / text / artists that nothing ever resets.
//  - The existing doc becomes the episode for the date it currently holds
//    and stops moving (and is switched to recurring:false).
//  - The next EPISODES_AHEAD occurrences each get a doc, created once with
//    the series' default title + the calendar's description, id
//    "<slug>-<YYYY-MM-DD>", googleCalendarEventId "<calendar uid>_<YYYYMMDD>".
//  - After creation the sync never touches an episode again (title, time,
//    image, artists are all the editor's). A created episode that is later
//    deleted in Studio is NOT recreated (ids are remembered on the series doc
//    in `episodeIdsCreated`).
//  - Past episodes simply stay as ordinary past events (archive).
// ---------------------------------------------------------------------------
const EPISODES_AHEAD = 4;

function planEpisodeSeries({ ev, master, gcalId, enTitle, arTitle, enBody, arBody, now, existingDocs, byGcalId, matchedDocIds, mutations, actions }) {
  matchedDocIds.add(master._id);
  const masterDate = master.startDateTime ? calendarDate(master.startDateTime) : null;
  const baseEn = ((master.recurringBaseTitle && master.recurringBaseTitle.en) || enTitle || "").trim();
  // Arabic default title: the series' own default, else the calendar's, else the
  // series doc's current Arabic title — but only if its English title is still
  // the calendar's (i.e. not yet turned into one episode's special title).
  const masterTitleUntouched = !!master.title?.en && master.title.en === master.calendarSyncTitleEn;
  const baseAr = ((master.recurringBaseTitle && master.recurringBaseTitle.ar) || arTitle || (masterTitleUntouched ? master.title?.ar : "") || "").trim();
  const rememberedIds = new Set(master.episodeIdsCreated || []);
  const durationMs = ev.dtend ? ev.dtend.utc.getTime() - ev.dtstart.utc.getTime() : null;

  const newEpisodeIds = [];
  const creates = [];
  let from = hebronWeekFloorUtc(now);
  const horizon = addUtcDays(now, WINDOW_FUTURE_DAYS);
  let considered = 0;
  for (let guard = 0; guard < 50 && considered < EPISODES_AHEAD; guard++) {
    const occ = nextRecurrenceOccurrence(ev.dtstart.utc, ev.rrule, from);
    if (!occ || occ > horizon) break;
    from = new Date(occ.getTime() + 1000);
    const startIso = utcToHebronIso(occ);
    const endIso = durationMs != null ? utcToHebronIso(new Date(occ.getTime() + durationMs)) : null;
    const dateKey = calendarDate(startIso);
    if (dateKey === masterDate) continue; // the series doc itself is this episode
    considered++;

    const instanceId = `${gcalId}_${dateKey.replace(/-/g, "")}`;
    const existing = byGcalId.get(instanceId);
    if (existing) {
      matchedDocIds.add(existing._id);
      actions.push({ action: "OK", id: existing._id, title: existing.title?.en || baseEn, date: dateKey, notes: "episode exists (left as the editor has it)" });
      continue;
    }
    if (rememberedIds.has(instanceId)) {
      actions.push({ action: "OK", id: instanceId, title: baseEn, date: dateKey, notes: "episode was created before and removed in Studio — not recreating" });
      continue;
    }
    // A hand-made doc for this date with a matching title: adopt it rather than duplicate.
    const hand = existingDocs.find(
      (d) => d._id !== master._id && !d.googleCalendarEventId && d.startDateTime && calendarDate(d.startDateTime) === dateKey && titlesLikelyMatch(d.title?.en, baseEn)
    );
    if (hand) {
      matchedDocIds.add(hand._id);
      mutations.push({ patch: { id: hand._id, set: { googleCalendarEventId: instanceId } } });
      newEpisodeIds.push(instanceId);
      actions.push({ action: "ADOPT+PATCH", id: hand._id, title: hand.title?.en || baseEn, date: dateKey, notes: `existing hand-made doc adopted as this episode (googleCalendarEventId=${instanceId})` });
      continue;
    }

    const docId = `${slugify(baseEn) || "episode"}-${dateKey}`;
    const doc = {
      _id: docId,
      _type: "event",
      title: { _type: "localeString", en: baseEn, ar: baseAr || undefined },
      slug: { _type: "slug", current: docId },
      eventType: master.eventType || inferEventType(baseEn),
      startDateTime: startIso,
      endDateTime: endIso || undefined,
      recurring: false,
      googleCalendarEventId: instanceId,
      body: enBody || arBody ? { _type: "localeText", en: enBody || undefined, ar: arBody || undefined } : undefined,
      // Series-wide settings carried over; everything episode-specific
      // (subtitle, cover, artists, short description) starts empty.
      location: master.location || undefined,
      admissionType: master.admissionType || undefined,
      registerUrl: master.registerUrl || undefined,
      streamChannel: master.streamChannel || undefined,
      colorTheme: master.colorTheme || undefined,
    };
    for (const k of Object.keys(doc)) if (doc[k] === undefined) delete doc[k];
    creates.push(doc);
    newEpisodeIds.push(instanceId);
    actions.push({ action: "CREATE", id: docId, title: baseEn, date: dateKey, notes: `new episode of the series (${instanceId})` });
  }

  for (const doc of creates) mutations.push({ createIfNotExists: doc });

  // The series doc: stop being the "rolling" recurring doc, remember the ids we created.
  const masterPatch = { id: master._id };
  const set = {};
  if (master.recurring) set.recurring = false;
  if (Object.keys(set).length) masterPatch.set = set;
  if (newEpisodeIds.length) {
    masterPatch.setIfMissing = { episodeIdsCreated: [] };
    masterPatch.insert = { after: "episodeIdsCreated[-1]", items: newEpisodeIds };
  }
  if (masterPatch.set || masterPatch.insert) {
    mutations.push({ patch: masterPatch });
    actions.push({
      action: "PATCH",
      id: master._id,
      title: master.title?.en || baseEn,
      date: masterDate || "-",
      notes: `episode series: kept as the ${masterDate || "current"} episode${set.recurring === false ? ", recurring switched off" : ""}${newEpisodeIds.length ? `, +${newEpisodeIds.length} episode id(s) remembered` : ""}`,
    });
  } else {
    actions.push({ action: "OK", id: master._id, title: master.title?.en || baseEn, date: masterDate || "-", notes: "episode series: nothing to do" });
  }
}

// ---------------------------------------------------------------------------
// All-day entries — see the rules at the top of this file.
// ---------------------------------------------------------------------------
function hebronMidnight(dateOnly) {
  const [y, mo, da] = dateOnly.split("-").map(Number);
  return wallClockToHebronIso(y, mo, da, 0, 0, 0);
}

function dayBefore(dateOnly) {
  return new Date(Date.parse(`${dateOnly}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
}

function planAllDay({ ev, now, windowEnd, byGcalId, adoptionCandidates, allDayOffered, knownIds, matchedDocIds, mutations, actions }) {
  const gcalId = ev.uid.replace(/@google\.com$/i, "");
  const date = ev.dtstart.dateOnly;
  // Google's end date is exclusive; the site shows the last day itself.
  const lastDay = ev.dtend?.dateOnly ? dayBefore(ev.dtend.dateOnly) : date;
  const enTitle = parseCalendarTitle(ev.summary, ev.description);
  const add = (action, id, notes) => actions.push({ action, id, title: enTitle, date, notes });

  const linked = byGcalId.get(gcalId);
  if (linked) {
    matchedDocIds.add(linked._id);
    const oldDate = linked.startDateTime && calendarDate(utcToHebronIso(isoToUtcDate(linked.startDateTime)));
    if (!oldDate || oldDate === date || isoToUtcDate(linked.startDateTime) <= now) {
      add("OK", linked._id, "all-day entry, linked");
      return;
    }
    // The date moved on the calendar. Move the event, keeping the website's hours.
    const shift = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${oldDate}T00:00:00Z`);
    const move = (iso) => {
      const p = hebronLocalParts(isoToUtcDate(iso));
      const d = new Date(Date.UTC(p.y, p.mo - 1, p.da) + shift);
      return wallClockToHebronIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), p.h, p.mi, p.s);
    };
    const set = { startDateTime: move(linked.startDateTime) };
    if (linked.endDateTime) set.endDateTime = move(linked.endDateTime);
    mutations.push({ patch: { id: linked._id, set } });
    add("PATCH", linked._id, "all-day entry moved to another date");
    return;
  }

  if (ev.rrule || hebronMidnight(lastDay) < utcToHebronIso(now).slice(0, 10) || isoToUtcDate(hebronMidnight(date)) > windowEnd) {
    add("SKIP", "-", "all-day entry, recurring or outside the window");
    return;
  }

  const i = adoptionCandidates.findIndex((c) => calendarDate(utcToHebronIso(isoToUtcDate(c.startDateTime))) === date && sameEventTitle(c.title?.en, enTitle));
  if (i !== -1) {
    const [doc] = adoptionCandidates.splice(i, 1);
    matchedDocIds.add(doc._id);
    byGcalId.set(gcalId, doc);
    mutations.push({ patch: { id: doc._id, set: { googleCalendarEventId: gcalId, calendarSyncTitleEn: enTitle } } });
    add("ADOPT+PATCH", doc._id, "all-day entry linked to the event already on the website");
    return;
  }

  if (allDayOffered.has(gcalId) || knownIds.has(gcalId)) {
    add("OK", "-", "all-day entry, draft was already offered");
    return;
  }

  const docId = buildDocId(enTitle, hebronMidnight(date), { recurring: false });
  const doc = {
    _id: `drafts.${docId}`,
    _type: "event",
    title: { _type: "localeString", en: enTitle },
    slug: { _type: "slug", current: docId },
    startDateTime: hebronMidnight(date),
    googleCalendarEventId: gcalId,
    calendarSyncTitleEn: enTitle,
  };
  const eventType = inferEventType(enTitle);
  if (eventType) doc.eventType = eventType;
  if (lastDay !== date) doc.endDateTime = hebronMidnight(lastDay);
  mutations.push({ createIfNotExists: doc });
  allDayOffered.add(gcalId);
  add("DRAFT", doc._id, "all-day entry saved as a draft for an editor");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  // Test-only: WC_SYNC_NOW=<ISO instant> pins the clock for dry-run fixtures.
  const now = process.env.WC_SYNC_NOW ? new Date(process.env.WC_SYNC_NOW) : new Date();
  const windowStart = addUtcDays(now, -WINDOW_PAST_DAYS);
  const windowEnd = addUtcDays(now, WINDOW_FUTURE_DAYS);

  console.log(`Wonder Cabinet calendar sync — ${DRY_RUN ? "DRY RUN" : "LIVE RUN"} — ${now.toISOString()}`);
  if (!DRY_RUN && !TOKEN) {
    console.error("SANITY_TOKEN is required for a live run (writes). Use --dry-run to test without it.");
    process.exit(1);
  }

  const icsText = await fetchIcsText();
  const rawEvents = parseVEvents(icsText);
  console.log(`Fetched ICS feed: ${rawEvents.length} VEVENT blocks.`);

  // Full set of every UID present in the raw feed (masters + one-offs +
  // cancelled + all-day), used for the "removed from calendar" check so we
  // never warn about events we intentionally skip (e.g. exhibitions).
  const allFeedUids = new Set();
  for (const ev of rawEvents) {
    if (ev.uid) allFeedUids.add(ev.uid.replace(/@google\.com$/i, ""));
  }

  const existingDocs = await fetchExistingEvents();
  const existingArtists = await fetchExistingArtists();
  const byGcalId = new Map();
  const adoptionCandidates = [];
  for (const doc of existingDocs) {
    if (doc.googleCalendarEventId) {
      byGcalId.set(doc.googleCalendarEventId, doc);
    } else if (doc.startDateTime) {
      adoptionCandidates.push(doc);
    }
  }

  const actions = []; // {action, id, title, date, notes}
  const mutations = [];
  const matchedDocIds = new Set(); // docs touched this run, for the "removed" pass
  const state = await fetchSyncState();
  const allDayOffered = new Set(state.allDayOffered || []);
  const knownIds = new Set(state.knownIds || []);
  const messages = []; // plain sentences for the "Calendar sync" page in Studio

  for (const ev of rawEvents) {
    if (!ev.uid || !ev.dtstart) continue;
    if (ev.isOverrideInstance) {
      actions.push({ action: "SKIP", id: "-", title: ev.summary, date: "-", notes: "recurring exception/instance override (handled via master)" });
      continue;
    }
    if (ev.status === "CANCELLED") {
      actions.push({ action: "SKIP", id: "-", title: ev.summary, date: "-", notes: "status=CANCELLED" });
      continue;
    }
    if (ev.dtstart.isDateOnly) {
      planAllDay({ ev, now, windowEnd, byGcalId, adoptionCandidates, allDayOffered, knownIds, matchedDocIds, mutations, actions });
      continue;
    }

    const gcalId = ev.uid.replace(/@google\.com$/i, "");
    let startIso, endIso, isRecurring = false;

    if (ev.rrule) {
      isRecurring = true;
      const nextUtc = nextRecurrenceOccurrence(ev.dtstart.utc, ev.rrule, hebronWeekFloorUtc(now));
      if (!nextUtc) {
        actions.push({ action: "SKIP", id: "-", title: ev.summary, date: "-", notes: "recurring series has no future occurrence (past UNTIL/COUNT)" });
        continue;
      }
      startIso = utcToHebronIso(nextUtc);
      if (ev.dtend) {
        const durationMs = ev.dtend.utc.getTime() - ev.dtstart.utc.getTime();
        endIso = utcToHebronIso(new Date(nextUtc.getTime() + durationMs));
      } else {
        endIso = null;
      }
    } else {
      if (ev.dtstart.utc < windowStart || ev.dtstart.utc > windowEnd) {
        actions.push({ action: "SKIP", id: "-", title: ev.summary, date: ev.dtstart.iso.slice(0, 10), notes: "outside sync window (-7d/+180d)" });
        continue;
      }
      startIso = ev.dtstart.iso;
      endIso = ev.dtend ? ev.dtend.iso : null;
    }

    // --- parse title/body (structured template, else free-form fallback) ---
    let parsed = parseStructuredDescription(ev.description);
    let usedFallback = false;
    if (!parsed || !parsed.en.title) {
      parsed = parseFreeform(ev.summary, ev.description);
      usedFallback = true;
    }
    const enTitle = (parsed.en.title || ev.summary || "").trim();
    const arTitle = (parsed.ar.title || "").trim();
    const enBody = (parsed.en.body || "").trim();
    const arBody = (parsed.ar.body || "").trim();
    const artistNameEn = (parsed.en.artistName || "").trim();
    const artistBioEn = (parsed.en.artistBio || "").trim();
    const artistNameAr = (parsed.ar.artistName || "").trim();
    const artistBioAr = (parsed.ar.artistBio || "").trim();
    const registerUrl = extractRegisterUrl(ev.description);
    const eventType = inferEventType(enTitle);

    // Resolve (link existing, or create) the artist mentioned via an
    // underlined name in the description, if any. Shared by both the
    // patch and create branches below.
    //
    // Skip for Class/Workshop events: these are recurring instructor-led
    // sessions (yoga, tatreez, etc.) where an underlined name in the
    // description is the instructor being emphasised within the event's
    // OWN description, not a distinct "featured artist" bio the way it is
    // for a Performance/Exhibition/Film. Without this guard, an instructor
    // like "Eilda Zaghmout" (yoga) gets auto-created as an "artist" and
    // shown in the homepage's "Artists this week" section every time the
    // hourly sync re-parses the recurring event — which is exactly the bug
    // reported 2026-08-03 (fixed by removing her artist doc + the 6
    // relatedArtists links by hand in Sanity; this guard stops it from
    // recurring on the next sync run).
    const isEpisodeSeries = !!(ev.rrule && byGcalId.get(gcalId)?.separateEpisodes);
    const skipArtistDetection = eventType === "Class" || eventType === "Workshop" || isEpisodeSeries;
    const artistRef = skipArtistDetection
      ? null
      : resolveArtistRef(artistNameEn, artistBioEn, artistNameAr, artistBioAr, existingArtists, mutations, actions);

    // --- matching: (1) gcal id, (2) adoption by date + title similarity ---
    let doc = byGcalId.get(gcalId);
    let adopted = false;
    if (!doc) {
      const dateKey = calendarDate(startIso);
      const candidateIdx = adoptionCandidates.findIndex(
        (c) => c.startDateTime && calendarDate(c.startDateTime) === dateKey && titlesLikelyMatch(c.title?.en, enTitle)
      );
      if (candidateIdx !== -1) {
        doc = adoptionCandidates[candidateIdx];
        adopted = true;
        adoptionCandidates.splice(candidateIdx, 1); // don't adopt the same doc twice in one run
      }
    }

    if (doc && !adopted && isRecurring && doc.separateEpisodes) {
      planEpisodeSeries({ ev, master: doc, gcalId, enTitle, arTitle, enBody, arBody, now, existingDocs, byGcalId, matchedDocIds, mutations, actions });
      continue;
    }

    if (doc) {
      matchedDocIds.add(doc._id);
      const patch = {};
      if (doc.startDateTime !== startIso) patch.startDateTime = startIso;
      const endIsAssumed = doc.calendarEndAssumed && endIso && isoToUtcDate(endIso) - isoToUtcDate(startIso) === ASSUMED_DURATION_MS;
      if (endIso && !endIsAssumed && doc.endDateTime !== endIso) patch.endDateTime = endIso;
      if (adopted) {
        patch.googleCalendarEventId = gcalId;
        // Remember the calendar's own title, so the website's (which may
        // differ) counts as an edit and is not replaced on a later run.
        patch.calendarSyncTitleEn = enTitle;
      }
      // Fill an EMPTY recurrence label from the calendar's repeat rule; never
      // touch one an editor has set.
      if (isRecurring && !doc.recurringLabel?.en && !doc.recurringLabel?.ar) {
        const lbl = recurrenceLabel(ev.rrule);
        if (lbl) patch.recurringLabel = { _type: "localeString", en: lbl.en, ar: lbl.ar };
      }

      // Keep title / description in sync with the calendar — but only ever
      // apply a change to a field an editor hasn't touched since the last
      // sync. calendarSyncTitleEn/Ar/BodyEn/Ar (hidden) hold the calendar
      // value as of the last run; if the Studio field still matches that
      // baseline, nothing's been hand-edited and it's safe to advance it.
      // If it doesn't match, an editor changed it in Studio since — leave
      // it alone (this is the fix for a real incident: a hand-edited title
      // sitting in Studio got silently reverted back to the calendar's
      // version on the next hourly run, because there was no way to tell
      // "calendar changed" apart from "editor changed it independently").
      // The baseline itself always advances to the calendar's current value
      // regardless, so a legacy doc (no baseline yet) starts being tracked
      // from its current Studio value — never retroactively overwritten —
      // and a hand-edit doesn't get flagged as "different" forever.
      // Skipped entirely on a fresh adoption this run: adoption matches by
      // *similar*, not identical, title on purpose, so the existing title
      // is almost certainly a deliberately hand-edited version already.
      function syncField(currentValue, calendarValue, baselineField, setPath) {
        if (!calendarValue) return;
        const hasBaseline = doc[baselineField] != null;
        // No baseline yet (a doc from before this feature existed) — treat
        // as "unknown editing history", NOT "untouched". The alternative
        // (defaulting baseline to currentValue, which trivially always
        // equals itself) would mean the very first run after this ships
        // treats every legacy doc as safe to overwrite, which is exactly
        // backwards: it's the one case where we have zero information
        // about whether Studio has since diverged from the calendar.
        const baseline = hasBaseline ? doc[baselineField] : currentValue;
        const untouchedSinceLastSync = hasBaseline && currentValue === baseline;
        if (untouchedSinceLastSync && currentValue !== calendarValue) patch[setPath] = calendarValue;
        // Persisted baseline: once actually tracked (hasBaseline), always
        // advance to the calendar's current value, same as before. On the
        // FIRST run (no baseline yet), persist the field's CURRENT value —
        // not the calendar's — as the starting baseline, matching the
        // comment above ("starts being tracked from its current Studio
        // value"). The previous code persisted calendarValue here even on
        // the first run, which silently mismatched forever on any doc
        // whose Studio field was empty/different at that moment (e.g. body
        // was null pre-sync, calendar had real text) — the baseline field
        // ended up holding the calendar's text while the visible field
        // stayed null, and since they could now never equal each other,
        // every future run treated it as a permanent hand-edit and refused
        // to ever apply the calendar's (or any later) update. Confirmed
        // bug via "Live Show: ABUL3EES" (2026-08-13): body stuck null on
        // the site despite calendarSyncBodyEn/Ar already holding real text.
        // A non-empty value that differs from the calendar on the first run is
        // an editor's text: store the calendar's as the baseline, or the next
        // run would see "untouched" and overwrite it.
        const newBaseline = hasBaseline || currentValue ? calendarValue : null;
        if (doc[baselineField] !== newBaseline) patch[baselineField] = newBaseline;
      }
      if (!adopted) {
        // Recurring master rollover: when this run is advancing the master
        // to a genuinely new occurrence (patch.startDateTime just got set
        // above), reset the title back to the show's generic default —
        // recurringBaseTitle, set once by the editor in Studio — instead of
        // running the normal calendar-vs-baseline title sync. Otherwise a
        // guest name added by hand for one episode (e.g. "NTS x Wonder
        // Cabinet w/ Busher Kanj") sticks around forever: the calendar's own
        // SUMMARY for this recurring series never actually changes week to
        // week (editors add the guest name directly in Studio, not on the
        // calendar), so the ordinary hand-edit-protection guard below would
        // otherwise treat it as a deliberate edit and never revert it, even
        // long after that guest's episode has aired (reported 2026-08-11).
        // The editor can then hand-edit Title again for the next confirmed
        // guest; that sticks until the following rollover.
        const isRollover = doc.recurring && !!patch.startDateTime;
        if (isRollover && doc.recurringBaseTitle && doc.recurringBaseTitle.en) {
          if (doc.title?.en !== doc.recurringBaseTitle.en) patch["title.en"] = doc.recurringBaseTitle.en;
          if (doc.recurringBaseTitle.ar && doc.title?.ar !== doc.recurringBaseTitle.ar) patch["title.ar"] = doc.recurringBaseTitle.ar;
          patch.calendarSyncTitleEn = doc.recurringBaseTitle.en;
          if (doc.recurringBaseTitle.ar) patch.calendarSyncTitleAr = doc.recurringBaseTitle.ar;
          // A rollover means this is a genuinely new episode — whatever guest
          // artist was linked to the PREVIOUS episode has no business staying
          // linked forever. relatedArtists is normally append-only (see below)
          // specifically so a hand-linked guest survives casual re-syncs
          // *within* the same episode; a rollover is different, it's a new
          // one. Clear it here so "Artists this week" doesn't keep surfacing
          // a guest from a month-old episode. Confirmed incident 2026-08-31:
          // Busher Kanji (linked to a previous month's NTS x Wonder Cabinet
          // episode) was still showing as "this week's" artist weeks later,
          // with no future rollover ever having cleared the stale link.
          if ((doc.relatedArtistRefs || []).length) patch.relatedArtists = [];
        } else {
          syncField(doc.title?.en, enTitle, "calendarSyncTitleEn", "title.en");
          syncField(doc.title?.ar, arTitle, "calendarSyncTitleAr", "title.ar");
        }
        syncField(doc.body?.en, enBody, "calendarSyncBodyEn", "body.en");
        syncField(doc.body?.ar, arBody, "calendarSyncBodyAr", "body.ar");
      }

      // Newly-detected artist: append-only (never remove/replace whatever's
      // already linked), and only if this exact artist isn't linked yet —
      // keeps repeated runs idempotent instead of piling up duplicate refs.
      // If this run just cleared relatedArtists above (rollover to a new
      // episode), treat the "currently linked" list as empty so this
      // episode's own detected guest (if any) still gets linked fresh.
      const clearedArtistsThisRun = Array.isArray(patch.relatedArtists) && patch.relatedArtists.length === 0;
      const currentArtistRefs = clearedArtistsThisRun ? [] : (doc.relatedArtistRefs || []);
      const needsArtistLink = artistRef && !currentArtistRefs.includes(artistRef.id);

      if (Object.keys(patch).length || needsArtistLink) {
        const patchBody = { id: doc._id };
        if (Object.keys(patch).length) patchBody.set = patch;
        if (needsArtistLink) {
          patchBody.setIfMissing = { relatedArtists: [] };
          patchBody.insert = { after: "relatedArtists[-1]", items: [{ _type: "reference", _ref: artistRef.id, _key: randomKey() }] };
        }
        mutations.push({ patch: patchBody });
        const changedFields = [...Object.keys(patch), ...(needsArtistLink ? ["relatedArtists"] : [])];
        actions.push({
          action: adopted ? "ADOPT+PATCH" : "PATCH",
          id: doc._id,
          title: enTitle,
          date: startIso.slice(0, 10),
          notes: adopted
            ? `matched existing doc by date+title, set googleCalendarEventId=${gcalId}${patch.startDateTime ? "; dates updated" : ""}`
            : `changed → ${changedFields.join(", ")}`,
        });
      } else {
        actions.push({ action: "OK", id: doc._id, title: enTitle, date: startIso.slice(0, 10), notes: "matched, no changes needed" });
      }
      continue;
    }

    // --- duplicate guard: if an existing doc — already linked to a
    // DIFFERENT Google Calendar id — covers the same date with a
    // near-identical title, this is almost certainly a duplicated entry on
    // the calendar itself (e.g. an editor used "Duplicate event" instead of
    // editing the one occurrence) rather than a genuinely new event. Don't
    // silently create a second Sanity doc for it and let it reappear as a
    // second homepage card — flag it instead, so an editor can go delete
    // the stray entry on the calendar. Without this, a duplicated calendar
    // entry recreates its Sanity doc every single hourly run even after
    // someone deletes it in Studio, since the sync has no memory that it
    // was ever removed on purpose. Confirmed incident 2026-08-31: a
    // duplicated "NTS x Wonder Cabinet" entry (different UID, same
    // date/time) kept reappearing this way.
    const dateKey = calendarDate(startIso);
    const dupDoc = existingDocs.find(
      (d) =>
        d.googleCalendarEventId &&
        d.googleCalendarEventId !== gcalId &&
        d.startDateTime &&
        calendarDate(d.startDateTime) === dateKey &&
        titlesLikelyMatch(d.title?.en, enTitle)
    );
    if (dupDoc) {
      actions.push({
        action: "WARNING",
        id: gcalId,
        title: enTitle,
        date: startIso.slice(0, 10),
        notes: `looks like a duplicate of existing doc "${dupDoc._id}" (same date + title, different Google Calendar id ${gcalId} vs ${dupDoc.googleCalendarEventId}) — NOT creating a second doc. Delete the extra entry on the calendar itself.`,
      });
      continue;
    }

    if (knownIds.has(gcalId)) {
      actions.push({ action: "WARNING", id: gcalId, title: enTitle, date: startIso.slice(0, 10), notes: "was on the website and removed there; still on the calendar. NOT recreating." });
      messages.push(`"${enTitle}" (${startIso.slice(0, 10)}) was removed from the website but is still on the calendar.`);
      continue;
    }

    // --- create new doc ---
    const docId = buildDocId(enTitle, startIso, { recurring: isRecurring });
    const doc2 = {
      _id: docId,
      _type: "event",
      title: { _type: "localeString", en: enTitle, ar: parsed.ar.title || undefined },
      slug: { _type: "slug", current: docId },
      subtitle: parsed.en.subtitle || parsed.ar.subtitle
        ? { _type: "localeString", en: parsed.en.subtitle || undefined, ar: parsed.ar.subtitle || undefined }
        : undefined,
      eventType,
      startDateTime: startIso,
      endDateTime: endIso || undefined,
      recurring: isRecurring || undefined,
      recurringLabel: isRecurring && recurrenceLabel(ev.rrule)
        ? { _type: "localeString", ...recurrenceLabel(ev.rrule) }
        : undefined,
      registerUrl: registerUrl || undefined,
      body: enBody || arBody
        ? { _type: "localeText", en: enBody || undefined, ar: arBody || undefined }
        : undefined,
      relatedArtists: artistRef ? [{ _type: "reference", _ref: artistRef.id, _key: randomKey() }] : undefined,
      googleCalendarEventId: gcalId,
      // Baseline for future runs' hand-edit detection (see the patch branch
      // above) — what the calendar said at creation time.
      calendarSyncTitleEn: enTitle || undefined,
      calendarSyncTitleAr: arTitle || undefined,
      calendarSyncBodyEn: enBody || undefined,
      calendarSyncBodyAr: arBody || undefined,
    };
    // Strip undefined keys (createIfNotExists payload should be clean).
    for (const k of Object.keys(doc2)) if (doc2[k] === undefined) delete doc2[k];

    mutations.push({ createIfNotExists: doc2 });
    actions.push({
      action: "CREATE",
      id: docId,
      title: enTitle,
      date: startIso.slice(0, 10),
      notes: `${isRecurring ? "recurring master; " : ""}${usedFallback ? "free-form description" : "structured template"}`,
    });
  }

  // --- "removed from calendar" pass ---
  for (const doc of existingDocs) {
    if (!doc.googleCalendarEventId) continue;
    if (matchedDocIds.has(doc._id)) continue;
    if (!doc.startDateTime) continue;
    if (isoToUtcDate(doc.startDateTime) <= now) continue; // only warn for future events
    if (allFeedUids.has(doc.googleCalendarEventId)) continue; // present in feed, just not synced this run (shouldn't normally happen)
    actions.push({
      action: "WARNING",
      id: doc._id,
      title: doc.title?.en || "(untitled)",
      date: doc.startDateTime.slice(0, 10),
      notes: `googleCalendarEventId "${doc.googleCalendarEventId}" no longer found in the feed — event may have been deleted/cancelled on the calendar. NOT auto-deleting.`,
    });
    // An entry the website just created takes a while to reach the feed, so
    // only tell editors about one that was in the feed before.
    if (knownIds.has(doc.googleCalendarEventId)) messages.push(`"${doc.title?.en || "(untitled)"}" (${doc.startDateTime.slice(0, 10)}) was removed from the calendar but is still on the website.`);
  }

  // --- weekly-issue auto-creation pass ---
  // Ensure this week's and next week's `weeklyIssue` doc shell exists so an
  // editor always has somewhere in Studio to type the theme title/description
  // ahead of (or during) the week — see studio/schemas/weeklyIssue.ts. The
  // `events` reference array is auto-filled once (with everything scheduled
  // that week, by start date) so an editor sees a ready-made, editable list
  // in Studio and can just delete the ones they want excluded — rather than
  // hand-picking a whole week's events from scratch. `eventsAutoAssigned`
  // marks that the one-time fill has happened; later runs never touch
  // `events` again once that's set, so removals (even down to zero) stick.
  const existingIssues = await fetchExistingIssues(); // Map<issueId, {autoAssigned, everAssigned, currentRefs}>
  const thisWeek = getHebronWeekBounds(now);
  const nextWeek = getHebronWeekBounds(new Date(thisWeek.mondayDate.getTime() + 7 * 86400000));
  for (const { weekStart, weekEnd } of [thisWeek, nextWeek]) {
    const issueId = `weekly-issue-${weekStart}`;
    const existing = existingIssues.get(issueId);
    const alreadyExists = !!existing;
    const alreadyAutoAssigned = !!existing?.autoAssigned;

    // Events whose start date (Hebron wall-clock, same convention as
    // calendarDate() elsewhere in this file) falls within this Mon–Sun week.
    // neverHighlighted events (e.g. the standing weekly Yoga class) are
    // excluded up front — otherwise a recurring fixture would re-qualify for
    // the highlighted list every single week just by rolling into range.
    const weekEventIds = existingDocs
      .filter((d) => d.startDateTime && !d.neverHighlighted && calendarDate(d.startDateTime) >= weekStart && calendarDate(d.startDateTime) <= weekEnd)
      .map((d) => d._id);

    if (alreadyExists && alreadyAutoAssigned) {
      // The events list is editor-curated from here on — removals stick,
      // never silently re-added. But an event created (or newly scheduled
      // into this week) AFTER the one-time snapshot ran should still show
      // up by default, same as everything else did at snapshot time.
      // eventsEverAssigned is the memory of every id auto-assign has ever
      // offered for this week — only ids NOT in that set are genuinely new,
      // so a deliberate removal (which stays in eventsEverAssigned, just not
      // in events) is never re-added.
      const everAssigned = new Set(existing.everAssigned);
      const newIds = weekEventIds.filter((id) => !everAssigned.has(id));
      if (!newIds.length) {
        actions.push({ action: "OK", id: issueId, title: "(weekly issue)", date: weekStart, notes: "already exists; events list already auto-assigned (editor-curated from here)" });
        continue;
      }
      const currentRefs = new Set(existing.currentRefs);
      const toAppend = newIds.filter((id) => !currentRefs.has(id));
      mutations.push({
        patch: {
          id: issueId,
          setIfMissing: { events: [] },
          insert: toAppend.length ? { after: "events[-1]", items: toAppend.map((id) => ({ _type: "reference", _ref: id, _key: id })) } : undefined,
          set: { eventsEverAssigned: [...existing.everAssigned, ...newIds] },
        },
      });
      actions.push({ action: "PATCH", id: issueId, title: "(weekly issue)", date: weekStart, notes: `default-added ${newIds.length} newly-scheduled event(s) not previously offered (editor removals untouched)` });
      continue;
    }

    const eventsField = weekEventIds.map((id) => ({ _type: "reference", _ref: id, _key: id }));

    if (!alreadyExists) {
      mutations.push({
        createIfNotExists: { _id: issueId, _type: "weeklyIssue", weekStart, weekEnd, events: eventsField, eventsAutoAssigned: true, eventsEverAssigned: weekEventIds },
      });
      actions.push({ action: "CREATE", id: issueId, title: "(weekly issue)", date: weekStart, notes: `week ${weekStart} → ${weekEnd}; theme left blank for editor; auto-assigned ${weekEventIds.length} event(s)` });
    } else {
      // Doc exists (e.g. created before this feature shipped) but never had
      // its events auto-filled — patch it in now, once.
      mutations.push({
        patch: { id: issueId, set: { events: eventsField, eventsAutoAssigned: true, eventsEverAssigned: weekEventIds } },
      });
      actions.push({ action: "PATCH", id: issueId, title: "(weekly issue)", date: weekStart, notes: `backfilled events list with ${weekEventIds.length} event(s) (one-time auto-assign)` });
    }
  }

  // --- bookkeeping for the next run, and the list editors see in Studio ---
  // Known = has had a published doc AND has been seen in the feed. Kept while
  // either side still has it.
  for (const id of byGcalId.keys()) if (allFeedUids.has(id)) knownIds.add(id);
  const nextKnown = [...knownIds].filter((id) => allFeedUids.has(id) || isoToUtcDate(byGcalId.get(id)?.startDateTime || 0) > now).sort();
  const nextOffered = [...allDayOffered].filter((id) => allFeedUids.has(id)).sort();
  const newDrafts = mutations.filter((m) => m.createIfNotExists?._id?.startsWith("drafts.")).map((m) => m.createIfNotExists);
  const waiting = [
    ...(await fetchWaitingDrafts(nextOffered)),
    ...newDrafts.map((d) => ({ t: d.title.en, startDateTime: d.startDateTime })),
  ].filter((d) => d.startDateTime && isoToUtcDate(d.startDateTime) > addUtcDays(now, -1));
  for (const d of waiting) messages.push(`Draft to finish or discard: "${d.t}" (${d.startDateTime.slice(0, 10)}), an all-day entry on the calendar.`);
  messages.sort();
  if (!sameList(state.knownIds, nextKnown) || !sameList(state.allDayOffered, nextOffered) || !sameList(state.messages, messages)) {
    mutations.push({ createIfNotExists: { _id: "calendarSyncState", _type: "calendarSyncState" } });
    mutations.push({ patch: { id: "calendarSyncState", set: { knownIds: nextKnown, allDayOffered: nextOffered, messages } } });
  }

  printTable(actions);

  const counts = actions.reduce((acc, a) => {
    acc[a.action] = (acc[a.action] || 0) + 1;
    return acc;
  }, {});
  console.log("\nSummary:", JSON.stringify(counts));

  if (DRY_RUN) {
    console.log(`\n(dry run — ${mutations.length} mutation(s) were planned but NOT sent)`);
    return;
  }

  if (mutations.length) {
    // Sanity caps mutation batch size generously; chunk defensively anyway.
    const CHUNK = 100;
    for (let i = 0; i < mutations.length; i += CHUNK) {
      await sanityMutate(mutations.slice(i, i + CHUNK));
    }
    console.log(`Applied ${mutations.length} mutation(s).`);
  } else {
    console.log("No mutations to apply.");
  }
}

function printTable(actions) {
  const cols = ["action", "id", "title", "date", "notes"];
  const widths = {
    action: 12,
    id: 42,
    title: 46,
    date: 10,
    notes: 60,
  };
  const truncate = (s, w) => {
    s = String(s ?? "");
    return s.length > w ? s.slice(0, w - 1) + "…" : s;
  };
  const pad = (s, w) => truncate(s, w).padEnd(w);
  console.log("\n" + cols.map((c) => pad(c.toUpperCase(), widths[c])).join(" | "));
  console.log(cols.map((c) => "-".repeat(widths[c])).join("-|-"));
  for (const a of actions) {
    console.log(cols.map((c) => pad(a[c], widths[c])).join(" | "));
  }
}

// CLI entry point. Guarded so this file can *also* be imported as a module
// (see api/calendar-webhook.mjs, which calls `main()` directly on each
// real-time push notification) without auto-running on import.
const isDirectRun = (() => {
  try {
    return import.meta.url === `file://${process.argv[1]}`;
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export { main, utcToHebronIso, calendarDate };
