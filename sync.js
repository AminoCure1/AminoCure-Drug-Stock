'use strict';
/* =====================================================
   Amino Cure: الدخول بحساب + اشتراك الصيدلية + مزامنة Firestore
   يحلّ محل كتلة ac-auth القديمة في app.js
   ===================================================== */
(function () {
  if (window.ACSync) return;
  window.__acAuth = true; // يعطّل كتلة الدخول القديمة في app.js تلقائياً
  document.documentElement.classList.add('ac-lock');

  const CFG = {
    apiKey: 'AIzaSyBLzUzwoOnRnpcfuVNzsTWFaImXf1xuEZU',
    authDomain: 'amino-cure.firebaseapp.com',
    projectId: 'amino-cure',
    storageBucket: 'amino-cure.firebasestorage.app',
    messagingSenderId: '467422452681',
    appId: '1:467422452681:web:248c3212a3a7695fd3e618'
  };
  const CONTACT = 'للاشتراك أو التجديد تواصل مع Amino Cure.'; // عدّل النص وضع رقمك
  const STORES = ['products', 'batches', 'movements', 'stocktakes', 'settings'];
  const GRACE_MS = 7 * 24 * 3600 * 1000;   // مدة السماح للعمل بدون إنترنت قبل إعادة التحقق من الاشتراك
  const MARGIN_MS = 5 * 60 * 1000;         // هامش أمان عند جلب التغييرات الجديدة

  let auth, fdb, col, pid = null, user = null, unsub = null, ov = null;
  let chain = Promise.resolve(), queue = Promise.resolve();
  let lastTs = 0, subTimer = null, started = false, warned = false, rt = null;
  const batchSig = new Map();
  let pendingToast = null;

  /* ---------- أدوات ---------- */
  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
    } catch (e) { /* ignore */ }
    return null;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function keyOf(st, r) { return st === 'settings' ? r.key : r.id; }
  function docId(st, id) { return st + '__' + String(id).replace(/\//g, '%2F'); }
  function ref(st, id) { return col.doc(docId(st, id)); }
  function stamp() { return firebase.firestore.FieldValue.serverTimestamp(); }
  function enc(st, rec, id) {
    return { store: st, id: String(id == null ? keyOf(st, rec) : id), json: JSON.stringify(rec), deleted: false, ts: stamp() };
  }
  function tomb(st, id) { return { store: st, id: String(id), json: '', deleted: true, ts: stamp() }; }
  function batchMeta(b) {
    return {
      id: b.id, productId: b.productId, lot: b.lot || '', expiry: b.expiry,
      cost: b.cost == null ? '' : b.cost, supplier: b.supplier || '',
      received: b.received || '', createdAt: b.createdAt || ''
    };
  }

  function Writer() {
    let b = fdb.batch(), n = 0;
    return {
      set: function (r, d) { b.set(r, d); if (++n >= 400) this.flush(); },
      flush: function () { if (n) { b.commit().catch(onPushError); b = fdb.batch(); n = 0; } }
    };
  }
  function onPushError(e) {
    console.error('sync push', e);
    setStatus('err');
    if (!warned) {
      warned = true;
      if (window.APP && APP.toast) APP.toast('تعذر رفع بعض التغييرات للسحابة. تحقق من الاشتراك والاتصال.', true);
    }
  }

  /* ---------- الشكل ---------- */
  const st = document.createElement('style');
  st.textContent =
    'html.ac-lock body>*:not(#ac-auth){visibility:hidden!important}' +
    '#ac-auth{position:fixed;inset:0;z-index:5000;background:var(--bg,#0f0f1a);display:flex;align-items:center;justify-content:center;padding:16px;overflow-y:auto;direction:rtl}' +
    '.ac-box{background:var(--surface,#1a1a2e);color:var(--text,#fff);border:1px solid var(--border,#333);border-radius:16px;width:100%;max-width:380px;padding:20px}' +
    '.ac-box h2{margin:0 0 14px;font-size:18px;text-align:center}' +
    '.ac-box label{display:block;font-size:12px;color:var(--muted,#aaa);margin-bottom:10px}' +
    '.ac-box input{display:block;width:100%;margin-top:4px;background:var(--bg,#0f0f1a);color:var(--text,#fff);border:1px solid var(--border,#333);border-radius:10px;padding:10px;font-size:14px;box-sizing:border-box}' +
    '.ac-b{width:100%;margin-top:6px;padding:10px;border:0;border-radius:10px;background:var(--purple,#a78bfa);color:#14102a;font-weight:700;font-size:14px;cursor:pointer}' +
    '.ac-b.s{width:auto;padding:6px 12px;font-size:12px;background:var(--surface-2,#26263d);color:var(--text,#fff);border:1px solid var(--border,#333)}' +
    '.ac-b.d{background:var(--red,#f87171);color:#fff}' +
    '.ac-b:disabled{opacity:.6}' +
    '.ac-err{color:var(--red,#f87171);font-size:12px;min-height:16px;margin:4px 0}' +
    '.ac-note{font-size:11px;color:var(--muted,#aaa);margin-top:10px;line-height:1.8}' +
    '#ac-userbar{display:flex;align-items:center;gap:6px}#ac-userbar .theme-toggle{white-space:nowrap}';
  document.head.appendChild(st);

  function mountOverlay() {
    ov = document.getElementById('ac-auth');
    if (!ov) { ov = document.createElement('div'); ov.id = 'ac-auth'; document.body.appendChild(ov); }
  }
  function box(html) { document.documentElement.classList.add('ac-lock'); ov.hidden = false; ov.innerHTML = '<div class="ac-box">' + html + '</div>'; }
  function hideBox() { ov.hidden = true; ov.innerHTML = ''; document.documentElement.classList.remove('ac-lock'); }
  function ask(title, text, opts) {
    return new Promise(function (res) {
      box('<h2>' + title + '</h2><p class="ac-note" style="font-size:13px;color:var(--text,#fff)">' + text + '</p>' +
        opts.map(function (o, i) { return '<button class="ac-b ' + (o.cls || '') + '" data-i="' + i + '">' + o.t + '</button>'; }).join(''));
      Array.prototype.forEach.call(ov.querySelectorAll('[data-i]'), function (b) {
        b.onclick = function () { res(Number(b.dataset.i)); };
      });
    });
  }
  function fatal(msg, retry) {
    box('<h2>تعذر المتابعة</h2><p class="ac-note" style="font-size:13px;color:var(--text,#fff)">' + esc(msg) + '</p>' +
      (retry ? '<button class="ac-b" id="ac-retry">إعادة المحاولة</button>' : '') +
      (user ? '<button class="ac-b s" id="ac-lo" style="margin-top:10px">تسجيل خروج</button>' : ''));
    const r = document.getElementById('ac-retry'); if (r) r.onclick = function () { location.reload(); };
    const o = document.getElementById('ac-lo'); if (o) o.onclick = function () { auth.signOut(); };
  }
  function lock(res) {
    if (unsub) { unsub(); unsub = null; }
    if (typeof DB !== 'undefined' && DB.setOnChange) DB.setOnChange(null);
    box('<h2>الاشتراك غير فعّال</h2><p class="ac-note" style="font-size:13px;color:var(--text,#fff)">' + esc(res.msg) + '</p>' +
      '<p class="ac-note">' + esc(CONTACT) + '</p>' +
      (res.retry ? '<button class="ac-b" id="ac-retry">إعادة المحاولة</button>' : '') +
      '<button class="ac-b s" id="ac-lo" style="margin-top:10px">تسجيل خروج</button>');
    const r = document.getElementById('ac-retry'); if (r) r.onclick = function () { location.reload(); };
    document.getElementById('ac-lo').onclick = function () { auth.signOut(); };
  }

  /* ---------- الدخول ---------- */
  function authMsg(x) {
    const c = (x && x.code) || '';
    if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)) return 'البريد أو كلمة السر غير صحيحة';
    if (c.indexOf('too-many') >= 0) return 'محاولات كثيرة، انتظر قليلاً ثم أعد المحاولة';
    if (c.indexOf('network') >= 0) return 'لا يوجد اتصال بالإنترنت';
    if (c.indexOf('user-disabled') >= 0) return 'هذا الحساب موقوف';
    return 'تعذر تسجيل الدخول (' + c + ')';
  }
  function showLogin() {
    box('<h2>تسجيل الدخول</h2>' +
      '<form id="ac-f"><label>البريد الإلكتروني<input name="e" type="email" autocomplete="username" dir="ltr" required></label>' +
      '<label>كلمة السر<input name="p" type="password" autocomplete="current-password" required></label>' +
      '<div class="ac-err" id="ac-e"></div><button class="ac-b">دخول</button></form>' +
      '<button class="ac-b s" id="ac-reset" type="button" style="margin-top:10px">نسيت كلمة السر؟</button>' +
      '<p class="ac-note">حساب الدخول تُنشئه Amino Cure لصيدليتك. ' + esc(CONTACT) + '</p>');
    const err = function (m) { document.getElementById('ac-e').textContent = m; };
    document.getElementById('ac-f').onsubmit = async function (ev) {
      ev.preventDefault();
      const f = ev.target, btn = f.querySelector('button');
      btn.disabled = true; err('');
      try { await auth.signInWithEmailAndPassword(f.e.value.trim(), f.p.value); }
      catch (x) { err(authMsg(x)); btn.disabled = false; }
    };
    document.getElementById('ac-reset').onclick = async function () {
      const em = document.querySelector('#ac-f [name=e]').value.trim();
      if (!em) return err('اكتب بريدك أولاً ثم اضغط «نسيت كلمة السر»');
      try { await auth.sendPasswordResetEmail(em); err('تم إرسال رابط إعادة التعيين إلى بريدك.'); }
      catch (x) { err(authMsg(x)); }
    };
  }

  /* ---------- الاشتراك ---------- */
  function judge(rec) {
    if (!rec.active) return { ok: false, msg: 'اشتراك هذه الصيدلية موقوف.' };
    if (rec.exp <= Date.now()) return { ok: false, msg: 'انتهى الاشتراك بتاريخ ' + new Date(rec.exp).toLocaleDateString('ar-EG') + '.' };
    return { ok: true, rec: rec };
  }
  async function checkSub() {
    try {
      const s = await fdb.collection('pharmacies').doc(pid).get();
      if (!s.exists) return { ok: false, msg: 'لم يُعثر على اشتراك لهذه الصيدلية.' };
      const d = s.data();
      const rec = { pid: pid, name: d.name || '', exp: d.expiresAt && d.expiresAt.toMillis ? d.expiresAt.toMillis() : 0, active: d.active === true, at: Date.now() };
      ls('ac-sub', JSON.stringify(rec));
      return judge(rec);
    } catch (e) {
      let rec = null;
      try { rec = JSON.parse(ls('ac-sub') || 'null'); } catch (x) { /* ignore */ }
      if (rec && rec.pid === pid && Date.now() - rec.at < GRACE_MS) return judge(rec);
      return { ok: false, msg: 'تعذر التحقق من الاشتراك. اتصل بالإنترنت ثم أعد المحاولة.', retry: true };
    }
  }
  async function recheck() {
    if (!user) return;
    const r = await checkSub();
    if (!r.ok && !r.retry) lock(r);
  }

  /* ---------- حالة المزامنة ---------- */
  function setStatus(s) {
    const el = document.getElementById('ac-sync');
    if (!el) return;
    const m = { ok: ['☁ متزامن', 'on'], sync: ['☁ جارٍ المزامنة', 'on'], off: ['☁ بانتظار الاتصال', 'off'], err: ['☁ خطأ مزامنة', 'off'] }[s];
    el.textContent = m[0];
    el.className = 'net-chip ' + m[1];
  }
  function trackStatus() {
    setStatus(navigator.onLine ? 'sync' : 'off');
    fdb.waitForPendingWrites().then(function () { setStatus('ok'); }).catch(function () { setStatus('err'); });
  }
  function mountBar() {
    if (document.getElementById('ac-userbar')) return;
    const top = document.querySelector('.top-actions');
    if (!top) return;
    const d = document.createElement('div');
    d.id = 'ac-userbar';
    d.innerHTML = '<span class="net-chip on">👤 ' + esc(user.email || '') + '</span>' +
      '<span id="ac-sync" class="net-chip on">☁ متزامن</span>' +
      '<button class="theme-toggle" id="ac-out" type="button">خروج</button>';
    top.insertBefore(d, top.firstChild);
    document.getElementById('ac-out').onclick = logout;
  }
  async function logout() {
    setStatus('sync');
    try { await Promise.race([fdb.waitForPendingWrites(), new Promise(function (r) { setTimeout(r, 5000); })]); } catch (e) { /* ignore */ }
    auth.signOut();
  }
  function cleanup() {
    if (unsub) { unsub(); unsub = null; }
    if (typeof DB !== 'undefined' && DB.setOnChange) DB.setOnChange(null);
    clearInterval(subTimer);
    const b = document.getElementById('ac-userbar'); if (b) b.remove();
    batchSig.clear();
    user = null; pid = null; col = null;
  }

  /* ---------- رفع التغييرات المحلية ---------- */
  async function tombstoneStore(store) {
    const snap = await col.where('store', '==', store).get();
    const w = Writer();
    snap.forEach(function (d) { const x = d.data(); if (!x.deleted) w.set(d.ref, tomb(store, x.id)); });
    w.flush();
  }
  async function processLog(log) {
    let w = Writer();
    for (let i = 0; i < log.length; i++) {
      const e = log[i];
      if (e.op === 'clear') {
        w.flush();
        if (e.store === 'batches') batchSig.clear();
        await tombstoneStore(e.store);
        w = Writer();
        continue;
      }
      if (e.op === 'del') {
        if (e.store === 'batches') batchSig.delete(e.key);
        w.set(ref(e.store, e.key), tomb(e.store, e.key));
        continue;
      }
      const rec = e.value;
      if (e.store === 'settings' && String(rec.key).indexOf('seq_') === 0) continue;
      if (e.store === 'batches') {
        const meta = batchMeta(rec), sig = JSON.stringify(meta);
        if (batchSig.get(rec.id) === sig) continue;
        batchSig.set(rec.id, sig);
        w.set(ref('batches', rec.id), enc('batches', meta, rec.id));
        continue;
      }
      w.set(ref(e.store, keyOf(e.store, rec)), enc(e.store, rec));
    }
    w.flush();
    trackStatus();
  }
  function onLocalChange(log) {
    queue = queue.then(function () { return processLog(log); }).catch(function (e) { onPushError(e); });
  }

  /* ---------- تطبيق التغييرات القادمة من السحابة ---------- */
  async function applyOne(s, it) {
    const R = DB.req, store = it.store;
    if (STORES.indexOf(store) < 0) return;
    if (it.deleted) {
      await R(s[store].delete(it.id));
      if (store === 'batches') batchSig.delete(it.id);
      return;
    }
    const rec = JSON.parse(it.json);
    if (store === 'products') {
      const cur = await R(s.products.get(rec.id));
      if (!cur || String(rec.updatedAt || '') >= String(cur.updatedAt || '')) await R(s.products.put(rec));
    } else if (store === 'batches') {
      const cur = await R(s.batches.get(rec.id));
      const merged = Object.assign({}, cur || {}, rec, { quantity: cur ? cur.quantity : 0 });
      await R(s.batches.put(merged));
      batchSig.set(rec.id, JSON.stringify(batchMeta(merged)));
    } else if (store === 'movements') {
      const ex = await R(s.movements.get(rec.id));
      if (ex) return;
      await R(s.movements.add(rec));
      let b = await R(s.batches.get(rec.batchId));
      if (!b) b = { id: rec.batchId, productId: rec.productId, lot: rec.lot || '', expiry: rec.expiry, quantity: 0, cost: '', supplier: '', received: INV.localDay(rec.date), createdAt: rec.date };
      b.quantity = (b.quantity || 0) + (rec.delta || 0);
      b.updatedAt = rec.date;
      await R(s.batches.put(b));
    } else {
      await R(s[store].put(rec));
    }
  }
  async function applyRemote(items) {
    for (let i = 0; i < items.length; i += 300) {
      const part = items.slice(i, i + 300);
      await DB.tx(STORES, 'readwrite', async function (s) {
        for (let k = 0; k < part.length; k++) await applyOne(s, part[k]);
      }, { silent: true });
    }
  }
  function softRefresh() {
    clearTimeout(rt);
    rt = setTimeout(async function () {
      try {
        await APP.load();
        const a = document.activeElement;
        const typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
        const m = document.getElementById('modal');
        if (!typing && !(m && !m.hidden)) APP.render();
      } catch (e) { /* ignore */ }
    }, 400);
  }
  function attachListener() {
    const from = lastTs ? lastTs - MARGIN_MS : 0;
    const q = col.where('ts', '>', firebase.firestore.Timestamp.fromMillis(Math.max(0, from)));
    unsub = q.onSnapshot(function (snap) {
      const items = [];
      let maxTs = lastTs;
      snap.docChanges().forEach(function (c) {
        if (c.type === 'removed') return;
        if (c.doc.metadata.hasPendingWrites) return;
        const x = c.doc.data();
        if (!x || !x.store || x.id == null) return;
        const t = x.ts && x.ts.toMillis ? x.ts.toMillis() : 0;
        if (t > maxTs) maxTs = t;
        items.push({ store: x.store, id: x.id, json: x.json, deleted: x.deleted === true, t: t });
      });
      if (!items.length) return;
      items.sort(function (a, b) { return a.t - b.t; });
      chain = chain.then(function () { return applyRemote(items); }).then(function () {
        if (maxTs > lastTs) { lastTs = maxTs; ls('ac-sync-ts-' + pid, String(lastTs)); }
        softRefresh();
      }).catch(function (e) { console.error('sync apply', e); setStatus('err'); });
    }, function (err) {
      console.error('listener', err);
      setStatus('err');
    });
  }

  /* ---------- الرفع الأولي وربط بيانات الجهاز بالصيدلية ---------- */
  async function checkConsistency() {
    const bs = await DB.getAll('batches'), ms = await DB.getAll('movements');
    const sum = {};
    ms.forEach(function (m) { sum[m.batchId] = (sum[m.batchId] || 0) + (m.delta || 0); });
    const bad = bs.filter(function (b) { return (sum[b.id] || 0) !== b.quantity; }).length;
    if (bad) pendingToast = 'تنبيه: ' + bad + ' دفعة رصيدها لا يطابق سجل حركاتها. راجعها (تصحيح) قبل الاعتماد على المزامنة.';
  }
  async function initialPush() {
    const snap = await col.get();
    const have = new Set();
    snap.forEach(function (d) { have.add(d.id); });
    const w = Writer();
    for (let i = 0; i < STORES.length; i++) {
      const store = STORES[i];
      const rows = await DB.getAll(store);
      rows.forEach(function (rec) {
        if (store === 'settings' && String(rec.key).indexOf('seq_') === 0) return;
        const key = keyOf(store, rec);
        if (have.has(docId(store, key))) return;
        if (store === 'batches') {
          const meta = batchMeta(rec);
          batchSig.set(rec.id, JSON.stringify(meta));
          w.set(ref(store, key), enc(store, meta, key));
        } else w.set(ref(store, key), enc(store, rec, key));
      });
    }
    w.flush();
    await fdb.waitForPendingWrites();
  }
  async function reconcileLocal() {
    const assoc = ls('ac-sync-pid');
    if (assoc === pid) return true;
    if (assoc && assoc !== pid) {
      await DB.clearAll({ silent: true });
      ls('ac-sync-init-' + pid, null);
      ls('ac-sync-ts-' + pid, null);
      ls('ac-sync-pid', pid);
      return true;
    }
    const n = (await DB.getAll('products')).length + (await DB.getAll('movements')).length;
    if (n > 0) {
      const c = await ask('بيانات موجودة على هذا الجهاز',
        'هذا الجهاز فيه بيانات مخزون محلية. هل ترفعها إلى حساب الصيدلية؟',
        [{ t: 'رفع بيانات الجهاز إلى السحابة' }, { t: 'حذفها من الجهاز وتحميل بيانات السحابة', cls: 'd' }, { t: 'إلغاء وتسجيل خروج', cls: 's' }]);
      if (c === 2) return false;
      if (c === 1) {
        const c2 = await ask('تأكيد الحذف', 'ستُحذف بيانات هذا الجهاز المحلية نهائياً ولن تتأثر بيانات السحابة. متأكد؟',
          [{ t: 'نعم، احذف', cls: 'd' }, { t: 'رجوع', cls: 's' }]);
        if (c2 !== 0) return false;
        await DB.clearAll({ silent: true });
      }
    }
    ls('ac-sync-pid', pid);
    return true;
  }

  /* ---------- بعد تسجيل الدخول ---------- */
  async function onSignedIn(u) {
    user = u;
    box('<h2>جارٍ التحقق من الحساب…</h2><p class="ac-note" style="text-align:center">لحظات</p>');
    try {
      try {
        const ud = await fdb.collection('users').doc(u.uid).get();
        if (!ud.exists || !ud.data().pharmacyId) return fatal('هذا الحساب غير مربوط بصيدلية. تواصل مع الدعم.');
        pid = ud.data().pharmacyId;
        ls('ac-acct-' + u.uid, pid);
      } catch (e) {
        pid = ls('ac-acct-' + u.uid);
        if (!pid) return fatal('تعذر التحقق من الحساب. تأكد من الإنترنت وحاول مرة أخرى.', true);
      }
      col = fdb.collection('pharmacies').doc(pid).collection('docs');

      const sub = await checkSub();
      if (!sub.ok) return lock(sub);

      if (!(await reconcileLocal())) { auth.signOut(); return; }

      if (ls('ac-sync-init-' + pid) !== '1') {
        box('<h2>المزامنة الأولى…</h2><p class="ac-note" style="text-align:center">لا تغلق التطبيق حتى تنتهي</p>');
        await checkConsistency();
        try { await initialPush(); }
        catch (e) { console.error(e); return fatal('تعذرت المزامنة الأولى. اتصل بالإنترنت ثم أعد المحاولة.', true); }
        ls('ac-sync-init-' + pid, '1');
      }

      lastTs = Number(ls('ac-sync-ts-' + pid) || 0);
      (await DB.getAll('batches')).forEach(function (b) { batchSig.set(b.id, JSON.stringify(batchMeta(b))); });

      DB.setOnChange(onLocalChange);
      attachListener();
      mountBar();
      trackStatus();
      hideBox();
      softRefresh();
      if (pendingToast && window.APP) { APP.toast(pendingToast, true); pendingToast = null; }
      clearInterval(subTimer);
      subTimer = setInterval(recheck, 30 * 60 * 1000);
    } catch (e) {
      console.error(e);
      fatal('حدث خطأ أثناء التهيئة: ' + (e.message || e), true);
    }
  }

  function start() {
    if (started) return;
    started = true;
    mountOverlay();
    box('<h2>جارٍ التحميل…</h2>');
    if (typeof firebase === 'undefined') {
      return fatal('تعذر تحميل مكتبة المزامنة. اتصل بالإنترنت في أول تشغيل ثم أعد المحاولة.', true);
    }
    firebase.initializeApp(CFG);
    auth = firebase.auth();
    fdb = firebase.firestore();
    fdb.enablePersistence({ synchronizeTabs: true }).catch(function () { /* ignore */ });
    auth.onAuthStateChanged(function (u) {
      cleanup();
      if (u) onSignedIn(u); else showLogin();
    });
    window.addEventListener('online', function () { if (user) { setStatus('sync'); recheck(); } });
    window.addEventListener('offline', function () { if (user) setStatus('off'); });
  }

  /* ---------- التشغيل التلقائي ---------- */
  const LIBS = ['app', 'auth', 'firestore'].map(function (n) {
    return 'https://www.gstatic.com/firebasejs/10.12.2/firebase-' + n + '-compat.js';
  });
  function loadScript(src) {
    return new Promise(function (res, rej) {
      const sc = document.createElement('script');
      sc.src = src; sc.crossOrigin = 'anonymous';
      sc.onload = res;
      sc.onerror = function () { rej(new Error('load ' + src)); };
      document.head.appendChild(sc);
    });
  }
  async function loadLibs() {
    if (typeof firebase !== 'undefined' && firebase.firestore) return;
    for (let i = 0; i < LIBS.length; i++) await loadScript(LIBS[i]);
  }
  function whenBody(f) { if (document.body) f(); else document.addEventListener('DOMContentLoaded', f); }
  function waitApp() {
    return new Promise(function (res, rej) {
      let n = 0;
      const iv = setInterval(function () {
        n++;
        if (document.body && typeof DB !== 'undefined' && DB.setOnChange && typeof INV !== 'undefined' &&
            window.APP && APP.render && document.querySelector('.top-actions') && document.getElementById('modal')) {
          clearInterval(iv); res();
        } else if (n > 600) { clearInterval(iv); rej(new Error('app')); }
      }, 100);
    });
  }

  window.ACSync = { start: start };
  loadLibs().then(waitApp).then(start).catch(function (e) {
    console.error(e);
    whenBody(function () {
      started = true;
      mountOverlay();
      fatal('تعذر تحميل مكتبة المزامنة أو تشغيل التطبيق. اتصل بالإنترنت وتأكد من تحديث database.js ثم أعد المحاولة.', true);
    });
  });
})();
(function () {
  var s = document.createElement('script');
  s.src = 'staff.js';
  document.head.appendChild(s);
})();
