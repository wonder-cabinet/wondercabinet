/* Winter Program section (homepage). Ported from the approved design preview.
   Public API:  WCWinter.render(program, events, lang) -> true if anything rendered
     program  { name:{en,ar}, dates:{en,ar}, firstWeek:'YYYY-MM-DD', calli:[ar lines] }
     events   [{ id, title:{en,ar}, has:{en,ar}, eventType:{en,ar}|null, startDateTime, endDateTime,
                 cover, coverAlt:{en,ar}, url, tickets:'tzkrti'|null, ticketUrl, note:{en,ar}|null }]
   startDateTime/endDateTime are Bethlehem wall-clock strings ("2026-12-17T20:00" or date-only). */
(function(){
'use strict';
var WP_PROGRAM = null, WP_EVENTS = [];
var WP_MON = {
  en:['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],
  ar:['كانون الثاني','شباط','آذار','نيسان','أيار','حزيران','تموز','آب','أيلول','تشرين الأول','تشرين الثاني','كانون الأول']
};
var WP_T = {
  en:{ week:'Week', weeks:'Weeks', events:function(n){ return n + (n === 1 ? ' event' : ' events'); },
       tix:'Tickets on Tzkrti', now:'This week', full:'Full program →', fullTitle:'Full program', close:'Close ×', jump:'Jump to a week', and:' & ', prev:'Previous events', next:'More events',
       sample:'Sample placement · dates pending' },
  ar:{ week:'الأسبوع', weeks:'الأسابيع', events:function(n){ return n === 1 ? 'فعالية واحدة' : n === 2 ? 'فعاليتان' : wpDigits(n,'ar') + (n > 10 ? ' فعالية' : ' فعاليات'); },
       tix:'التذاكر متاحة عبر تذكرتي', now:'هذا الأسبوع', full:'← البرنامج الكامل', fullTitle:'البرنامج الكامل', close:'إغلاق ×', jump:'انتقل إلى أسبوع', and:' و ', prev:'الفعاليات السابقة', next:'فعاليات أخرى',
       sample:'موضع تجريبي · المواعيد قيد التأكيد' }
};
function wpDigits(v, lang){ v = String(v); return lang === 'ar' ? v.replace(/\d/g, function(d){ return '٠١٢٣٤٥٦٧٨٩'[d]; }) : v; }
function wpEsc(s){ return String(s).replace(/[&<>"]/g, function(c){ return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]; }); }
function wpLines(s){ return wpEsc(s).replace(/\n/g, '<br>'); }
function wpPad(n){ return (n < 10 ? '0' : '') + n; }
/* parse without time-zone shifting: the strings are Bethlehem wall-clock time */
function wpParse(s){
  if (!s) return null;
  var m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(s); if (!m) return null;
  return { y:+m[1], mo:+m[2], d:+m[3], h:m[4] == null ? null : +m[4], mi:m[5] == null ? null : +m[5], date:new Date(Date.UTC(+m[1], +m[2]-1, +m[3])) };
}
function wpMonday(dt){ var d = new Date(dt.getTime()); var wd = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wd); return d; }
/* 17/12/2026 | 12 & 13/12/2026 | 01–05/02/2027, and the Arabic-Indic equivalents.
   RLM after each slash keeps the Arabic date reading day-first from the right, as on the posters. */
function wpDate(ev, lang){
  var s = wpParse(ev.startDateTime), e = wpParse(ev.endDateTime);
  var sep = lang === 'ar' ? '/‏' : '/';
  function full(p){ return wpPad(p.d) + sep + wpPad(p.mo) + sep + p.y; }
  if (!e || e.date.getTime() === s.date.getTime()) return wpDigits(full(s), lang);
  if (e.mo === s.mo && e.y === s.y){
    var joiner = (e.date - s.date) === 864e5 ? WP_T[lang].and : '–';
    return wpDigits(wpPad(s.d) + joiner + wpPad(e.d) + sep + wpPad(s.mo) + sep + s.y, lang);
  }
  return wpDigits(full(s) + ' – ' + full(e), lang);
}
/* 8:00 PM | 6:00–10:00 PM | ٨:٠٠ مساءً | ١٢:٠٠ ظهراً – ٦:٠٠ مساءً.  Date-only start = time not announced = no time shown.
   Arabic day periods: before noon صباحاً, noon to 4 PM ظهراً, later مساءً. */
function wpTime(ev, lang){
  var s = wpParse(ev.startDateTime), e = wpParse(ev.endDateTime); if (s.h == null) return null;
  function clock(p){ return wpDigits((p.h % 12 || 12) + ':' + wpPad(p.mi), lang); }
  function period(p){ return lang === 'ar' ? (p.h < 12 ? 'صباحاً' : p.h < 16 ? 'ظهراً' : 'مساءً') : (p.h < 12 ? 'AM' : 'PM'); }
  if (!e || e.h == null || (e.h === s.h && e.mi === s.mi)) return clock(s) + ' ' + period(s);
  if (period(s) === period(e)) return clock(s) + (lang === 'ar' ? ' – ' : '–') + clock(e) + ' ' + period(e);
  return clock(s) + ' ' + period(s) + ' – ' + clock(e) + ' ' + period(e);
}
/* Buckets events into Mon–Sun weeks. Week numbers count from WP_PROGRAM.firstWeek,
   so an omitted (empty) week leaves a gap in the numbering rather than renumbering. */
function wpGroupByWeek(events){
  var weeks = {}, first = wpMonday(wpParse(WP_PROGRAM.firstWeek).date);
  events.forEach(function(ev){
    var s = wpParse(ev.startDateTime); if (!s) return;               // a date is required
    var mon = wpMonday(s.date), key = mon.toISOString().slice(0,10);
    (weeks[key] = weeks[key] || { key:key, monday:mon, no:Math.round((mon - first) / 6048e5) + 1, events:[] }).events.push(ev);
  });
  return Object.keys(weeks).sort().map(function(k){ weeks[k].events.sort(function(a,b){ return a.startDateTime < b.startDateTime ? -1 : 1; }); return weeks[k]; });
}
function wpWeekNo(w, lang){ return wpDigits(wpPad(w.no), lang); }
/* 7–13 Dec | 28 Dec – 3 Jan | ٧–١٣ كانون الأول */
function wpWeekRange(mon, lang){
  var sun = new Date(mon.getTime()); sun.setUTCDate(sun.getUTCDate() + 6);
  var a = wpDigits(mon.getUTCDate(), lang), b = wpDigits(sun.getUTCDate(), lang);
  if (mon.getUTCMonth() === sun.getUTCMonth()) return a + '–' + b + ' ' + WP_MON[lang][sun.getUTCMonth()];
  return a + ' ' + WP_MON[lang][mon.getUTCMonth()] + ' – ' + b + ' ' + WP_MON[lang][sun.getUTCMonth()];
}

/* ---------------------------------------------------------------
   Small pieces
   --------------------------------------------------------------- */
var WP_DROP = '<svg class="wp-drop" viewBox="0 0 40 100" aria-hidden="true" focusable="false"><use href="#wp-drop"/></svg>';
var WP_BADGE = '<svg class="wp-badge" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><use href="#wp-badge"/></svg>';
var WP_ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 12h15M13 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
/* deterministic pseudo-random so a card always gets the same scatter */
function wpSeed(str){ var h = 2166136261; for (var i = 0; i < str.length; i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return function(){ h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1000) / 1000; }; }
/* a row of `slots` positions on a loose grid, roughly `fill` of them occupied */
function wpDrops(seed, slots, fill){
  var r = wpSeed(seed), out = '', n = 0;
  for (var i = 0; i < slots; i++){
    var on = r() < fill || (i === slots - 1 && n === 0);
    if (on){ n++; out += '<i style="--i:' + ((i * 3 + n) % 6) + '">' + WP_DROP + '</i>'; } else out += '<i></i>';
  }
  return '<div class="wp-drops" aria-hidden="true">' + out + '</div>';
}
function wpInverse(tone){ return tone === 'cobalt' ? 'grey' : 'cobalt'; }

/* ---------------------------------------------------------------
   Card
   --------------------------------------------------------------- */
/* Weekly post, laid out like the printed 1080×1440 posts: photo/video on top, then the
   lower field with the poster's fixed grid. Positions below are the posts' own, in
   points ÷ 10.8 = % of the post width (cqw). The header strip and logo are left out. */
var WP_POST_DROPS = [[55,888],[1006,888],[608,889],[667,889],[721,889],[809,889],[608,971],[667,971],[55,974],[54,1058],[297,1091],[447,1091],
  [174,1115],[909,1130],[546,1201],[110,1236],[158,1236],[204,1236],[567,1322],[347,1324],[400,1324],[454,1324],[945,1343],[1001,1343]];
var WP_POST_COLORS = { cobalt:1, grey:1, purple:1 };
function wpPostDrops(){
  return '<div class="wp-post__rain" aria-hidden="true">' + WP_POST_DROPS.map(function(d, i){
    return '<i style="left:' + (d[0] / 10.8).toFixed(2) + 'cqw;top:' + ((d[1] - 860) / 10.8).toFixed(2) + 'cqw;--i:' + (i % 7) + '">' + WP_DROP + '</i>';
  }).join('') + '</div>';
}
function wpCard(ev, tone, lang){
  var color = WP_POST_COLORS[ev.color] ? ev.color : wpInverse(tone);
  var photo;
  if (ev.video){
    photo = '<video class="wp-post__media" muted loop playsinline preload="none"' + (ev.cover ? ' poster="' + wpEsc(ev.cover) + '"' : '') + ' src="' + wpEsc(ev.video) + '"></video>';
  } else if (ev.cover){
    photo = '<img class="wp-post__media" src="' + wpEsc(ev.cover) + '" alt="' + wpEsc((ev.coverAlt && ev.coverAlt[lang]) || '') + '" loading="lazy" decoding="async" draggable="false">';
  } else {
    var len = ev.title.ar.length, size = len > 26 ? 'l' : len > 15 ? 'm' : 's';
    photo = '<div class="wp-post__blank" aria-hidden="true"><p class="wp-mini__title" data-len="' + size + '"><span class="wp-calli" lang="ar"><span>' + wpLines(ev.post.name.ar) + '</span></span></p></div>';
  }
  function t(cls, l, html){ return '<p class="wp-post__t wp-post__' + cls + '" lang="' + l + '">' + html + '</p>'; }
  var P = ev.post, time = { en: wpTime(ev, 'en'), ar: wpTime(ev, 'ar') }, adm = { en:'', ar:'' };
  if (ev.tickets === 'tzkrti'){
    adm.en = 'Tickets on<br>Tzkrti'; adm.ar = 'التذاكر متاحة<br>عبر تذكرتي';
    if (ev.ticketUrl){ adm.en = '<a href="' + wpEsc(ev.ticketUrl) + '" rel="noopener">' + adm.en + '</a>'; adm.ar = '<a href="' + wpEsc(ev.ticketUrl) + '" rel="noopener">' + adm.ar + '</a>'; }
  } else if (ev.note){ adm.en = 'Free<br>entry'; adm.ar = 'الدخول<br>مجاني'; }
  var lower =
    wpPostDrops() +
    /* name + line under it share one box per language, so a long name pushes its line down
       instead of printing over it */
    '<div class="wp-post__head wp-post__en-head">' +
      '<h4 class="wp-post__t wp-post__en-name' + (P.typed.en ? ' is-typed' : '') + '" lang="en">' + wpLines(P.name.en) + '</h4>' +
      (P.type.en ? t('en-type' + (P.typed.en ? ' is-typed' : ''), 'en', wpLines(P.type.en)) : '') +
    '</div>' +
    '<div class="wp-post__head wp-post__ar-head">' +
      t('ar-name', 'ar', wpLines(P.name.ar)) +
      (P.type.ar ? t('ar-type', 'ar', wpLines(P.type.ar)) : '') +
    '</div>' +
    '<p class="wp-post__t wp-post__ar-date" lang="ar"><time datetime="' + wpEsc(ev.startDateTime) + '">' + wpDate(ev, 'ar') + (time.ar ? '<br>' + time.ar : '') + '</time></p>' +
    '<p class="wp-post__t wp-post__en-date" lang="en"><time datetime="' + wpEsc(ev.startDateTime) + '">' + wpDate(ev, 'en') + (time.en ? '<br>' + time.en : '') + '</time></p>' +
    (adm.ar ? t('ar-adm', 'ar', adm.ar) : '') + (adm.en ? t('en-adm', 'en', adm.en) : '');
  return '<article class="wp-card wp-post" data-post="' + color + '" id="' + wpEsc(ev.id) + '">' +
    '<a class="wp-card__hit" href="' + wpEsc(ev.url) + '" aria-label="' + wpEsc(ev.title[lang]) + '" draggable="false"></a>' +
    '<div class="wp-post__photo">' + photo + '</div>' +
    '<div class="wp-post__lower">' + lower + '</div>' +
  '</article>';
}

/* ---------------------------------------------------------------
   Section
   --------------------------------------------------------------- */
/* short names for the lineup strip: "Live Performance: X" -> "X", "SPECTRE: Dinner by …" -> "SPECTRE", drop "(Saturday)" */
function wpShort(t){
  t = t.replace(/\n/g, ' ').replace(/\s*\((Saturday|Sunday|Friday|Monday|Tuesday|Wednesday|Thursday)\)\s*$/i, '');
  var m = /^([A-Z0-9][A-Z0-9 ]+):\s/.exec(t); if (m) return m[1];
  return t.replace(/^(Live Performance|Concert|Film Screening|Performance):\s*/i, '');
}
function wpUnique(evs, l){
  var seen = {}, out = [];
  evs.forEach(function(ev){
    if (l === 'ar' && ev.has && !ev.has.ar) return;
    var t = wpShort(ev.title[l] || ev.title.en);
    if (!seen[t]){ seen[t] = 1; out.push(t); }
  });
  return out;
}
var wpState = { lang:null, weeks:[], active:null, now:null };
function wpSunday(mon){ var d = new Date(mon.getTime()); d.setUTCDate(d.getUTCDate() + 6); return d.toISOString().slice(0, 10); }
var WP_INDEX_H = 46, WP_TOPBAR = 54, WP_STICK = WP_TOPBAR + WP_INDEX_H;

function wpRender(lang){
  var other = lang === 'en' ? 'ar' : 'en', T = WP_T[lang], today = wcToday();
  /* Finished weeks drop off on their own, by date, the same rule as the weekly programme's
     archive split (Mon–Sun weeks; a week is finished once its Sunday has passed, Bethlehem time).
     Their events are already in the site Archive, so the section starts at the current week and
     keeps every later week of the season. Week numbers still count from the season's first week. */
  var weeks = wpGroupByWeek(WP_EVENTS).filter(function(w){ return wpSunday(w.monday) >= today; });
  if (!weeks.length) return false;
  var lineup = function(l){ return '<ul class="wp-strip__lineup" lang="' + l + '">' + wpUnique(WP_EVENTS, l).map(function(t){ return '<li>' + wpEsc(t) + '</li>'; }).join('') + '</ul>'; };

  var now = null;
  weeks.forEach(function(w){ w.isNow = w.key <= today && today <= wpSunday(w.monday); if (!now && w.isNow) now = w.key; });
  if (!now) weeks.some(function(w){ if (wpSunday(w.monday) >= today){ now = w.key; return true; } });
  wpState = { lang: lang, weeks: weeks, active: weeks[0].key, now: now };

  var chips = weeks.map(function(w){
    return '<li><button type="button" data-week="' + w.key + '" aria-label="' + T.week + ' ' + wpWeekNo(w, lang) + ', ' + wpWeekRange(w.monday, lang) + '">' + wpWeekNo(w, lang) + '</button></li>';
  }).join('');

  var ar = lang === 'ar' ? ' lang="ar"' : '';
  /* 1. Poster head: the poster's own top strip (meta / lineup EN / lineup AR / logo lockup),
        the programme name and dates, and the week navigation as one cobalt block.
        The navigation row stays pinned under the site top bar while the weeks scroll. */
  var html =
  '<header class="wp-head" data-tone="cobalt">' +
    '<div class="wp-strip">' +
      '<p class="wp-strip__meta" lang="en">Wonder Cabinet<br>' + wpEsc(WP_PROGRAM.name.en) + '<br>' + wpEsc(WP_PROGRAM.dates.en) + '</p>' +
      lineup('en') + lineup('ar') +
      '<p class="wp-strip__logo"><img src="assets/winter-program-logo.svg" width="280" height="85" alt="Wonder Cabinet · مجلس العجب" draggable="false"></p>' +
    '</div>' +
    '<div class="wp-head__title">' +
      '<h2 class="wp-head__name" id="wp-title"' + ar + '>' + wpEsc(WP_PROGRAM.name[lang]) + '</h2>' +
      '<p class="wp-head__dates"' + ar + '>' + wpEsc(WP_PROGRAM.dates[lang]) + '</p>' +
    '</div>' +
  '</header>' +
  '<nav class="wp-index" data-tone="cobalt" aria-label="' + T.jump + '">' +
    '<span class="wp-index__label" aria-hidden="true">' + T.weeks + '</span>' +
    '<ul class="wp-index__chips">' + chips + '</ul>' +
    (now ? '<button type="button" class="wp-index__now" data-week="' + now + '">' + T.now + '</button>' : '') +
    '<button type="button" class="wp-index__full wp-open-program" aria-expanded="false" aria-controls="wp-program">' + T.full + '</button>' +
  '</nav>';

  /* 2. The weekly posts */
  weeks.forEach(function(w, idx){ html += wpWeekHtml(w, idx, lang, other, T); });

  /* 3. Closing divider: the poster's calligraphy and rain, exactly as drawn on the poster,
        then the full-programme button. Separates the season from the rest of the site. */
  html += '<footer class="wp-end" data-tone="cobalt">' +
    '<figure class="wp-end__art"><img src="assets/winter-program-calligraphy.svg" width="1352" height="817" loading="lazy" decoding="async" draggable="false" lang="ar" alt="' +
      wpEsc(WP_PROGRAM.calli.join(' ')) + '"></figure>' +
    '<div class="wp-end__bar"><p class="wp-end__name"' + ar + '>' + wpEsc(WP_PROGRAM.name[lang]) + ' · ' + wpEsc(WP_PROGRAM.dates[lang]) + '</p>' +
    '<button type="button" class="wp-more__btn wp-open-program" aria-expanded="false" aria-controls="wp-program">' + T.full + '</button></div>' +
  '</footer>';

  var root = document.getElementById('winter-program');
  root.lang = lang; root.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.getElementById('wp-root').innerHTML = html;
  root.querySelectorAll('.wp-index button[data-week]').forEach(function(btn){
    btn.addEventListener('click', function(){ wpGoToWeek(btn.getAttribute('data-week')); });
  });
  root.querySelectorAll('.wp-pin .wp-week').forEach(wpRail);
  wpLockSetup();
  wpTrack();
  wpProgramInit(lang);
  wpVideos(root);
  wpPostClear(root);
  return true;
}

/* very long names: when a name + type block runs down into the date row, move the
   date and entry rows (and the field's bottom edge) down by the overlap, in cqw so it scales */
function wpPostFit(root){
  root.querySelectorAll('.wp-post__lower').forEach(function(low){
    low.style.removeProperty('--wp-push');
    var w = low.clientWidth, top = low.getBoundingClientRect().top, heads = 0, rows = Infinity;
    if (!w) return;
    low.querySelectorAll('.wp-post__head').forEach(function(h){ heads = Math.max(heads, h.getBoundingClientRect().bottom - top); });
    low.querySelectorAll('.wp-post__ar-date, .wp-post__en-date').forEach(function(d){ rows = Math.min(rows, d.getBoundingClientRect().top - top); });
    var over = heads + w * .01 - rows;
    if (over > 0) low.style.setProperty('--wp-push', (over / w * 100).toFixed(2) + 'cqw');
  });
}

/* keep the rain off the words: hide any drop that touches a text block (longer
   titles and time ranges run past the printed template's free spots) */
function wpPostClear(root){
  wpPostFit(root);
  root.querySelectorAll('.wp-post__lower').forEach(function(low){
    var boxes = [];
    low.querySelectorAll('.wp-post__t').forEach(function(t){
      var r = document.createRange(); r.selectNodeContents(t);
      Array.prototype.forEach.call(r.getClientRects(), function(b){ if (b.width && b.height) boxes.push(b); });
    });
    var pad = low.clientWidth * .008;
    low.querySelectorAll('.wp-post__rain i').forEach(function(i){
      var d = i.getBoundingClientRect(), hit = boxes.some(function(b){
        return d.left < b.right + pad && d.right > b.left - pad && d.top < b.bottom + pad && d.bottom > b.top - pad;
      });
      i.classList.toggle('is-off', hit);
    });
  });
}

var wpVidObs = null;
function wpVideos(root){
  var vids = root.querySelectorAll('video.wp-post__media');
  if (!vids.length) return;
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (calm || !('IntersectionObserver' in window)){ vids.forEach(function(v){ if (calm){ v.removeAttribute('autoplay'); v.pause(); } }); return; }
  if (wpVidObs) wpVidObs.disconnect();
  wpVidObs = new IntersectionObserver(function(entries){
    entries.forEach(function(e){ var v = e.target; if (e.isIntersecting){ var p = v.play(); if (p && p.catch) p.catch(function(){}); } else v.pause(); });
  }, { threshold:0.2 });   /* no autoplay attribute: a video downloads only once it is on screen */
  vids.forEach(function(v){ v.muted = true; wpVidObs.observe(v); });
}

function wpWeekHtml(w, idx, lang, other, T){
  var tone = idx % 2 ? 'cobalt' : 'grey';
  var name = T.week + ' ' + wpWeekNo(w, lang), many = w.events.length > 1;
  var issue = (WP_PROGRAM.issues || {})[w.key], theme = issue && (issue.title[lang] || issue.title[other]), desc = issue && (issue.desc[lang] || issue.desc[other]);
  var themeLang = issue && (issue.title[lang] ? lang : other);
  return '<div class="wp-pin" data-tone="' + tone + '" data-week="' + w.key + '">' +
  '<section class="wp-week" data-tone="' + tone + '" id="wp-week-' + w.key + '" aria-labelledby="wp-wl-' + w.key + '">' +
    '<header class="wp-week__label">' +
      (w.isNow ? '<p class="wp-week__now">' + T.now + '</p>' : '') +
      '<h3 class="wp-week__date" id="wp-wl-' + w.key + '">' + name + '</h3>' +
      '<p class="wp-week__range">' + wpWeekRange(w.monday, lang) + '</p>' +
      '<p class="wp-week__alt" lang="' + other + '">' + WP_T[other].week + ' ' + wpWeekNo(w, other) + '</p>' +
      (theme ? '<p class="wp-week__theme" lang="' + themeLang + '">' + wpEsc(theme) + '</p>' : '') +
      (desc ? '<p class="wp-week__desc" lang="' + themeLang + '">' + wpEsc(desc) + '</p>' : '') +
      '<p class="wp-week__count">' + T.events(w.events.length) + '</p>' +
      (many ? '<div class="wp-rail-nav" hidden>' +
        '<button type="button" class="wp-rail-nav__btn wp-rail-nav__btn--prev" aria-controls="wp-rail-' + w.key + '" aria-label="' + T.prev + ', ' + name + '">' + WP_ARROW + '</button>' +
        '<button type="button" class="wp-rail-nav__btn wp-rail-nav__btn--next" aria-controls="wp-rail-' + w.key + '" aria-label="' + T.next + ', ' + name + '">' + WP_ARROW + '</button>' +
      '</div>' : '') +
      '<div class="wp-week__progress" aria-hidden="true"><i></i></div>' +
      wpDrops(w.key, 3, 1) +
    '</header>' +
    '<div class="wp-week__body"><div class="wp-rail-wrap"><ul class="wp-rail" id="wp-rail-' + w.key + '"' + (many ? ' tabindex="0" aria-label="' + name + ', ' + T.events(w.events.length) + '"' : '') + '>' +
      w.events.map(function(ev){ return '<li class="wp-rail__item" data-last-day="' + wpEsc((ev.endDateTime || ev.startDateTime).slice(0, 10)) + '">' + wpCard(ev, tone, lang) + '</li>'; }).join('') +
    '</ul></div></div>' +
  '</section></div>';
}

/* ---------------------------------------------------------------
   Scroll-lock per week (same idea as the weekly programme): on wide,
   hover-capable screens each week pins under the sticky index and
   vertical scrolling drives that week's row sideways; after its last
   card the row releases and the page carries on down to the next week.
   Rows that already fit stay static. Narrow / touch / reduced-motion:
   plain native swipe rows, no lock.
   --------------------------------------------------------------- */
var WP_LOCK_MQ = '(min-width:900px) and (hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)';
var wpPins = [], wpRAF = null, wpBound = false;
function wpLockOn(){ return window.matchMedia(WP_LOCK_MQ).matches; }

/* how far (px from the rail's start) the current week's row should sit so it opens on today's
   events (Bethlehem time): the first card still running today or later. 0 for every other week. */
function wpTodayOffset(pin, rail){
  if (pin.getAttribute('data-week') !== wpState.now) return 0;
  var items = rail.querySelectorAll('.wp-rail__item'), today = wcToday(), hit = null;
  for (var i = 0; i < items.length; i++){ if (items[i].getAttribute('data-last-day') >= today){ hit = items[i]; break; } }
  if (!hit || hit === items[0]) return 0;
  var a = items[0].getBoundingClientRect(), b = hit.getBoundingClientRect();
  var off = getComputedStyle(rail).direction === 'rtl' ? a.right - b.right : b.left - a.left;
  return Math.max(0, Math.min(rail.scrollWidth - rail.clientWidth, Math.round(off)));
}

function wpLockSetup(){
  var root = document.getElementById('winter-program');
  if (root) wpPostClear(root);
  wpPins = [];
  var lock = wpLockOn();
  root.classList.toggle('wp-lockable', lock);
  var stageH = Math.max(420, window.innerHeight - WP_STICK);
  root.style.setProperty('--wp-stick', WP_STICK + 'px');
  root.style.setProperty('--wp-stage', stageH + 'px');
  root.querySelectorAll('.wp-pin').forEach(function(pin){
    var rail = pin.querySelector('.wp-rail'), wasLocked = rail.classList.contains('wp-locked');
    pin.classList.remove('wp-lock'); pin.style.height = '';
    rail.classList.remove('wp-locked');
    var rtl = getComputedStyle(rail).direction === 'rtl', sign = rtl ? -1 : 1;
    /* swipe rows: open on today's events once, then leave the row where the visitor puts it
       (mobile browsers fire resize as the address bar slides) */
    if (!lock){
      if ((!rail.wpAimed || wasLocked) && rail.clientWidth){ rail.scrollLeft = 0; rail.scrollLeft = sign * wpTodayOffset(pin, rail); rail.wpAimed = true; }
      return;
    }
    rail.scrollLeft = 0;
    var max = rail.scrollWidth - rail.clientWidth;
    if (max < 24) return;                                              // fits: stays a static row
    var base = wpTodayOffset(pin, rail);                               // current week starts on today's card
    if (max - base < 24){ rail.scrollLeft = sign * base; return; }     // the rest fits: no lock needed
    pin.classList.add('wp-lock'); rail.classList.add('wp-locked');
    pin.style.height = (stageH + max - base) + 'px';
    rail.scrollLeft = sign * base;
    wpPins.push({ pin: pin, rail: rail, max: max, base: base, cur: base, rtl: rtl, bar: pin.querySelector('.wp-week__progress i') });
  });
  if (!wpBound){
    wpBound = true;
    window.addEventListener('scroll', wpTrack, { passive:true });
    var rz; window.addEventListener('resize', function(){ clearTimeout(rz); rz = setTimeout(function(){ if (wpState.weeks.length){ wpLockSetup(); wpTrack(); } }, 150); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function(){ if (wpState.weeks.length){ wpLockSetup(); wpTrack(); } });
    window.addEventListener('load', function(){ if (wpState.weeks.length){ wpLockSetup(); wpTrack(); } });
  }
}

/* progress of a locked pin: 0 until its top reaches the sticky line, 1 after `max - base` px of scrolling */
function wpProgress(L){ var top = L.pin.getBoundingClientRect().top; return Math.max(0, Math.min(1, (WP_STICK - top) / (L.max - L.base))); }

function wpTrack(){
  if (wpRAF) return;
  wpRAF = requestAnimationFrame(wpFrame);
}
function wpFrame(){
  wpRAF = null;
  var busy = false;
  wpPins.forEach(function(L){
    var target = L.base + wpProgress(L) * (L.max - L.base);
    if (Math.abs(target - L.cur) < .6) L.cur = target;
    else { L.cur += (target - L.cur) * .22; busy = true; }               // eased follow: no card is ever skipped
    L.rail.scrollLeft = (L.rtl ? -1 : 1) * L.cur;
    if (L.bar) L.bar.style.transform = 'scaleX(' + (L.max ? (L.cur / L.max) : 0).toFixed(4) + ')';
  });
  wpMarkActive();
  if (busy) wpTrack();
}

/* which week is on stage → highlight its chip */
function wpMarkActive(){
  var line = WP_STICK + 2, cur = null, pins = document.querySelectorAll('#winter-program .wp-pin');
  for (var i = 0; i < pins.length; i++){
    var r = pins[i].getBoundingClientRect();
    if (r.top <= line + window.innerHeight * .35) cur = pins[i].getAttribute('data-week');
  }
  if (!cur) cur = wpState.weeks.length ? wpState.weeks[0].key : null;
  var chips = document.querySelectorAll('#winter-program .wp-index__chips button');
  var have = document.querySelector('#winter-program .wp-index__chips button[aria-current]');
  if (!cur || (cur === wpState.active && have)) return;
  wpState.active = cur;
  chips.forEach(function(btn){
    var on = btn.getAttribute('data-week') === cur;
    if (on) btn.setAttribute('aria-current', 'true'); else btn.removeAttribute('aria-current');
  });
  var chip = document.querySelector('#winter-program .wp-index__chips button[aria-current]');
  if (chip){ var ul = chip.parentNode.parentNode; ul.scrollLeft = chip.parentNode.offsetLeft - ul.clientWidth / 2 + chip.clientWidth / 2; }
}

function wpGoToWeek(key){
  var pin = document.querySelector('#winter-program .wp-pin[data-week="' + key + '"]');
  if (!pin) return;
  var y = pin.getBoundingClientRect().top + window.pageYOffset - WP_STICK + 1;
  window.scrollTo({ top: Math.max(0, y), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

/* ---------------------------------------------------------------
   Full programme: while a Winter Program is on, the normal programme
   (filters + timeline + archive) sits behind a button and wipes open
   left → right (right → left in Arabic). BRING BACK AFTER THE WINTER:
   end the season program in Sanity (or remove the `wc-winter-on` logic).
   --------------------------------------------------------------- */
var wpProg = { open:false, lastBtn:null };
function wpProgramInit(lang){
  var T = WP_T[lang];
  var head = document.getElementById('programme'), tl = document.getElementById('timeline');
  var host = document.getElementById('wp-program');
  if (!host){
    if (!head || !tl) return;
    host = document.createElement('section');
    host.id = 'wp-program'; host.className = 'wp-program'; host.hidden = true; host.tabIndex = -1;
    host.innerHTML = '<div class="wp-program__bar"><span class="wp-program__title"></span><button type="button" class="wp-program__close"></button></div><div class="wp-program__body"></div><div class="wp-program__foot"><button type="button" class="wp-program__close"></button></div>';
    document.getElementById('winter-program').after(host);
    host.querySelector('.wp-program__body').append(head, tl);
    host.addEventListener('click', function(e){ if (e.target.closest('.wp-program__close')) wpProgramToggle(false); });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && wpProg.open) wpProgramToggle(false); });
    document.addEventListener('click', function(e){
      var a = e.target.closest && e.target.closest('a[href="#programme"]');
      if (a && document.body.classList.contains('wc-winter-on')){ e.preventDefault(); wpProgramToggle(true); }
    });
  }
  document.body.classList.add('wc-winter-on');
  host.setAttribute('aria-label', T.fullTitle);
  host.querySelector('.wp-program__title').textContent = T.fullTitle;
  host.querySelectorAll('.wp-program__close').forEach(function(b){ b.textContent = T.close; });
  document.querySelectorAll('#winter-program .wp-open-program').forEach(function(b){
    b.addEventListener('click', function(){ wpProg.lastBtn = b; wpProgramToggle(!wpProg.open); });
    b.setAttribute('aria-expanded', wpProg.open ? 'true' : 'false');
  });
}
function wpProgramToggle(open){
  var host = document.getElementById('wp-program'); if (!host || open === wpProg.open) return;
  wpProg.open = open;
  document.querySelectorAll('#winter-program .wp-open-program').forEach(function(b){ b.setAttribute('aria-expanded', open ? 'true' : 'false'); });
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (open){
    host.hidden = false; host.classList.remove('is-closing'); host.classList.add('is-open');
    window.dispatchEvent(new Event('resize'));                         // the timeline measures itself once it has a size
    var y = host.getBoundingClientRect().top + window.pageYOffset - WP_TOPBAR;
    window.scrollTo({ top: Math.max(0, y), behavior: calm ? 'auto' : 'smooth' });
    setTimeout(function(){ try { host.focus({ preventScroll:true }); } catch(e){} }, calm ? 0 : 450);
  } else {
    var done = function(){ host.hidden = true; host.classList.remove('is-open', 'is-closing'); window.dispatchEvent(new Event('resize')); };
    if (calm) done(); else { host.classList.add('is-closing'); setTimeout(done, 560); }
    if (wpProg.lastBtn && wpProg.lastBtn.focus) wpProg.lastBtn.focus({ preventScroll:true });
  }
}

/* ---------------------------------------------------------------
   Rail behaviour (per week): prev/next buttons, mouse drag.
   Native scrolling does the rest (trackpad, shift+wheel, touch, arrow
   keys when the rail has focus). All maths is in physical left/right,
   so the same code serves LTR and RTL (where scrollLeft runs 0 … -max).
   --------------------------------------------------------------- */
var wpRailObserver = 'ResizeObserver' in window ? new ResizeObserver(function(entries){ entries.forEach(function(e){ if (e.target.wpSync) e.target.wpSync(); }); }) : null;
function wpRail(week){
  var rail = week.querySelector('.wp-rail'), nav = week.querySelector('.wp-rail-nav');
  if (!rail) return;
  var prev = nav && nav.querySelector('.wp-rail-nav__btn--prev'), next = nav && nav.querySelector('.wp-rail-nav__btn--next');
  function rtl(){ return getComputedStyle(rail).direction === 'rtl'; }
  function sync(){
    var max = rail.scrollWidth - rail.clientWidth, pos = Math.min(max, Math.abs(rail.scrollLeft));   // distance from the start edge
    var overflow = max > 2, moreBack = pos > 2, moreFwd = pos < max - 2;
    rail.classList.toggle('wp-is-scrollable', overflow);
    if (nav){ nav.hidden = !overflow; prev.disabled = !moreBack; next.disabled = !moreFwd; }
  }
  function step(dir){
    var item = rail.querySelector('.wp-rail__item'), gap = parseFloat(getComputedStyle(rail).columnGap) || 0;
    var dist = Math.max(item.getBoundingClientRect().width + gap, rail.clientWidth * .5);
    var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.scrollBy({ left: dir * (rtl() ? -1 : 1) * dist, behavior: calm ? 'auto' : 'smooth' });
  }
  if (nav){
    prev.addEventListener('click', function(){ step(-1); });
    next.addEventListener('click', function(){ step(1); });
  }
  rail.addEventListener('scroll', sync, { passive:true });

  /* mouse drag (touch and pen already pan natively) */
  var drag = null;
  rail.addEventListener('pointerdown', function(e){
    if (e.pointerType !== 'mouse' || e.button !== 0 || !rail.classList.contains('wp-is-scrollable')) return;
    drag = { x:e.clientX, left:rail.scrollLeft, moved:false, id:e.pointerId };
  });
  rail.addEventListener('pointermove', function(e){
    if (!drag) return;
    var dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 6){ drag.moved = true; rail.classList.add('wp-is-dragging'); rail.setPointerCapture(drag.id); }
    if (drag.moved) rail.scrollLeft = drag.left - dx;
  });
  function end(){
    if (!drag) return;
    var moved = drag.moved; drag = null;
    if (moved){
      rail.classList.remove('wp-is-dragging');                       // snap re-engages and settles on a card
      rail.addEventListener('click', function stop(ev){ ev.preventDefault(); ev.stopPropagation(); }, { capture:true, once:true });
      setTimeout(function(){ rail.dispatchEvent(new Event('wp-dragend')); }, 0);
    }
  }
  rail.addEventListener('pointerup', end);
  rail.addEventListener('pointercancel', end);

  rail.wpSync = sync;
  if (wpRailObserver) wpRailObserver.observe(rail);
  sync();
}


/* ---------------------------------------------------------------
   Sanity adapter: pick the current program, map its events, render,
   and re-render when the site's EN/AR toggle changes.
   input: { programs: raw seasonProgram docs (with eventIds), rawEvents: raw event docs, mapped: site's ALL list }
   --------------------------------------------------------------- */
var WC_TYPES = {
  Performance:{ en:'Live performance', ar:'عرض حي' }, Film:{ en:'Film', ar:'فيلم' }, Market:{ en:'Market', ar:'سوق' },
  Workshop:{ en:'Workshop', ar:'ورشة' }, Dinner:{ en:'Dinner', ar:'عشاء' }, Class:{ en:'Class', ar:'صف' },
  Reading:{ en:'Reading', ar:'قراءة' }, Opening:{ en:'Opening', ar:'افتتاح' }, Exhibition:{ en:'Exhibition', ar:'معرض' },
  Radio:{ en:'Radio', ar:'راديو' }, 'Open Studio':{ en:'Open studio', ar:'ستوديو مفتوح' }, Bar:{ en:'Bar', ar:'بار' }
};
var WC_MONTHS_EN = ['January','February','March','April','May','June','July','August','September','October','November','December'];
function wcOrd(n){ var s = ['th','st','nd','rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
/* wall-clock string in the venue's zone, so every visitor sees Bethlehem time */
function wcWall(dt, tz){
  if (!dt) return '';
  var d = new Date(dt); if (isNaN(d)) return '';
  var o = {};
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Asia/Hebron', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
      .formatToParts(d).forEach(function(x){ if (x.type !== 'literal') o[x.type] = x.value; });
  } catch (e) { return ''; }
  var out = o.year + '-' + o.month + '-' + o.day;
  return (o.hour === '00' && o.minute === '00') ? out : out + 'T' + o.hour + ':' + o.minute;   // midnight = no time given
}
function wcToday(){ return wcWall(new Date().toISOString(), 'Asia/Hebron').slice(0, 10); }
function wcPickProgram(programs){
  var today = wcToday();
  var live = (programs || []).filter(function(p){ return p && p.startDate && p.endDate && p.endDate >= today; });
  live.sort(function(a, b){ return a.startDate < b.startDate ? -1 : 1; });
  return live[0] || null;
}
function wcBuild(input){
  var prog = wcPickProgram(input.programs);
  if (!prog) return null;
  var byId = {}; (input.mapped || []).forEach(function(m){ byId[m.id] = m; });
  var rawBy = {}; (input.rawEvents || []).forEach(function(r){ rawBy[(r.slug && r.slug.current) || r._id] = r; });
  var events = [], skip = {}; (prog.excludedIds || []).forEach(function(id){ if (id) skip[id] = 1; });
  (input.rawEvents || []).forEach(function(raw){
    var id = (raw.slug && raw.slug.current) || raw._id, m = byId[id];
    if (skip[id]) return;
    var tz = (raw.timezone || '').trim();
    var start = wcWall(raw.startDateTime, tz); if (!start) return;
    if (start.slice(0, 10) < prog.startDate || start.slice(0, 10) > prog.endDate) return;       // membership = date range
    var titleEn = ((raw.title && raw.title.en) || '').replace(/^(Live Performance|Concert|Film Screening):\s*/i, ''), titleAr = (raw.title && raw.title.ar) || '';
    if (!titleEn && !titleAr) return;
    var t = WC_TYPES[raw.eventType] || (raw.eventType ? { en: raw.eventType, ar: '' } : null);
    var tix = raw.admissionType === 'ticketed' && (m && m.ticketsUrl || /tzkrti/i.test(raw.ticketsUrl || ''));
    events.push({
      id: id, url: 'event.html?id=' + encodeURIComponent(id),
      title: { en: titleEn || titleAr, ar: titleAr || titleEn }, has: { en: !!titleEn, ar: !!titleAr },
      eventType: t, startDateTime: start, endDateTime: wcWall(raw.endDateTime, tz) || null,
      post: wcPost(raw, titleEn, titleAr, t), color: raw.winterPostColor || null,
      cover: (m && m.cover) || null, video: wcVideo(raw), coverAlt: { en: titleEn, ar: titleAr },
      tickets: tix ? 'tzkrti' : null, ticketUrl: (raw.ticketsUrl || '').trim(),
      note: raw.admissionType === 'free' ? { en:'Free entry', ar:'الدخول مجاني' } : null
    });
  });
  if (!events.length) return null;
  var sd = wpParse(prog.startDate).date, ed = wpParse(prog.endDate).date;
  var first = events.reduce(function(a, e){ return e.startDateTime < a ? e.startDateTime : a; }, events[0].startDateTime).slice(0, 10);
  var heroLines = (prog.heroTitleAr || '').split('\n').map(function(x){ return x.trim(); }).filter(Boolean);
  var title = prog.title || {}, issues = {};
  (input.issues || []).forEach(function(i){
    if (!i || !i.weekStart || !(i.title && (i.title.en || i.title.ar))) return;
    issues[i.weekStart] = { title: { en:(i.title && i.title.en) || '', ar:(i.title && i.title.ar) || '' },
                            desc:  { en:(i.description && i.description.en) || '', ar:(i.description && i.description.ar) || '' } };
  });
  return { program: {
      issues: issues,
      name: { en: title.en || title.ar || '', ar: title.ar || title.en || '' },
      dates: {
        en: WC_MONTHS_EN[sd.getUTCMonth()] + ' ' + wcOrd(sd.getUTCDate()) + ' – ' + WC_MONTHS_EN[ed.getUTCMonth()] + ' ' + wcOrd(ed.getUTCDate()),
        ar: wpDigits(sd.getUTCDate(), 'ar') + ' ' + WP_MON.ar[sd.getUTCMonth()] + ' – ' + wpDigits(ed.getUTCDate(), 'ar') + ' ' + WP_MON.ar[ed.getUTCMonth()]
      },
      firstWeek: first,
      calli: heroLines.length ? heroLines : ['برنامج', 'مجلس العجب', 'في الشتاء']
    }, events: events };
}
/* What the post prints: a name and a line under it, per language. Studio's "Winter post"
   fields win; otherwise split "Type: Name" / "Name: Type" titles, then subtitle, then the type. */
var WC_GENERIC = /^(live performance|concert|film screening|screening|performance|workshop|reading|talk|dinner|market|class)$/i;
function wcPost(raw, titleEn, titleAr, type){
  var full = { en: ((raw.title && raw.title.en) || '').trim(), ar: ((raw.title && raw.title.ar) || '').trim() };
  var pn = raw.postName || {}, pt = raw.postType || {}, sub = raw.subtitle || {};
  var split = {}, swap = false;
  ['en', 'ar'].forEach(function(l){ var m = /^(.+?)\s*[:：]\s*(.+)$/.exec(full[l]); if (m) split[l] = [m[1], m[2]]; });
  if (split.en) swap = WC_GENERIC.test(split.en[0]);
  var out = { name:{}, type:{}, typed:{} };
  ['en', 'ar'].forEach(function(l){
    var name, line;
    if (split[l]){ name = swap ? split[l][1] : split[l][0]; line = swap ? split[l][0] : split[l][1]; }
    else { name = full[l]; line = ''; }
    if (!name) name = l === 'en' ? (titleEn || titleAr) : (titleAr || titleEn);
    out.typed[l] = !!(pn[l] && pn[l].trim());
    out.name[l] = out.typed[l] ? pn[l].trim() : name;
    out.type[l] = (pt[l] && pt[l].trim()) || (sub[l] && sub[l].trim()) || line || (type && type[l]) || '';
  });
  return out;
}
/* first video block in the event's content, same source as the old weekly featured cards */
function wcVideo(raw){
  var b = (raw.content || []).filter(function(c){ return c && (c._type || c.type) === 'contentVideo'; })[0];
  if (!b) return null;
  var r = (b.videoFile && b.videoFile.asset && b.videoFile.asset._ref) || '';
  if (r) return 'https://cdn.sanity.io/files/xdtj605l/production/' + r.replace(/^file-/, '').replace(/-([a-z0-9]+)$/, '.$1');
  return (b.externalUrl || '').trim() || null;
}
function wcLang(){ return document.documentElement.getAttribute('data-lang') === 'ar' ? 'ar' : 'en'; }
var wcData = null;
function wcPaint(){
  var sec = document.getElementById('winter-program');
  if (!sec) return;
  if (!wcData){ sec.hidden = true; return; }
  window.WCWinter.render(wcData.program, wcData.events, wcLang());
}

window.WCWinter = {
  boot: function(input){
    try { wcData = wcBuild(input); } catch (e) { wcData = null; if (window.console) console.warn('[WC] Winter program:', e); }
    wcPaint();
    if (!wcPaint.watching){
      wcPaint.watching = true;
      new MutationObserver(wcPaint).observe(document.documentElement, { attributes:true, attributeFilter:['data-lang'] });
    }
  },
  render: function(program, events, lang){
    WP_PROGRAM = program; WP_EVENTS = events;
    var sec = document.getElementById('winter-program');
    if (!sec) return false;
    var ok = wpRender(lang === 'ar' ? 'ar' : 'en') !== false;
    sec.hidden = !ok;
    if (ok){ wpLockSetup(); wpTrack(); }                                // measure again now the section is visible
    return ok;
  }
};
})();
