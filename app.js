// Throwaway phone test: is browser storage safe for offline entries?
'use strict';
const $ = (id) => document.getElementById(id);
let db, installPrompt, sending = false, online = false;

const openDb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open('phone-test', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('entries', { keyPath: 'seq', autoIncrement: true });
    req.result.createObjectStore('events', { autoIncrement: true });
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

// Resolves only after the transaction is committed, flushed to disk.
const write = (store, fn) => new Promise((resolve, reject) => {
  const tx = db.transaction(store, 'readwrite', { durability: 'strict' });
  fn(tx.objectStore(store));
  tx.oncomplete = () => resolve();
  tx.onerror = tx.onabort = () => reject(tx.error);
});

const readAll = (store) => new Promise((resolve, reject) => {
  const req = db.transaction(store).objectStore(store).getAll();
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

const logEvent = (name) => write('events', (s) => s.add({ at: new Date().toISOString(), name }));

const isInstalled = () => matchMedia('(display-mode: standalone)').matches;

async function checkNetwork() {
  try {
    const res = await fetch('ping.txt?t=' + Date.now(), { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    online = res.ok && (await res.text()).trim() === 'pong';
  } catch { online = false; }
  return online;
}

async function addEntries(n) {
  await write('entries', (s) => {
    for (let i = 0; i < n; i++) {
      s.add({ id: crypto.randomUUID(), agorot: 50 * (1 + Math.floor(Math.random() * 200)), at: Date.now(), sent: false });
    }
  });
  $('msg').textContent = 'تم الحفظ ✓';
  await render();
  sendPending();
}

// No server here: a successful ping stands in for a confirmed send.
async function sendPending() {
  if (sending) return;
  sending = true;
  try {
    const up = await checkNetwork();
    const pending = (await readAll('entries')).filter((e) => !e.sent);
    if (up && pending.length) {
      await write('entries', (s) => pending.forEach((e) => s.put({ ...e, sent: true })));
      await logEvent('sent ' + pending.length);
    }
  } finally { sending = false; }
  await render();
}

function show(id, good, yes, no) {
  $(id).textContent = good ? yes : no;
  $(id).className = good ? 'ok' : 'bad';
}

async function status() {
  const entries = await readAll('entries');
  const last = entries.length ? entries[entries.length - 1].seq : 0;
  return {
    total: entries.length,
    pending: entries.filter((e) => !e.sent).length,
    missing: last - entries.length,
    persisted: !!(await navigator.storage?.persisted?.()),
    offlineReady: !!navigator.serviceWorker?.controller,
  };
}

async function render() {
  const s = await status();
  $('count').textContent = s.total;
  show('s-installed', isInstalled(), 'نعم ✓', 'لا ✗');
  show('s-persist', s.persisted, 'نعم ✓', 'لا ✗');
  show('s-sw', s.offlineReady, 'نعم ✓', 'لا ✗');
  show('s-net', online, 'متصل ✓', 'مقطوع ✗');
  show('s-pending', s.pending === 0, '0', String(s.pending));
  show('s-missing', s.missing === 0, '0', String(s.missing));
}

async function report() {
  const s = await status();
  const ua = await navigator.userAgentData?.getHighEntropyValues?.(['model', 'platformVersion', 'fullVersionList']).catch(() => null);
  const est = await navigator.storage?.estimate?.();
  const events = (await readAll('events')).slice(-25);
  const text = [
    'model: ' + (ua?.model || 'unknown'),
    'system: ' + (ua ? ua.platform + ' ' + ua.platformVersion : navigator.userAgent),
    'browser: ' + (ua?.fullVersionList?.map((b) => b.brand + ' ' + b.version).join(', ') || 'unknown'),
    'installed: ' + isInstalled(),
    'persistent storage: ' + s.persisted,
    'offline ready: ' + s.offlineReady,
    'entries: ' + s.total + ', pending: ' + s.pending + ', missing: ' + s.missing,
    'quota MB: ' + Math.round((est?.quota || 0) / 1e6),
    'events:',
    ...events.map((e) => e.at + ' ' + e.name),
  ].join('\n');
  $('out').hidden = false;
  $('out').value = text;
  try { await navigator.clipboard.writeText(text); $('msg').textContent = 'تم النسخ ✓'; }
  catch { $('out').select(); $('msg').textContent = 'انسخ النص من المربع'; }
}

const guard = (fn) => () => fn().catch((e) => { $('msg').textContent = 'خطأ: ' + e.message; });

async function start() {
  db = await openDb();
  await checkNetwork();
  await logEvent('open installed=' + isInstalled() + ' online=' + online + ' persisted=' + !!(await navigator.storage?.persisted?.()));
  $('add').onclick = guard(() => addEntries(1));
  $('add100').onclick = guard(() => addEntries(100));
  $('report').onclick = guard(report);
  $('persist').onclick = guard(async () => {
    const ok = !!(await navigator.storage?.persist?.());
    await logEvent('persist request=' + ok);
    $('msg').textContent = ok ? 'وافق المتصفح ✓' : 'رفض المتصفح ✗';
    await render();
  });
  $('install').onclick = guard(async () => { await installPrompt.prompt(); $('install').hidden = true; });
  addEventListener('online', guard(sendPending));
  addEventListener('offline', guard(sendPending));
  document.addEventListener('visibilitychange', guard(async () => { if (!document.hidden) await sendPending(); }));
  setInterval(guard(sendPending), 15000);
  await render();
  await sendPending();
}

addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; $('install').hidden = false; });
navigator.serviceWorker?.addEventListener('controllerchange', () => db && render());
navigator.serviceWorker?.register('sw.js');
guard(start)();
