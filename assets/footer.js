// Shared site footer — single source of truth for the markup and the
// Sanity-driven bits (address/hours/maps/social links), included on every
// page via `<script src="/assets/footer.js"></script>` right after an empty
// `<footer class="foot" id="visit"></footer>` mount point.
//
// Previously this exact footer (markup + injection JS) was duplicated
// independently across index.html, event.html and artist.html — which is
// how editing the WhatsApp link in Sanity silently did nothing: the
// duplicated copies had drifted, and none of them actually read
// siteSettings.socialLinks. One module now owns all of it.
(function () {
  var PROJECT_ID = "xdtj605l";
  var DATASET = "production";
  var API_VERSION = "v2024-01-01";

  // Newsletter signup endpoint (api/news.mjs). Empty = the newsletter row is not shown.
  // For now it's switched on only on Vercel preview deployments (*.vercel.app) so the
  // flow can be tested; at go-live set NEWS_LIVE = true to show it on the real site.
  // Deliberately NOT daymov: daymov is a separate product.
  var NEWS_LIVE = false;
  var NEWS_API = (NEWS_LIVE || /\.vercel\.app$/.test(location.hostname)) ? "/api/news" : "";

  var FOOTER_HTML = `
  <div class="foot-news">
    <div class="foot-news-text">
      <div class="foot-col-head"><span class="en-only">Newsletter</span><span class="ar-only ar" dir="rtl">النشرة البريدية</span></div>
      <p><span class="en-only">News from the Wonder Cabinet, now and then.</span><span class="ar-only ar" dir="rtl">أخبار مجلس العجب، بين حين وآخر.</span></p>
    </div>
    <form class="foot-news-form" novalidate>
      <input type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
      <input type="email" name="email" autocomplete="email" inputmode="email" required aria-label="Email" placeholder="email@example.com" dir="ltr">
      <button type="submit"><span class="en-only">Subscribe</span><span class="ar-only ar">اشترك</span></button>
      <p class="foot-news-msg" role="status" aria-live="polite"></p>
    </form>
  </div>
  <button type="button" class="foot-toggle" aria-expanded="false" aria-controls="foot-cols">
    <span class="foot-toggle-info"><span class="en-only">Karkafeh Street, Bethlehem · 9:00 – 23:00</span><span class="ar-only ar" dir="rtl">شارع كركفة، بيت لحم · ٩:٠٠ – ٢٣:٠٠</span></span>
    <span class="foot-toggle-label"><span class="en-only">More</span><span class="ar-only ar">المزيد</span><i aria-hidden="true"></i></span>
  </button>
  <div class="foot-cols" id="foot-cols">
    <div class="foot-col">
      <div class="foot-col-head">The Wonder Cabinet</div>
      <div class="foot-col-body">
        <p id="footer-address">Karkafeh Street<br>Bethlehem, Palestine<br>(Next to Arij)</p>
        <p id="footer-hours">Every day<br>9:00 – 23:00</p>
        <a id="footer-maps" href="https://goo.gl/maps/9BhxnnrTfYZZVoMU9" target="_blank" rel="noopener">Google Maps →</a>
      </div>
    </div>
    <div class="foot-col">
      <div class="foot-col-head">Programme</div>
      <div class="foot-col-body">
        <a href="/#programme">Events</a>
        <a href="/projects">Projects</a>
        <a href="/bar">The Bar</a>
        <a href="/">Archive</a>
        <a href="/">Contribute</a>
        <a href="/">About</a>
      </div>
    </div>
    <div class="foot-col">
      <div class="foot-col-head">Follow</div>
      <div class="foot-col-body">
        <a id="footer-instagram" href="https://www.instagram.com/wonder.cabinet/" target="_blank" rel="noopener">Instagram</a>
        <a id="footer-facebook" href="https://www.facebook.com/wondercabinetbethlehem" target="_blank" rel="noopener">Facebook</a>
        <a id="footer-whatsapp" href="https://chat.whatsapp.com/I8ETsHie2Ye87kURhWnZY1" target="_blank" rel="noopener">WhatsApp</a>
      </div>
    </div>
    <div class="foot-col">
      <div class="foot-col-head">Contact</div>
      <div class="foot-col-body">
        <a href="mailto:office@wondercabinet.space">office@wondercabinet.space</a>
        <a href="https://wa.me/970569475909" target="_blank" rel="noopener">WhatsApp <bdi dir="ltr">+970 569 475 909</bdi></a>
        <a href="https://radioalhara.net" target="_blank" rel="noopener">Radio Alhara</a>
        <a href="/">Local Industries</a>
        <a href="https://www.aauanastas.com" target="_blank" rel="noopener">AAU Anastas</a>
      </div>
    </div>
  </div>
  <div class="foot-base">
    <span>© The Wonder Cabinet · Bethlehem, Palestine</span>
    <span><a href="/">مجلس العجب</a></span>
  </div>`;

  function mount() {
    var el = document.getElementById("visit");
    if (!el) return;
    el.innerHTML = FOOTER_HTML;
    if (!NEWS_API) { var nr = el.querySelector(".foot-news"); if (nr) nr.remove(); }
    var tg = el.querySelector(".foot-toggle");
    tg.addEventListener("click", function () {
      var open = el.classList.toggle("foot-open");
      tg.setAttribute("aria-expanded", open ? "true" : "false");
    });
    var form = el.querySelector(".foot-news-form");
    if (!form) return;
    var msg = form.querySelector(".foot-news-msg");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var ar = document.documentElement.getAttribute("data-lang") === "ar";
      var input = form.email, btn = form.querySelector("button");
      var say = function (en, arT, bad) { msg.textContent = ar ? arT : en; msg.classList.toggle("is-bad", !!bad); };
      if (!input.value.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.value.trim())) {
        say("Please enter a valid email.", "يرجى إدخال بريد إلكتروني صالح.", true); input.focus(); return;
      }
      btn.disabled = true; say("…", "…");
      fetch(NEWS_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ p_email: input.value.trim(), p_lang: ar ? "ar" : "en", p_source: location.pathname.slice(0, 60), website: form.website.value })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.ok) { say("Almost there: check your inbox to confirm.", "تبقّت خطوة واحدة: تحقّق من بريدك لتأكيد الاشتراك."); input.value = ""; form.classList.add("is-done"); }
        else say("Something went wrong. Please try again.", "حدث خطأ. يرجى المحاولة مرة أخرى.", true);
      }).catch(function () { say("Something went wrong. Please try again.", "حدث خطأ. يرجى المحاولة مرة أخرى.", true); })
        .then(function () { btn.disabled = false; });
    });
  }

  // Exposed so a page that's already fetching siteSettings for its own
  // reasons (e.g. index.html needs ogImage) can hand the same doc over
  // instead of triggering a second, redundant fetch.
  function injectSettings(settingsDoc) {
    if (!settingsDoc) return;
    var fAddr = document.getElementById("footer-address");
    var fHours = document.getElementById("footer-hours");
    var fMaps = document.getElementById("footer-maps");
    if (fAddr && settingsDoc.address && settingsDoc.address.en) {
      fAddr.innerHTML =
        '<span class="en-only">' + settingsDoc.address.en.replace(/\n/g, "<br>") + "</span>" +
        (settingsDoc.address.ar ? '<span class="ar-only ar" dir="rtl">' + settingsDoc.address.ar.replace(/\n/g, "<br>") + "</span>" : "");
    }
    if (fHours && settingsDoc.hours && settingsDoc.hours.en) {
      fHours.innerHTML =
        '<span class="en-only">' + settingsDoc.hours.en + "</span>" +
        (settingsDoc.hours.ar ? '<span class="ar-only ar" dir="rtl">' + settingsDoc.hours.ar + "</span>" : "");
    }
    if (fMaps && settingsDoc.mapsUrl) fMaps.href = settingsDoc.mapsUrl;

    var socialByLabel = {};
    (settingsDoc.socialLinks || []).forEach(function (l) {
      if (l && l.label && l.url) socialByLabel[l.label.trim().toLowerCase()] = l.url;
    });
    var fIg = document.getElementById("footer-instagram");
    var fFb = document.getElementById("footer-facebook");
    var fWa = document.getElementById("footer-whatsapp");
    if (fIg && socialByLabel["instagram"]) fIg.href = socialByLabel["instagram"];
    if (fFb && socialByLabel["facebook"]) fFb.href = socialByLabel["facebook"];
    if (fWa && socialByLabel["whatsapp"]) fWa.href = socialByLabel["whatsapp"];
  }

  function fetchSettings() {
    var query = '*[_type == "siteSettings"][0]{ address, hours, mapsUrl, socialLinks }';
    var url = `https://${PROJECT_ID}.api.sanity.io/${API_VERSION}/data/query/${DATASET}?query=${encodeURIComponent(query)}`;
    return fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (j) { return j.result; });
  }

  mount();
  fetchSettings()
    .then(injectSettings)
    .catch(function (err) { console.warn("[WC] footer settings fetch failed", err); });

  window.WCFooter = { injectSettings: injectSettings };
})();
