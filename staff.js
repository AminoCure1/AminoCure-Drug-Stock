'use strict';
/* Amino Cure Drug Stock — حسابات الصيادلة والورديات (جهاز مشترك) */
(function () {
  if (window.STAFF) return;

  const ITER = 200000;
  const IDLE_MS = 10 * 60 * 1000;
  const MAX_FAILS = 5;
  const LOCK_MS = 60 * 1000;
  const ROLE_LABEL = { director: 'مدير', pharmacist: 'صيدلي' };
  const enc = new TextEncoder();

  let me = null;          // الجلسة الحالية، في الذاكرة فقط (إعادة تحميل الصفحة = تسجيل دخول)
  let lastAct = Date.now();
  let ov = null;

  window.STAFF = {
    current: function () { return me; },
    actor: function () { return me ? { by: me.name, byId: me.id } : null; }
  };

  /* ---------- أدوات ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function now() { return new Date().toISOString(); }
  function b64(buf) {
    const a = new Uint8Array(buf); let s = '';
    for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s);
  }
  function unb64(s) {
    const r = atob(s), a = new Uint8Array(r.length);
    for (let i = 0; i < r.length; i++) a[i] = r.charCodeAt(i);
    return a;
  }
  async function hashPass(pass, salt) {
    const key = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt, iterations: ITER, hash: 'SHA-256' }, key, 256);
    return b64(bits);
  }

  /* ---------- التخزين (خارج المزامنة السحابية) ---------- */
  function ro(store, fn) { return DB.tx([store], 'readonly', function (s) { return fn(s[store]); }, { silent: true }); }
  function rw(store, fn) { return DB.tx([store], 'readwrite', function (s) { return fn(s[store]); }, { silent: true }); }
  const allStaff = function () { return ro('staff', function (st) { return DB.req(st.getAll()); }); };
  const getStaff = function (id) { return ro('staff', function (st) { return DB.req(st.get(id)); }); };
  const saveStaff = function (r) { return rw('staff', function (st) { return DB.req(st.put(r)); }); };
  const allShifts = function () { return ro('shifts', function (st) { return DB.req(st.getAll()); }); };
  const getShift = function (id) { return ro('shifts', function (st) { return DB.req(st.get(id)); }); };
  const saveShift = function (r) { return rw('shifts', function (st) { return DB.req(st.put(r)); }); };

  /* ---------- الحسابات ---------- */
  async function createStaff(name, username, pass, role) {
    name = String(name || '').trim();
    username = String(username || '').trim().toLowerCase();
    if (!name) throw new Error('الاسم مطلوب');
    if (!/^[a-z0-9._]{3,20}$/.test(username)) throw new Error('اسم المستخدم: حروف إنجليزية صغيرة وأرقام و . _ (من 3 إلى 20)');
    if (!/^\d{6}$/.test(pass)) throw new Error('كلمة السر 6 أرقام بالضبط');
    const all = await allStaff();
    if (all.some(function (x) { return x.username === username; })) throw new Error('اسم المستخدم مستخدم بالفعل');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const rec = {
      id: DB.uid('U'), name: name, username: username, role: role, active: true,
      salt: b64(salt), hash: await hashPass(pass, salt), iter: ITER,
      fails: 0, lockUntil: 0, createdAt: now()
    };
    await saveStaff(rec);
    return rec;
  }

  async function setPassword(id, pass) {
    if (!/^\d{6}$/.test(pass)) throw new Error('كلمة السر 6 أرقام بالضبط');
    const r = await getStaff(id);
    if (!r) throw new Error('الحساب غير موجود');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    r.salt = b64(salt);
    r.hash = await hashPass(pass, salt);
    r.fails = 0; r.lockUntil = 0;
    await saveStaff(r);
  }

  async function verify(username, pass) {
    const u = String(username || '').trim().toLowerCase();
    const all = await allStaff();
    const r = all.find(function (x) { return x.username === u; });
    if (!r || !r.active) throw new Error('اسم المستخدم أو كلمة السر غير صحيحة');
    if (r.lockUntil && Date.now() < r.lockUntil) {
      throw new Error('محاولات كثيرة. انتظر ' + Math.ceil((r.lockUntil - Date.now()) / 1000) + ' ثانية');
    }
    if ((await hashPass(pass, unb64(r.salt))) !== r.hash) {
      r.fails = (r.fails || 0) + 1;
      if (r.fails >= MAX_FAILS) { r.fails = 0; r.lockUntil = Date.now() + LOCK_MS; }
      await saveStaff(r);
      throw new Error('اسم المستخدم أو كلمة السر غير صحيحة');
    }
    r.fails = 0; r.lockUntil = 0;
    await saveStaff(r);
    return r;
  }

  /* ---------- الورديات ---------- */
  async function closeShift(id, note) {
    const sh = await getShift(id);
    if (!sh || sh.end) return;
    sh.end = now();
    if (note) sh.handover = { note: note, at: sh.end, seenAt: null };
    await saveShift(sh);
  }

  async function startSession(r) {
    const shifts = await allShifts();
    for (let i = 0; i < shifts.length; i++) {
      if (!shifts[i].end && shifts[i].staffId !== r.id) await closeShift(shifts[i].id, '');
    }
    let sh = shifts.find(function (x) { return !x.end && x.staffId === r.id; });
    if (!sh) {
      sh = { id: DB.uid('SH'), staffId: r.id, staffName: r.name, start: now(), end: null, handover: null };
      await saveShift(sh);
    }
    me = { id: r.id, name: r.name, role: r.role, username: r.username, shiftId: sh.id };
    lastAct = Date.now();
    ov.hidden = true;
    ov.innerHTML = '';
    paintChip();

    const pending = (await allShifts()).filter(function (x) {
      return x.end && x.handover && !x.handover.seenAt && x.staffId !== r.id;
    }).sort(function (a, b) { return a.end < b.end ? 1 : -1; })[0];
    if (pending) {
      pending.handover.seenAt = now();
      await saveShift(pending);
      APP.openModal('ملاحظة تسليم الوردية',
        '<p class="small">من: ' + esc(pending.staffName) + '</p>' +
        '<p>' + esc(pending.handover.note).replace(/\n/g, '<br>') + '</p>' +
        '<div class="actions"><button class="btn primary" data-close>حسناً</button></div>', false);
    }
  }

  async function logout(withNote) {
    if (!me) return;
    const txt = withNote ? (document.getElementById('as-note') || { value: '' }).value.trim() : '';
    await closeShift(me.shiftId, txt);
    if (APP.closeModal) APP.closeModal();
    showLogin('تم إنهاء الوردية.');
  }

  /* ---------- الواجهة ---------- */
  function paintChip() {
    let c = document.getElementById('as-who');
    if (!me) { if (c) c.remove(); return; }
    if (!c) {
      const top = document.querySelector('.topbar');
      if (!top) return;
      c = document.createElement('div');
      c.id = 'as-who';
      top.appendChild(c);
    }
    c.innerHTML = '<span class="as-chip">👤 ' + esc(me.name) + ' · ' + ROLE_LABEL[me.role] + '</span>' +
      '<button type="button" class="as-out" id="as-out">إنهاء الوردية</button>';
  }

  function showSetup() {
    ov.hidden = false;
    ov.innerHTML = '<form class="as-box" id="as-f"><h2>إنشاء حساب المدير</h2>' +
      '<p class="as-note">أول تشغيل على هذا الجهاز. حساب المدير يدير الصيادلة والإعدادات.</p>' +
      '<label>الاسم<input name="n" required></label>' +
      '<label>اسم المستخدم (إنجليزي)<input name="u" dir="ltr" autocapitalize="none" required></label>' +
      '<label>كلمة السر (6 أرقام)<input name="p" type="password" inputmode="numeric" maxlength="6" required></label>' +
      '<div class="as-err" id="as-e"></div><button class="as-b" type="submit">إنشاء والدخول</button></form>';
    document.getElementById('as-f').onsubmit = async function (ev) {
      ev.preventDefault();
      const f = ev.target, btn = f.querySelector('button'), err = document.getElementById('as-e');
      btn.disabled = true; err.textContent = '';
      try {
        const r = await createStaff(f.n.value, f.u.value, f.p.value, 'director');
        await startSession(r);
      } catch (x) { err.textContent = x.message; btn.disabled = false; }
    };
  }

  function showLogin(msg) {
    me = null;
    paintChip();
    ov.hidden = false;
    ov.innerHTML = '<form class="as-box" id="as-f"><h2>تسجيل دخول الصيدلي</h2>' +
      (msg ? '<p class="as-note">' + esc(msg) + '</p>' : '') +
      '<label>اسم المستخدم<input name="u" dir="ltr" autocapitalize="none" autocomplete="username" required></label>' +
      '<label>كلمة السر (6 أرقام)<input name="p" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password" required></label>' +
      '<div class="as-err" id="as-e"></div><button class="as-b" type="submit">دخول</button></form>';
    document.getElementById('as-f').onsubmit = async function (ev) {
      ev.preventDefault();
      const f = ev.target, btn = f.querySelector('button'), err = document.getElementById('as-e');
      btn.disabled = true; err.textContent = '';
      try { await startSession(await verify(f.u.value, f.p.value)); }
      catch (x) { err.textContent = x.message; f.p.value = ''; btn.disabled = false; }
    };
    setTimeout(function () {
      const u = document.querySelector('#as-f [name=u]');
      if (u) u.focus();
    }, 50);
  }

  function logoutDialog() {
    APP.openModal('إنهاء الوردية',
      '<p class="mut small">تسليم الوردية اختياري: اكتب ملاحظة للصيدلي التالي إن لزم (نواقص، أدوية تحت المراجعة...).</p>' +
      '<label class="f"><span>ملاحظة التسليم</span><textarea id="as-note"></textarea></label>' +
      '<div class="actions">' +
      '<button class="btn green" data-staff-act="logout" data-note="1">تسليم وخروج</button>' +
      '<button class="btn" data-staff-act="logout" data-note="0">خروج بدون تسليم</button>' +
      '</div>', false);
  }

  async function renderManage(msg) {
    const list = (await allStaff()).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
    let h = msg ? '<p class="small">' + esc(msg) + '</p>' : '';
    h += '<div class="tw"><table><thead><tr><th>الاسم</th><th>المستخدم</th><th>الدور</th><th>الحالة</th><th></th></tr></thead><tbody>';
    list.forEach(function (s) {
      h += '<tr><td>' + esc(s.name) + '</td><td dir="ltr">' + esc(s.username) + '</td><td>' + ROLE_LABEL[s.role] +
        '</td><td>' + (s.active ? 'مفعّل' : 'موقوف') + '</td>' +
        '<td><button class="btn sm" data-staff-act="toggle" data-id="' + s.id + '">' + (s.active ? 'إيقاف' : 'تفعيل') + '</button></td></tr>' +
        '<tr><td colspan="5"><div class="row">' +
        '<input id="pw-' + s.id + '" type="password" inputmode="numeric" maxlength="6" placeholder="كلمة سر جديدة (6 أرقام)">' +
        '<button class="btn sm" data-staff-act="pw" data-id="' + s.id + '">تغيير</button></div></td></tr>';
    });
    h += '</tbody></table></div>';
    h += '<h3>إضافة صيدلي</h3>' +
      '<div class="row"><input id="st-n" placeholder="الاسم"><input id="st-u" dir="ltr" placeholder="اسم المستخدم">' +
      '<input id="st-p" type="password" inputmode="numeric" maxlength="6" placeholder="6 أرقام"></div>' +
      '<div class="actions"><button class="btn primary" data-staff-act="add">إضافة</button></div>';
    APP.openModal('الصيادلة والحسابات', h, true);
  }

  function settingsPanel() {
    if (!me || me.role !== 'director') return '';
    return '<div class="panel"><h3>الصيادلة والحسابات</h3>' +
      '<p class="mut small">إضافة صيادلة وتغيير كلمات السر وإيقاف الحسابات.</p>' +
      '<div class="actions"><button class="btn primary" data-staff-act="manage">إدارة الحسابات</button></div></div>';
  }

  function hookSettings() {
    const iv = setInterval(function () {
      if (window.APP && APP.pages && APP.pages.settings && !APP.pages.settings.__staff) {
        clearInterval(iv);
        const orig = APP.pages.settings;
        const w = function () { return settingsPanel() + orig.apply(this, arguments); };
        w.__staff = true;
        APP.pages.settings = w;
      }
    }, 200);
  }

  /* ---------- الأحداث ---------- */
  document.addEventListener('click', async function (e) {
    if (e.target.closest && e.target.closest('#as-out')) { logoutDialog(); return; }
    const t = e.target.closest && e.target.closest('[data-staff-act]');
    if (!t) return;
    const a = t.dataset.staffAct, id = t.dataset.id;
    try {
      if (a === 'logout') { await logout(t.dataset.note === '1'); return; }
      if (!me || me.role !== 'director') throw new Error('هذه الإدارة للمدير فقط');
      if (a === 'manage') {
        await renderManage();
      } else if (a === 'add') {
        const r = await createStaff(document.getElementById('st-n').value, document.getElementById('st-u').value,
          document.getElementById('st-p').value, 'pharmacist');
        await renderManage('تمت إضافة ' + r.name);
      } else if (a === 'toggle') {
        if (id === me.id) throw new Error('لا يمكنك إيقاف حسابك');
        const r = await getStaff(id);
        r.active = !r.active;
        await saveStaff(r);
        await renderManage('تم التحديث');
      } else if (a === 'pw') {
        await setPassword(id, document.getElementById('pw-' + id).value);
        await renderManage('تم تغيير كلمة السر');
      }
    } catch (err) { APP.toast(err.message, true); }
  });

  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    document.addEventListener(ev, function () { lastAct = Date.now(); }, true);
  });
  setInterval(function () {
    if (me && Date.now() - lastAct > IDLE_MS) {
      showLogin('قُفلت الجلسة بعد 10 دقائق بدون نشاط. أدخل بياناتك للمتابعة.');
    }
  }, 5000);

  function injectCss() {
    const s = document.createElement('style');
    s.textContent =
      '#ac-staff{position:fixed;inset:0;z-index:5100;display:flex;align-items:center;justify-content:center;padding:16px;overflow-y:auto;background:var(--bg,#0f0f1a);direction:rtl}' +
      '#ac-staff[hidden]{display:none}' +
      '#ac-staff .as-box{width:100%;max-width:380px;box-sizing:border-box;padding:22px;border-radius:22px;background:var(--surface,#1a1a2e);color:var(--text,#fff);border:1px solid var(--border,#333)}' +
      '#ac-staff h2{margin:0 0 12px;font-size:18px;text-align:center}' +
      '#ac-staff label{display:block;font-size:12px;color:var(--muted,#aaa);margin-bottom:10px}' +
      '#ac-staff input{display:block;width:100%;box-sizing:border-box;height:46px;margin-top:4px;padding:0 12px;font-size:16px;border-radius:12px;background:var(--bg,#0f0f1a);color:var(--text,#fff);border:1px solid var(--border,#333)}' +
      '#ac-staff .as-b{width:100%;height:46px;margin-top:6px;border:0;border-radius:14px;background:var(--purple,#a78bfa);color:#14102a;font-weight:700;font-size:15px;cursor:pointer}' +
      '#ac-staff .as-b:disabled{opacity:.6}' +
      '#ac-staff .as-err{color:var(--red,#f87171);font-size:12px;min-height:16px;margin:4px 0}' +
      '#ac-staff .as-note{font-size:13px;text-align:center;color:var(--muted,#aaa)}' +
      '#as-who{display:flex;align-items:center;gap:6px}' +
      '.as-chip{font-size:12px;padding:4px 10px;border-radius:99px;border:1px solid var(--border,#333);white-space:nowrap}' +
      '.as-out{font-size:12px;padding:4px 10px;border-radius:99px;border:1px solid var(--border,#333);background:none;color:var(--text,#fff);cursor:pointer}';
    document.head.appendChild(s);
  }

  async function boot() {
    injectCss();
    ov = document.createElement('div');
    ov.id = 'ac-staff';
    ov.hidden = true;
    document.body.appendChild(ov);
    const list = await allStaff();
    if (list.length) showLogin(); else showSetup();
    hookSettings();
  }

  /* ننتظر حتى ينتهي تسجيل دخول الصيدلية (Firebase) وتجهز الواجهة */
  const iv = setInterval(function () {
    const locked = document.documentElement.classList.contains('ac-lock');
    if (!locked && typeof DB !== 'undefined' && window.APP && APP.render && document.querySelector('.topbar')) {
      clearInterval(iv);
      boot();
    }
  }, 300);
})();
