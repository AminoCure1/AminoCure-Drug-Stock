'use strict';
/* ===== Amino Cure — واجهة 2027 (سلوك) =====
   يُحمَّل بعد باقي الملفات. لا يعدّل منطق المخزون. */
(function () {
  if (window.__acMobile) return;
  window.__acMobile = true;

  const $ = function (s, r) { return (r || document).querySelector(s); };
  const $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function svg(p) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + p + '</svg>'; }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) { /* ignore */ } }

  const ICON = {
    home: '<path d="M3 11 12 3l9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    box: '<path d="M4 7 12 3l8 4-8 4-8-4Z"/><path d="M4 12l8 4 8-4"/><path d="M4 17l8 4 8-4"/>',
    move: '<path d="M7 7h13l-4-4"/><path d="M20 7l-4 4"/><path d="M17 17H4l4 4"/><path d="M4 17l4-4"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
    scan: '<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M7 8v8M11 8v8M15 8v8M18 8v8"/>',
    gear: '<path d="M4 6h9"/><path d="M17 6h3"/><path d="M4 12h3"/><path d="M11 12h9"/><path d="M4 18h11"/><path d="M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14Z"/><path d="M8 7h8"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>'
  };

  const QA_ICON = {
    'add-product': '<path d="M12 5v14M5 12h14"/>',
    'in': '<path d="M12 4v12"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/>',
    'out': '<path d="M12 20V8"/><path d="m7 13 5-5 5 5"/><path d="M5 4h14"/>',
    'start-stocktake': '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="m9 10 2 2 4-4"/><path d="M9 16h6"/>'
  };

  /* غيّر التبويبات من هنا: [الصفحة، الاسم، الأيقونة] — الترتيب من اليمين لليسار */
  const TABS = [
    ['dashboard', 'الرئيسية', 'home'],
    ['inventory', 'المخزون', 'box'],
    ['scan'],
    ['movements', 'الحركات', 'move'],
    ['more', 'المزيد']
  ];

  /* ---------- الشريط السفلي ---------- */
  function buildTabbar() {
    if ($('#m-tabbar')) return;
    const nav = document.createElement('nav');
    nav.id = 'm-tabbar';
    nav.className = 'm-tabbar noprint';
    nav.setAttribute('aria-label', 'التنقل السريع');
    nav.innerHTML = TABS.map(function (t) {
      if (t[0] === 'scan') {
        return '<button class="m-tab m-tab-scan" type="button" data-m-scan aria-label="مسح باركود">' +
          '<span class="m-scan-btn">' + svg(ICON.scan) + '</span></button>';
      }
      if (t[0] === 'more') {
        return '<button class="m-tab" type="button" data-m-more data-tab="more">' +
          svg(ICON.more) + '<span>' + t[1] + '</span></button>';
      }
      return '<button class="m-tab" type="button" data-page="' + t[0] + '" data-tab="' + t[0] + '">' +
        svg(ICON[t[2]]) + '<span>' + t[1] + '</span></button>';
    }).join('');
    document.body.appendChild(nav);
  }

  function sync(page) {
    const v = page || (window.APP && APP.view) || 'dashboard';
    document.body.dataset.view = v;
    let hit = false;
    $$('.m-tab[data-tab]').forEach(function (b) {
      const on = b.dataset.tab === v;
      b.classList.toggle('active', on);
      if (on) hit = true;
    });
    const more = $('.m-tab[data-tab="more"]');
    if (more) more.classList.toggle('active', !hit);
    if (v === 'guide') {
      setTimeout(function () {
        const h = $('#pageHeading');
        if (h) h.textContent = 'دليل الاستخدام';
      }, 0);
    }
  }

  /* ---------- الترويسة ---------- */
  function buildHeader() {
    const top = $('.topbar');
    if (!top || $('#m-top-right')) return;
    const w = document.createElement('div');
    w.id = 'm-top-right';
    w.innerHTML = '<span class="m-offline">بدون إنترنت</span>' +
      '<button class="m-icon-btn" type="button" data-page="settings" aria-label="الإعدادات">' +
      svg(ICON.gear) + '</button>';
    top.appendChild(w);
  }

  function netState() {
    document.body.classList.toggle('m-is-offline', !navigator.onLine);
  }

  /* ---------- شريط التنبيه ---------- */
  function buildBanner() {
    const b = $('.demo-banner');
    if (!b || $('.m-banner-x', b)) return;
    let off = false;
    try { off = localStorage.getItem('ac-banner-off') === '1'; } catch (e) { /* ignore */ }
    document.body.classList.toggle('m-banner-off', off);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'm-banner-x';
    x.setAttribute('aria-label', 'إخفاء');
    x.innerHTML = svg(ICON.x);
    x.addEventListener('click', function () {
      try { localStorage.setItem('ac-banner-off', '1'); } catch (e) { /* ignore */ }
      document.body.classList.add('m-banner-off');
    });
    b.appendChild(x);
  }

  /* ---------- الرئيسية: بطاقة ترحيب + تسجيل سريع ---------- */
  function buildHero() {
    const d = $('#page-dashboard');
    if (!d || $('.ac-hero', d)) return;
    const orbit = $('.profile-orbit', d), wr = $('.welcome-row', d);
    if (!orbit || !wr) return;
    const h = document.createElement('div');
    h.className = 'ac-hero';
    orbit.parentNode.insertBefore(h, orbit);
    h.appendChild(orbit);
    h.appendChild(wr);
  }

  function arrangeDash() {
    buildHero();
    const qa = $('#page-dashboard .qa-panel');
    const g = $('#page-dashboard .stats-grid');
    if (qa && g && !qa.dataset.moved) {
      g.parentNode.insertBefore(qa, g);
      qa.dataset.moved = '1';
    }
    $$('#page-dashboard .qa-panel [data-act]').forEach(function (b) {
      if ($('svg', b)) return;
      const k = b.dataset.act === 'new-move' ? b.dataset.type : b.dataset.act;
      if (QA_ICON[k]) b.insertAdjacentHTML('afterbegin', svg(QA_ICON[k]));
    });
  }

  /* توهّج البطاقات عندما يوجد تنبيه فعلي */
  function decorate() {
    $$('#page-dashboard .stat-card').forEach(function (c) {
      const n = $('strong', c);
      const alertCard = /\bstat-(low|expired|near-card)\b/.test(c.className);
      c.classList.toggle('hot', !!(alertCard && n && Number(n.textContent) > 0));
    });
  }

  function hookRender() {
    if (!window.APP || !APP.render || APP.render.__m) return;
    const r = APP.render;
    const w = function () {
      const out = r.apply(this, arguments);
      try { decorate(); } catch (e) { /* ignore */ }
      return out;
    };
    w.__m = true;
    APP.render = w;
  }

  function fixGuideIcon() {
    const ic = $('.nav-link[data-page="guide"] .nav-icon');
    if (ic) {
      ic.className = 'nav-icon ac-icon';
      ic.innerHTML = svg(ICON.book);
    }
  }

  /* ---------- زر الرجوع في الجهاز يغلق النافذة أولاً ---------- */
  function watchModal() {
    const modal = $('#modal');
    if (!modal) return;
    let pushed = false, ignore = false;

    new MutationObserver(function () {
      const open = !modal.hidden;
      if (open && !pushed) {
        try { history.pushState({ acModal: 1 }, ''); pushed = true; } catch (e) { /* ignore */ }
      } else if (!open && pushed) {
        pushed = false;
        if (history.state && history.state.acModal) {
          ignore = true;
          history.back();
        }
      }
    }).observe(modal, { attributes: true, attributeFilter: ['hidden'] });

    window.addEventListener('popstate', function () {
      if (ignore) { ignore = false; return; }
      if (pushed) {
        pushed = false;
        if (window.APP && APP.closeModal) APP.closeModal();
      }
    });
  }

  function watchSidebar() {
    const sb = $('#sidebar');
    if (!sb) return;
    new MutationObserver(function () {
      document.body.classList.toggle('m-menu', sb.classList.contains('open'));
    }).observe(sb, { attributes: true, attributeFilter: ['class'] });
  }

  /* ---------- لوحة الحساب داخل الإعدادات ---------- */
  function soundOn() {
    try { return localStorage.getItem('ac-sound') !== 'off'; } catch (e) { return true; }
  }

  function accountHTML() {
    const E = (window.APP && APP.E) || function (s) { return s; };
    const chip = $('#ac-userbar .net-chip');
    const who = chip ? chip.textContent.replace('👤', '').trim() : '';
    const light = APP.getTheme && APP.getTheme() === 'light';
    const inst = $('#btn-install');
    let h = '<div class="panel m-acct"><h3>الحساب والتطبيق</h3>';
    if (who) h += '<p class="m-who">مسجّل الدخول: ' + E(who) + '</p>';
    h += '<button class="m-row" type="button" data-m="theme"><span>المظهر</span><small>' + (light ? 'فاتح' : 'داكن') + '</small></button>';
    h += '<button class="m-row" type="button" data-m="sound"><span>الصوت</span><small>' + (soundOn() ? 'مفعّل' : 'مكتوم') + '</small></button>';
    if ($('#ac-users')) h += '<button class="m-row" type="button" data-m="users"><span>إدارة المستخدمين</span></button>';
    if (inst && !inst.hidden) h += '<button class="m-row" type="button" data-m="install"><span>تثبيت التطبيق</span></button>';
    h += '<button class="m-row danger" type="button" data-m="logout"><span>تسجيل الخروج</span></button>';
    return h + '</div>';
  }

  function wrapSettings() {
    if (!window.APP || !APP.pages || !APP.pages.settings || APP.pages.settings.__m) return;
    const orig = APP.pages.settings;
    const w = function () { return accountHTML() + orig.apply(this, arguments); };
    w.__m = true;
    APP.pages.settings = w;
  }

  function setVal(key, text) {
    const el = $('[data-m="' + key + '"] small');
    if (el) el.textContent = text;
  }

  function account(a) {
    if (a === 'theme') {
      const n = APP.getTheme() === 'light' ? 'dark' : 'light';
      APP.setTheme(n);
      setVal('theme', n === 'light' ? 'فاتح' : 'داكن');
    } else if (a === 'sound') {
      const b = $('#btn-sound2');
      if (b) b.click();
      setVal('sound', soundOn() ? 'مفعّل' : 'مكتوم');
    } else if (a === 'users') {
      const b = $('#ac-users'); if (b) b.click();
    } else if (a === 'logout') {
      const b = $('#ac-out'); if (b) b.click();
    } else if (a === 'install') {
      const b = $('#btn-install'); if (b) b.click();
    }
  }

  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-m-scan]')) {
      e.stopPropagation(); buzz();
      if (window.APP && APP.scanCamera) APP.scanCamera();
      return;
    }
    if (e.target.closest('[data-m-more]')) {
      e.stopPropagation(); buzz();
      const t = $('#menuToggle');
      if (t) t.click();
      return;
    }
    const act = e.target.closest('[data-m]');
    if (act) { account(act.dataset.m); return; }
    if (e.target.closest('.m-tab[data-page]')) buzz();
  }, true);

  /* ---------- التشغيل ---------- */
  function init() {
    buildTabbar();
    buildHeader();
    buildBanner();
    arrangeDash();
    fixGuideIcon();
    watchModal();
    watchSidebar();
    wrapSettings();
    hookRender();
    netState();
    window.addEventListener('online', netState);
    window.addEventListener('offline', netState);

    const prev = APP.onShow;
    APP.onShow = function (p) {
      if (prev) prev.apply(this, arguments);
      sync(p);
    };
    sync(APP.view);
    decorate();
  }

  let tries = 0;
  const iv = setInterval(function () {
    tries++;
    if (window.APP && APP.pages) wrapSettings();
    const ready = $('.topbar') && $('.qa-panel') && $('#sidebar .navigation') &&
      $('#modal') && $('#menuToggle') && window.APP && APP.setTheme;
    if (ready) { clearInterval(iv); init(); }
    else if (tries > 150) clearInterval(iv);
  }, 100);
})();
