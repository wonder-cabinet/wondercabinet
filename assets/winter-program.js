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
       tix:'Tickets on Tzkrti', now:'This week', jump:'Jump to a week', and:' & ', prev:'Previous events', next:'More events',
       sample:'Sample placement · dates pending' },
  ar:{ week:'الأسبوع', weeks:'الأسابيع', events:function(n){ return n === 1 ? 'فعالية واحدة' : n === 2 ? 'فعاليتان' : wpDigits(n,'ar') + (n > 10 ? ' فعالية' : ' فعاليات'); },
       tix:'التذاكر متاحة عبر تذكرتي', now:'هذا الأسبوع', jump:'انتقل إلى أسبوع', and:' و ', prev:'الفعاليات السابقة', next:'فعاليات أخرى',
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
function wpCard(ev, tone, lang){
  var media;
  if (ev.cover){
    media = '<figure class="wp-card__media"><img src="' + wpEsc(ev.cover) + '" alt="' + wpEsc((ev.coverAlt && ev.coverAlt[lang]) || '') + '" loading="lazy" decoding="async" draggable="false"></figure>';
  } else {
    var len = ev.title.ar.length, size = len > 26 ? 'l' : len > 15 ? 'm' : 's';
    media =
      '<div class="wp-card__media wp-card__media--empty" data-tone="' + wpInverse(tone) + '" aria-hidden="true">' +
        '<div class="wp-mini__strip"><p style="margin:0" lang="en"><span>The Wonder Cabinet</span><span>' + wpEsc(WP_PROGRAM.name.en) + '</span></p>' +
        '<p style="margin:0" lang="ar"><span>مجلس العجب</span><span>' + wpEsc(WP_PROGRAM.name.ar) + '</span></p></div>' +
        '<div class="wp-mini__field"><div class="wp-rain"></div><p class="wp-mini__title" data-len="' + size + '"><span class="wp-calli" lang="ar"><span>' + wpLines(ev.title.ar) + '</span></span></p></div>' +
      '</div>';
  }
  function block(l){
    var has = ev.has || { en:true, ar:true };
    if (!has[l] && l !== lang) return '';
    if (has[l] && l !== lang && !has[lang]) return '';              // primary already shows this language's text                       // no text in this language: show only the other block
    var src = has[l] ? l : (l === lang ? (lang === 'en' ? 'ar' : 'en') : l);
    var cls = l === lang ? 'wp-is-primary' : 'wp-is-secondary';
    var title = l === lang
      ? '<h4 class="wp-card__title"><a href="' + wpEsc(ev.url) + '" draggable="false">' + wpLines(ev.title[src]) + '</a></h4>'
      : '<p class="wp-card__title">' + wpLines(ev.title[src]) + '</p>';
    var type = ev.eventType && (ev.eventType[src] || ev.eventType.en);
    return '<div class="wp-card__block ' + cls + '" lang="' + src + '">' + title +
      (type ? '<p class="wp-card__type">' + wpEsc(type) + '</p>' : '') + '</div>';
  }
  function when(l){
    var cls = l === lang ? 'wp-is-primary' : 'wp-is-secondary';
    var t = wpTime(ev, l);
    var html = '<p class="wp-card__when"><time datetime="' + wpEsc(ev.startDateTime) + '"><span>' + wpDate(ev, l) + '</span>' +
               (t ? '<span>' + t + '</span>' : '') + '</time></p>';
    if (ev.note) html += '<p class="wp-card__tix">' + wpEsc(ev.note[l]) + '</p>';
    if (ev.tickets === 'tzkrti'){
      html += '<p class="wp-card__tix">' + (ev.ticketUrl ? '<a href="' + wpEsc(ev.ticketUrl) + '" rel="noopener">' + WP_T[l].tix + '</a>' : WP_T[l].tix) + '</p>';
    }
    return '<div class="wp-card__block wp-card__block--when ' + cls + '" lang="' + l + '">' + html + '</div>';
  }
  var list = ev.details && ev.details.length
    ? '<ul class="wp-card__list" lang="en">' + ev.details.map(function(d){ return '<li>' + wpEsc(d) + '</li>'; }).join('') + '</ul>' : '';
  return '<article class="wp-card" id="' + wpEsc(ev.id) + '">' + media +
    '<div class="wp-card__body"><div class="wp-card__grid">' +
      '<div class="wp-card__top">' + wpDrops(ev.id + 'a', 7, .5) + WP_BADGE + '</div>' +
      block('en') + block('ar') + list +
      '<div class="wp-card__mid">' + wpDrops(ev.id + 'b', 9, .34) + '</div>' +
      when('en') + when('ar') +
    '</div></div></article>';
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
function wpRender(lang){
  var other = lang === 'en' ? 'ar' : 'en', T = WP_T[lang], weeks = wpGroupByWeek(WP_EVENTS);
  if (!weeks.length) return false;
  var lineup = function(l){ return '<ul class="wp-strip__lineup" lang="' + l + '">' + wpUnique(WP_EVENTS, l).map(function(t){ return '<li>' + wpEsc(t) + '</li>'; }).join('') + '</ul>'; };

  var today = wcToday(), active = null;
  weeks.forEach(function(w){
    w.isNow = w.key <= today && today <= wpSunday(w.monday);
    if (!active && w.isNow) active = w.key;
  });
  if (!active) weeks.some(function(w){ if (wpSunday(w.monday) >= today){ active = w.key; return true; } });
  if (!active) active = weeks[weeks.length - 1].key;
  if (wpState.lang === lang && wpState.active && weeks.some(function(w){ return w.key === wpState.active; })) active = wpState.active;   // keep the chosen week across a language switch
  wpState = { lang: lang, weeks: weeks, active: active };

  var jump = weeks.map(function(w){
    return '<li><button type="button" data-week="' + w.key + '" aria-label="' + T.week + ' ' + wpWeekNo(w, lang) + ', ' + wpWeekRange(w.monday, lang) + '">' + wpWeekNo(w, lang) + '</button></li>';
  }).join('');

  var html =
  '<header class="wp-hero"><div class="wp-hero__field" data-tone="cobalt">' +
    '<div class="wp-strip">' +
      '<p class="wp-strip__meta" lang="en">The Wonder Cabinet<br>' + wpEsc(WP_PROGRAM.name.en) + '<br>' + wpEsc(WP_PROGRAM.dates.en) + '</p>' +
      lineup('en') + lineup('ar') +
      '<p class="wp-strip__logo">' + WP_BADGE + '<span><span lang="en">Wonder Cabinet</span><span lang="ar">مجلس العجب</span></span></p>' +
    '</div>' +
    '<div class="wp-hero__meta">' +
      '<div><p class="wp-hero__name"' + (lang === 'ar' ? ' lang="ar"' : '') + '>' + WP_PROGRAM.name[lang] + '</p>' +
      '<p class="wp-hero__dates"' + (lang === 'ar' ? ' lang="ar"' : '') + '>' + WP_PROGRAM.dates[lang] + '</p></div>' +
      '<nav class="wp-jumpnav" aria-label="' + T.jump + '"><span class="wp-jump__label" aria-hidden="true">' + T.weeks + '</span><ul class="wp-jump">' + jump + '</ul></nav>' +
    '</div>' +
    '<h2 class="wp-hero__title" id="wp-title"><span class="wp-rain" aria-hidden="true"></span>' +
      '<span class="wp-calli" lang="ar">' + WP_PROGRAM.calli.map(function(s){ return '<span>' + s + '</span>'; }).join(' ') + '</span>' +
      (lang === 'en' ? '<span class="wp-sr" lang="en">The Wonder Cabinet ' + wpEsc(WP_PROGRAM.name.en) + '</span>' : '') +
    '</h2>' +
  '</div></header>';

  html += '<div class="wp-slot" id="wp-slot"></div>';

  var root = document.getElementById('winter-program');
  root.lang = lang; root.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.getElementById('wp-root').innerHTML = html;
  root.querySelectorAll('.wp-jump button').forEach(function(btn){
    btn.addEventListener('click', function(){ wpShowWeek(btn.getAttribute('data-week'), true); });
  });
  wpShowWeek(active, false);
}

var wpState = { lang:null, weeks:[], active:null };
function wpSunday(mon){ var d = new Date(mon.getTime()); d.setUTCDate(d.getUTCDate() + 6); return d.toISOString().slice(0, 10); }

/* One week at a time, navigated with the chips, the prev/next buttons, or the keyboard. */
function wpShowWeek(key, scroll){
  var lang = wpState.lang, other = lang === 'en' ? 'ar' : 'en', T = WP_T[lang], weeks = wpState.weeks;
  var idx = -1; weeks.forEach(function(w, i){ if (w.key === key) idx = i; });
  if (idx < 0) return;
  wpState.active = key;
  var w = weeks[idx], prevW = weeks[idx - 1], nextW = weeks[idx + 1];
  var tone = idx % 2 ? 'cobalt' : 'grey';
  var name = T.week + ' ' + wpWeekNo(w, lang), many = w.events.length > 1;
  var issue = (WP_PROGRAM.issues || {})[w.key], theme = issue && (issue.title[lang] || issue.title[other]), desc = issue && (issue.desc[lang] || issue.desc[other]);
  var themeLang = issue && (issue.title[lang] ? lang : other);
  function stepBtn(target, dir){
    if (!target) return '<button type="button" disabled aria-hidden="true">' + (dir < 0 ? '←' : '→') + '</button>';
    var lbl = T.week + ' ' + wpWeekNo(target, lang);
    return '<button type="button" data-week="' + target.key + '" aria-label="' + lbl + ', ' + wpWeekRange(target.monday, lang) + '">' +
      (dir < 0 ? '← ' + lbl : lbl + ' →') + '</button>';
  }
  var html =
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
      '<div class="wp-week-nav" role="group" aria-label="' + T.weeks + '">' + stepBtn(prevW, -1) + stepBtn(nextW, 1) + '</div>' +
      wpDrops(w.key, 3, 1) +
    '</header>' +
    '<div class="wp-week__body"><div class="wp-rail-wrap"><ul class="wp-rail" id="wp-rail-' + w.key + '"' + (many ? ' tabindex="0" aria-label="' + name + ', ' + T.events(w.events.length) + '"' : '') + '>' +
      w.events.map(function(ev){ return '<li class="wp-rail__item">' + wpCard(ev, tone, lang) + '</li>'; }).join('') +
    '</ul></div></div>' +
  '</section>';
  var slot = document.getElementById('wp-slot');
  slot.innerHTML = html;
  slot.querySelectorAll('.wp-week-nav button[data-week]').forEach(function(btn){
    btn.addEventListener('click', function(){ wpShowWeek(btn.getAttribute('data-week'), true); });
  });
  slot.querySelectorAll('.wp-week').forEach(wpRail);
  document.querySelectorAll('#winter-program .wp-jump button').forEach(function(btn){
    var on = btn.getAttribute('data-week') === key;
    if (on) btn.setAttribute('aria-current', 'true'); else btn.removeAttribute('aria-current');
  });
  if (scroll){
    var top = slot.getBoundingClientRect().top + window.pageYOffset - 54;
    window.scrollTo({ top: Math.max(0, top), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
}

/* ---------------------------------------------------------------
   Rail behaviour (per week): prev/next buttons, edge fades, mouse drag.
   Native scrolling does the rest (trackpad, shift+wheel, touch, arrow
   keys when the rail has focus). All maths is in physical left/right,
   so the same code serves LTR and RTL (where scrollLeft runs 0 … -max).
   --------------------------------------------------------------- */
var wpRailObserver = 'ResizeObserver' in window ? new ResizeObserver(function(entries){ entries.forEach(function(e){ if (e.target.wpSync) e.target.wpSync(); }); }) : null;
function wpRail(week){
  var rail = week.querySelector('.wp-rail'), wrap = week.querySelector('.wp-rail-wrap'), nav = week.querySelector('.wp-rail-nav');
  if (!rail) return;
  var prev = nav && nav.querySelector('.wp-rail-nav__btn--prev'), next = nav && nav.querySelector('.wp-rail-nav__btn--next');
  function rtl(){ return getComputedStyle(rail).direction === 'rtl'; }
  function sync(){
    var max = rail.scrollWidth - rail.clientWidth, pos = Math.min(max, Math.abs(rail.scrollLeft));   // distance from the start edge
    var overflow = max > 2, moreBack = pos > 2, moreFwd = pos < max - 2;
    rail.classList.toggle('wp-is-scrollable', overflow);
    wrap.toggleAttribute('data-more-left',  overflow && (rtl() ? moreFwd : moreBack));
    wrap.toggleAttribute('data-more-right', overflow && (rtl() ? moreBack : moreFwd));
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
      cover: (m && m.cover) || null, coverAlt: { en: titleEn, ar: titleAr },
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
    return ok;
  }
};
})();
