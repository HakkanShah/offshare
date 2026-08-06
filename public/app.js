/* OffShare front-end — REST + WebSocket, files + text sharing. */

const $ = (s) => document.querySelector(s);
const grid = $('#grid');
const state = { items: [], filter: 'all', query: '', devices: [], nearby: [], myId: null, selectMode: false, selected: new Set() };
const isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

/* ------------------------------------------------------------ svg icons */
const S = (p, w = 1.7) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICONS = {
  image: S('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-4.5-4.5L7 21"/>'),
  video: S('<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10 9.2v5.6l5-2.8z" fill="currentColor" stroke="none"/>'),
  audio: S('<path d="M9 18V6l10-2v12"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>'),
  document: S('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8.5 13h7M8.5 17h7"/>'),
  archive: S('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M12 4v3M12 12v3"/>'),
  text: S('<path d="M4 7V5h16v2"/><path d="M9 20h6"/><path d="M12 5v15"/>'),
  other: S('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
};
const iconFor = (t) => ICONS[t] || ICONS.other;
const ICON_DOWNLOAD = S('<path d="M12 3v12"/><path d="m7 11 5 4 5-4"/><path d="M5 21h14"/>', 2);
const ICON_TRASH = S('<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/>', 1.9);
const ICON_COPY = S('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>', 1.9);
const ICON_PLAY = S('<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>');
const ICON_CHECK = S('<path d="M20 6 9 17l-5-5"/>', 2.2);
const ICON_INBOX = S('<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 6h13l3.5 6v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>', 1.9);
const ICON_X = S('<path d="M18 6 6 18M6 6l12 12"/>', 2.2);
const ICON_RETRY = S('<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v5h-5"/>', 2);

/* --------------------------------------------------------------- helpers */
function fmtSize(bytes) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0, n = bytes;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function deviceName() {
  let n = localStorage.getItem('offshare-name');
  if (!n) { n = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'Phone' : 'Desktop'; localStorage.setItem('offshare-name', n); }
  return n;
}
async function copyImageToClipboard(url) {
  try {
    const blob0 = await (await fetch(url)).blob();
    // The Clipboard API reliably supports PNG; convert other formats via canvas.
    let blob = blob0;
    if (blob0.type !== 'image/png') {
      const bmp = await createImageBitmap(blob0);
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width; canvas.height = bmp.height;
      canvas.getContext('2d').drawImage(bmp, 0, 0);
      blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch (e) { return false; }
}
async function handleCopyImage(item) {
  const ok = await copyImageToClipboard(`/api/raw/${encodeURIComponent(item.name)}`);
  toast(ok ? 'Image copied to clipboard' : 'Copy needs a secure page — use Download instead',
    ok ? ICON_CHECK : ICON_DOWNLOAD);
}
async function copyToClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {}
    ta.remove(); return ok;
  }
}

/* ---------------------------------------------------------------- toasts */
function toast(msg, icon = ICON_INBOX) {
  const el = document.createElement('div');
  el.className = 'toast'; el.innerHTML = `${icon}<span></span>`;
  el.lastElementChild.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 3000);
  setTimeout(() => el.remove(), 3400);
}

/* --------------------------------------------------------------- library */
function matches(item) {
  const q = state.query.trim().toLowerCase();
  const inFilter = state.filter === 'all'
    || (state.filter === 'text' && item.kind === 'text')
    || (item.kind === 'file' && item.type === state.filter);
  if (!inFilter) return false;
  if (!q) return true;
  return item.kind === 'text' ? item.content.toLowerCase().includes(q) : item.name.toLowerCase().includes(q);
}

function render() {
  const items = state.items.filter(matches);
  $('#fileTotal').textContent = state.items.length;
  $('#emptyState').hidden = items.length !== 0;
  grid.innerHTML = '';

  items.forEach((item, idx) => {
    const card = document.createElement('div');
    card.style.setProperty('--d', Math.min(idx * 35, 350) + 'ms');
    card.className = 'card' + (item.kind === 'text' ? ' card-text' : '');
    card.dataset.key = keyOf(item);

    if (item.kind === 'text') {
      card.innerHTML = `
        <div class="thumb" data-preview><div class="text-preview">${esc(item.content)}</div></div>
        <div class="card-body">
          <div class="card-name">${iconFor('text')}<span>Text · ${esc(item.from || 'shared')}</span></div>
          <div class="card-meta">
            <span class="card-size">${item.content.length.toLocaleString()} chars</span>
            <span class="card-actions">
              <button class="icon-btn" data-copy title="Copy">${ICON_COPY}</button>
              <button class="icon-btn danger" data-del title="Delete">${ICON_TRASH}</button>
            </span>
          </div>
        </div>`;
      card.querySelector('[data-copy]').onclick = async (e) => { e.stopPropagation(); (await copyToClipboard(item.content)) && toast('Copied to clipboard', ICON_CHECK); };
    } else {
      const raw = `/api/raw/${encodeURIComponent(item.name)}`;
      const dl = `/api/download/${encodeURIComponent(item.name)}`;
      let thumb;
      if (item.type === 'image') thumb = `<img loading="lazy" src="${raw}" alt="" />`;
      else if (item.type === 'video') thumb = `<span class="glyph">${iconFor('video')}</span><span class="play-badge">${ICON_PLAY}</span>`;
      else thumb = `<span class="glyph">${iconFor(item.type)}</span>`;
      const copyBtn = item.type === 'image'
        ? `<button class="icon-btn" data-copyimg title="Copy image">${ICON_COPY}</button>` : '';
      card.innerHTML = `
        <div class="thumb tint-${item.type}" data-preview>${thumb}</div>
        <div class="card-body">
          <div class="card-name" title="${esc(item.name)}"><span>${esc(item.name)}</span></div>
          <div class="card-meta">
            <span class="card-size">${fmtSize(item.size)}</span>
            <span class="card-actions">
              ${copyBtn}
              <a class="icon-btn" href="${dl}" download title="Download">${ICON_DOWNLOAD}</a>
              <button class="icon-btn danger" data-del title="Delete">${ICON_TRASH}</button>
            </span>
          </div>
        </div>`;
      const cimg = card.querySelector('[data-copyimg]');
      if (cimg) cimg.onclick = (e) => { e.stopPropagation(); handleCopyImage(item); };
    }
    if (state.selected.has(keyOf(item))) card.classList.add('selected');
    const chk = document.createElement('span');
    chk.className = 'sel-check'; chk.innerHTML = ICON_CHECK;
    card.querySelector('[data-preview]').appendChild(chk);

    card.querySelector('[data-del]').onclick = (e) => { e.stopPropagation(); deleteItem(item); };
    card.addEventListener('click', (e) => {
      if (card._lp) { card._lp = false; return; }
      if (e.target.closest('[data-del],[data-copy],[data-copyimg]') || e.target.closest('a')) return;
      if (state.selectMode) { toggleSelect(item); return; }
      if (e.target.closest('[data-preview]')) openPreview(item);
    });
    attachLongPress(card, () => { card._lp = true; if (!state.selectMode) enterSelect(); toggleSelect(item); });
    grid.appendChild(card);
  });
}

/* ---------------------------------------------------------- multi-select */
function keyOf(item) { return item.kind === 'text' ? 't:' + item.id : 'f:' + item.name; }
function enterSelect() {
  state.selectMode = true;
  grid.classList.add('selecting');
  $('#selBar').hidden = false;
  $('#selectBtn')?.classList.add('active');
  updateSelBar();
}
function exitSelect() {
  state.selectMode = false;
  state.selected.clear();
  grid.classList.remove('selecting');
  $('#selBar').hidden = true;
  $('#selectBtn')?.classList.remove('active');
  render();
}
function toggleSelect(item) {
  const k = keyOf(item);
  const nowSelected = !state.selected.has(k);
  if (nowSelected) state.selected.add(k); else state.selected.delete(k);
  // Update only this card's class — no full re-render, so images don't reload/flicker.
  for (const card of grid.querySelectorAll('.card')) {
    if (card.dataset.key === k) { card.classList.toggle('selected', nowSelected); break; }
  }
  updateSelBar();
}
function selectedItems() {
  return state.items.filter((it) => state.selected.has(keyOf(it)));
}
function updateSelBar() {
  $('#selCount').textContent = `${state.selected.size} selected`;
}
async function bulkDelete() {
  const items = selectedItems();
  if (!items.length) return;
  if (!(await confirmDialog('Delete selected?', `Remove ${items.length} item(s) from the shared space?`, 'Delete'))) return;
  for (const it of items) {
    const url = it.kind === 'text' ? `/api/text/${it.id}` : `/api/files/${encodeURIComponent(it.name)}`;
    try { await fetch(url, { method: 'DELETE' }); } catch (e) {}
  }
  toast(`Deleted ${items.length} item(s)`, ICON_CHECK);
  exitSelect();
  refreshItems();
}
function bulkDownload() {
  const files = selectedItems().filter((it) => it.kind === 'file');
  if (!files.length) { toast('Select files to download'); return; }
  files.forEach((f, i) => {
    setTimeout(() => {
      const a = document.createElement('a');
      a.href = `/api/download/${encodeURIComponent(f.name)}`;
      a.download = f.name;
      document.body.appendChild(a); a.click(); a.remove();
    }, i * 600); // stagger so the browser/WebView accepts each download
  });
  toast(`Downloading ${files.length} file(s)…`, ICON_DOWNLOAD);
}
function attachLongPress(el, cb) {
  let timer = null, sx = 0, sy = 0;
  const start = (x, y) => { sx = x; sy = y; clear(); timer = setTimeout(() => { timer = null; cb(); }, 450); };
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const moved = (x, y) => Math.hypot(x - sx, y - sy) > 12;
  el.addEventListener('touchstart', (e) => start(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
  el.addEventListener('touchmove', (e) => { if (timer && moved(e.touches[0].clientX, e.touches[0].clientY)) clear(); }, { passive: true });
  el.addEventListener('touchend', clear);
  el.addEventListener('touchcancel', clear);
  el.addEventListener('mousedown', (e) => start(e.clientX, e.clientY));
  el.addEventListener('mousemove', (e) => { if (timer && moved(e.clientX, e.clientY)) clear(); });
  el.addEventListener('mouseup', clear);
  el.addEventListener('mouseleave', clear);
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); cb(); });
}

// Signature of the item list — lets us skip re-rendering when nothing changed,
// which stops the grid/images flickering under 1.5s polling and keeps long-press
// working (re-render would otherwise destroy the card being pressed).
function itemsSig(items) {
  return items.map((i) => (i.kind === 'text' ? 't:' + i.id : 'f:' + i.name + ':' + i.size + ':' + i.mtime)).join('|');
}
function setItems(items) {
  const sig = itemsSig(items);
  if (sig === state._sig) return false;
  state._sig = sig;
  state.items = items;
  render();
  return true;
}

async function refreshItems() {
  try {
    const r = await fetch('/api/items');
    setItems((await r.json()).items);
  } catch (e) { /* keep current view on transient network hiccup */ }
}

// Custom confirm dialog — WebViews block window.confirm() (returns false), so
// the built-in one made delete silently do nothing. This works everywhere.
function confirmDialog(title, message, okLabel = 'Delete') {
  return new Promise((resolve) => {
    const m = $('#confirmModal');
    $('#confirmTitle').textContent = title;
    $('#confirmMsg').textContent = message;
    $('#confirmOk').textContent = okLabel;
    $('#confirmIcon').innerHTML = ICON_TRASH;
    m.hidden = false;
    const finish = (v) => { m.hidden = true; $('#confirmOk').onclick = null; $('#confirmCancel').onclick = null; m.onclick = null; resolve(v); };
    $('#confirmOk').onclick = () => finish(true);
    $('#confirmCancel').onclick = () => finish(false);
    m.onclick = (e) => { if (e.target === m) finish(false); };
  });
}

async function deleteItem(item) {
  const label = item.kind === 'text' ? 'this text snippet' : `“${item.name}”`;
  if (!(await confirmDialog('Delete?', `Remove ${label} from the shared space?`, 'Delete'))) return;
  const url = item.kind === 'text' ? `/api/text/${item.id}` : `/api/files/${encodeURIComponent(item.name)}`;
  try { await fetch(url, { method: 'DELETE' }); } catch (e) {}
  state.items = state.items.filter((x) => x !== item);
  state._sig = itemsSig(state.items);
  render();
  toast('Deleted', ICON_CHECK);
}

/* --------------------------------------------------------------- preview */
function openPreview(item) {
  const body = $('#previewBody');
  const actions = $('#previewActions');
  actions.innerHTML = '';
  if (item.kind === 'text') {
    const pre = document.createElement('pre'); pre.className = 'preview-text'; pre.textContent = item.content;
    body.innerHTML = ''; body.appendChild(pre);
    $('#previewName').textContent = `Text · ${item.from || 'shared'}`;
    const btn = document.createElement('button'); btn.className = 'btn btn-primary'; btn.innerHTML = `${ICON_COPY} Copy`;
    btn.onclick = async () => { (await copyToClipboard(item.content)) && toast('Copied to clipboard', ICON_CHECK); };
    actions.appendChild(btn);
  } else {
    const raw = `/api/raw/${encodeURIComponent(item.name)}`;
    if (item.type === 'image') body.innerHTML = `<img src="${raw}" alt="" />`;
    else if (item.type === 'video') body.innerHTML = `<video src="${raw}" controls autoplay playsinline></video>`;
    else if (item.type === 'audio') body.innerHTML = `<div class="filedrop">${iconFor('audio')}<audio src="${raw}" controls autoplay style="margin-top:16px"></audio></div>`;
    else body.innerHTML = `<div class="filedrop">${iconFor(item.type)}<p style="margin-top:8px">${esc(item.name)}</p><p class="muted">Preview not available — download to open.</p></div>`;
    $('#previewName').textContent = item.name;
    if (item.type === 'image') {
      const c = document.createElement('button'); c.className = 'btn'; c.innerHTML = `${ICON_COPY} Copy`;
      c.onclick = () => handleCopyImage(item);
      actions.appendChild(c);
    }
    const a = document.createElement('a'); a.className = 'btn btn-primary'; a.href = `/api/download/${encodeURIComponent(item.name)}`; a.download = ''; a.innerHTML = `${ICON_DOWNLOAD} Download`;
    actions.appendChild(a);
  }
  showModal('#previewModal');
}

/* --------------------------------------------------------------- uploads */
function uploadFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const section = $('#uploads'), list = $('#uploadList');
  section.hidden = false;
  const item = document.createElement('div');
  item.className = 'upload-item';
  const label = files.length === 1 ? files[0].name : `${files.length} files`;
  const total = files.reduce((s, f) => s + f.size, 0);
  item.innerHTML = `<div class="up-row"><span class="up-name"></span>
    <span class="up-right"><span class="up-pct">0%</span>
    <button class="up-cancel" title="Cancel">${ICON_X}</button></span></div>
    <div class="progress"><i></i></div>`;
  item.querySelector('.up-name').textContent = label;
  list.prepend(item);
  const bar = item.querySelector('.progress > i'), pct = item.querySelector('.up-pct');
  const cancelBtn = item.querySelector('.up-cancel');

  // Upload one file per request so both the Node host and the phone host work.
  let sent = 0, idx = 0, canceled = false, currentXhr = null;

  function cancel() {
    canceled = true;
    try { currentXhr && currentXhr.abort(); } catch (e) {}
    item.remove(); if (!list.children.length) section.hidden = true;
    toast('Sending canceled', ICON_X);
  }
  cancelBtn.onclick = cancel;

  function fail() {
    pct.textContent = 'Failed'; pct.style.color = 'var(--danger)'; item.classList.add('up-failed');
    cancelBtn.innerHTML = ICON_RETRY; cancelBtn.title = 'Retry';
    cancelBtn.onclick = () => {
      pct.style.color = ''; item.classList.remove('up-failed');
      cancelBtn.innerHTML = ICON_X; cancelBtn.title = 'Cancel'; cancelBtn.onclick = cancel;
      next();
    };
  }

  function next() {
    if (canceled) return;
    if (idx >= files.length) {
      bar.style.width = '100%'; pct.textContent = '✓ Sent'; item.classList.add('up-done');
      cancelBtn.remove();
      toast(`Sent ${label} (${fmtSize(total)})`, ICON_CHECK);
      setTimeout(() => { item.remove(); if (!list.children.length) section.hidden = true; }, 2400);
      refreshItems();
      return;
    }
    const f = files[idx];
    const fd = new FormData();
    fd.append('files', f);
    fd.append('from', deviceName());
    const xhr = new XMLHttpRequest();
    currentXhr = xhr;
    xhr.open('POST', '/api/upload');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const p = Math.round(((sent + e.loaded) / total) * 100);
        bar.style.width = p + '%'; pct.textContent = p + '%';
      }
    };
    xhr.onload = () => {
      if (canceled) return;
      if (xhr.status >= 200 && xhr.status < 300) { sent += f.size; idx += 1; next(); }
      else fail();
    };
    xhr.onerror = () => { if (!canceled) fail(); };
    xhr.send(fd);
  }
  next();
}

/* ------------------------------------------------------------ text send */
async function sendText() {
  const ta = $('#textInput'); const content = ta.value;
  if (!content.trim()) return;
  const btn = $('#sendTextBtn'); btn.disabled = true;
  try {
    await fetch('/api/text', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, from: deviceName() }) });
    ta.value = ''; updateCharCount(); toast('Text shared', ICON_CHECK); refreshItems();
  } catch { toast('Failed to send text'); btn.disabled = false; }
}
function updateCharCount() {
  const n = $('#textInput').value.length;
  $('#charCount').textContent = `${n.toLocaleString()} character${n === 1 ? '' : 's'}`;
  $('#sendTextBtn').disabled = !$('#textInput').value.trim();
}

/* ------------------------------------------------------------- websocket */
let wasConnected = false;
function setConn(connected) {
  const dot = $('#statusDot');
  dot.classList.toggle('reconnecting', !connected);
  $('#pairBtn').title = connected ? 'Connect a device' : 'Reconnecting…';
}
function renderDevices() {
  const n = state.devices.length;
  $('#deviceCount').textContent = n;
  $('#devCount2').textContent = n;
  $('#statusDot').classList.toggle('online', n > 1);
  const list = $('#devicesList');
  list.innerHTML = '';
  state.devices.forEach((d) => {
    const li = document.createElement('li');
    const me = d.id === state.myId;
    li.className = 'device-row' + (me ? ' me' : '');
    li.innerHTML = `<span class="device-dot"></span><span class="device-name"></span>${me ? '<span class="device-tag">this device</span>' : ''}`;
    li.querySelector('.device-name').textContent = d.name;
    list.appendChild(li);
  });
}
function renderNearby() {
  const block = $('#nearbyBlock'), list = $('#nearbyList');
  const devs = state.nearby || [];
  block.hidden = devs.length === 0;
  list.innerHTML = '';
  devs.forEach((d) => {
    const li = document.createElement('li');
    li.className = 'device-row tappable';
    li.innerHTML = `<span class="device-dot"></span><span class="device-name"></span><span class="device-go">Open ›</span>`;
    li.querySelector('.device-name').textContent = d.name;
    li.onclick = () => { window.open(d.url, '_blank'); };
    list.appendChild(li);
  });
}

let wsFails = 0, polling = false;
// A phone host has no WebSocket server. If the socket never opens, fall back to
// HTTP polling so the exact same UI works whether a desktop or a phone is hosting.
function startPolling() {
  if (polling) return;
  polling = true;
  setConn(true);
  state.devices = [{ id: state.myId || 'me', name: deviceName() }];
  renderDevices();
  refreshItems();
  setInterval(refreshItems, 1500);
}
function connectWS() {
  if (polling) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?name=${encodeURIComponent(deviceName())}`);
  window._ws = ws;
  let opened = false;
  ws.onopen = () => { opened = true; wsFails = 0; setConn(true); if (wasConnected) toast('Reconnected', ICON_CHECK); wasConnected = true; };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'welcome') { state.myId = msg.id; setItems(msg.items); if (msg.nearby) { state.nearby = msg.nearby; renderNearby(); } }
    else if (msg.type === 'items') { setItems(msg.items); }
    else if (msg.type === 'devices') { state.devices = msg.devices; renderDevices(); }
    else if (msg.type === 'nearby') { state.nearby = msg.devices; renderNearby(); }
    else if (msg.type === 'received') {
      if (msg.from !== deviceName()) {
        const what = msg.kind === 'text' ? 'text' : `${msg.count} file(s)`;
        toast(`Received ${what} from ${msg.from}`, ICON_INBOX);
      }
      refreshItems();
    }
  };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
  ws.onclose = () => {
    setConn(false);
    if (opened) { setTimeout(connectWS, 1500); return; }   // server dropped → retry
    wsFails += 1;                                            // never opened
    if (wsFails >= 2) startPolling();                        // assume phone host
    else setTimeout(connectWS, 1200);
  };
}

/* --------------------------------------------------------------- pairing */
async function loadInfo() {
  const info = await (await fetch('/api/info')).json();
  $('#qrImg').src = info.qr || '';
  const short = info.url.replace('http://', '');
  const urlBtn = $('#connectUrl');
  urlBtn.innerHTML = `${ICON_COPY}<span></span>`;
  urlBtn.lastElementChild.textContent = short;
  urlBtn.onclick = async () => { (await copyToClipboard(info.url)) && toast('Address copied', ICON_CHECK); };
}

/* ---------------------------------------------------------------- modals */
function showModal(sel) { $(sel).hidden = false; }
function hideModal(el) { el.hidden = true; const v = el.querySelector('video,audio'); if (v) v.pause(); }
document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) hideModal(m); }));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.modal:not([hidden])').forEach(hideModal); });

/* ----------------------------------------------------------- composer tabs */
const indicator = $('#segIndicator');
document.querySelectorAll('.seg').forEach((seg) => {
  seg.onclick = () => {
    document.querySelectorAll('.seg').forEach((s) => s.classList.remove('active'));
    seg.classList.add('active');
    const tab = seg.dataset.tab;
    indicator.classList.toggle('right', tab === 'text');
    document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    if (tab === 'text') setTimeout(() => $('#textInput').focus(), 60);
  };
});

/* ------------------------------------------------------------- wire up */
$('#pickBtn').onclick = (e) => { e.stopPropagation(); $('#fileInput').click(); };
$('#dropZone').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = (e) => { uploadFiles(e.target.files); e.target.value = ''; };

$('#textInput').addEventListener('input', updateCharCount);
$('#textInput').addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') sendText(); });
$('#sendTextBtn').onclick = sendText;

$('#pairBtn').onclick = () => { refreshInstallHints(); showModal('#pairModal'); };
const nameInput = $('#deviceNameInput');
nameInput.value = deviceName();
let nameTimer;
nameInput.addEventListener('input', () => {
  clearTimeout(nameTimer);
  nameTimer = setTimeout(() => {
    const v = nameInput.value.trim() || 'Device';
    localStorage.setItem('offshare-name', v);
    if (window._ws && window._ws.readyState === 1) window._ws.send(JSON.stringify({ type: 'rename', name: v }));
    render();
  }, 400);
});

$('#filters').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip'); if (!chip) return;
  document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
  chip.classList.add('active'); state.filter = chip.dataset.filter; render();
});
$('#search').addEventListener('input', (e) => { state.query = e.target.value; render(); });

/* full-screen drag overlay */
const overlay = $('#dragOverlay');
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { dragDepth++; overlay.hidden = false; } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.hidden = true; });
window.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; overlay.hidden = true; if (e.dataTransfer?.files?.length) uploadFiles(e.dataTransfer.files); });

/* sticky header shadow on scroll */
const topbar = document.querySelector('.topbar');
const onScroll = () => topbar.classList.toggle('scrolled', window.scrollY > 4);
window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

/* theme */
const MOON = '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>';
const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
function applyTheme(t) {
  document.documentElement.dataset.theme = t; localStorage.setItem('offshare-theme', t);
  const icon = $('#themeIcon'); if (icon) icon.innerHTML = t === 'light' ? MOON : SUN;
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.content = t === 'light' ? '#f4f6fb' : '#090a12';
}
$('#themeBtn').onclick = () => applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
applyTheme(localStorage.getItem('offshare-theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));

/* ------------------------------------------------------- install / onboarding */
let deferredInstall = null;
const installRow = $('#installRow');
const installBtn = $('#installBtn');
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferredInstall = e; installRow.hidden = false;
});
window.addEventListener('appinstalled', () => { deferredInstall = null; installRow.hidden = true; toast('OffShare installed', ICON_CHECK); });
installBtn.onclick = async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice;
  deferredInstall = null; installRow.hidden = true;
};

// On phones (loaded over http on the LAN, so no auto install prompt),
// show manual "Add to Home screen" guidance instead.
function refreshInstallHints() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  $('#phoneHint').hidden = !(isMobile && !standalone && !deferredInstall);
}

/* first-run guided welcome */
function runOnboarding() {
  if (localStorage.getItem('offshare-onboarded')) return;
  const wn = $('#welcomeName');
  wn.value = deviceName();
  $('#welcomeDesktop').hidden = isMobile;
  $('#welcomePhone').hidden = !isMobile;
  showModal('#welcomeModal');
  $('#welcomeStart').onclick = () => {
    const v = wn.value.trim() || (isMobile ? 'Phone' : 'Desktop');
    localStorage.setItem('offshare-name', v);
    $('#deviceNameInput').value = v;
    if (window._ws?.readyState === 1) window._ws.send(JSON.stringify({ type: 'rename', name: v }));
    localStorage.setItem('offshare-onboarded', '1');
    hideModal($('#welcomeModal'));
    // Desktop: immediately show how to connect the phone.
    if (!isMobile) setTimeout(() => showModal('#pairModal'), 250);
  };
}

/* selection action bar */
$('#selClose').onclick = exitSelect;
$('#selDel').onclick = bulkDelete;
$('#selDl').onclick = bulkDownload;
$('#selAll').onclick = () => {
  const visible = state.items.filter(matches);
  const allSelected = visible.length > 0 && visible.every((it) => state.selected.has(keyOf(it)));
  if (allSelected) visible.forEach((it) => state.selected.delete(keyOf(it)));
  else visible.forEach((it) => state.selected.add(keyOf(it)));
  if (state.selected.size === 0) exitSelect(); else { render(); updateSelBar(); }
};

/* refresh button */
$('#refreshBtn').onclick = () => {
  const b = $('#refreshBtn'); b.classList.add('spinning');
  Promise.resolve(refreshItems()).finally(() => setTimeout(() => b.classList.remove('spinning'), 500));
};

/* pull-to-refresh (mobile) */
(() => {
  const ptr = $('#ptr'); if (!ptr) return;
  let startY = 0, pulling = false, dist = 0;
  const reset = () => { ptr.style.transition = 'transform .3s var(--ease), opacity .3s'; ptr.style.transform = ''; ptr.style.opacity = ''; setTimeout(() => { ptr.style.transition = ''; }, 320); };
  addEventListener('touchstart', (e) => { if (window.scrollY <= 0 && !state.selectMode) { startY = e.touches[0].clientY; pulling = true; dist = 0; } }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (!pulling) return;
    dist = e.touches[0].clientY - startY;
    if (dist > 0 && window.scrollY <= 0) {
      const d = Math.min(dist * 0.5, 84);
      ptr.style.transform = `translateX(-50%) translateY(${d}px)`;
      ptr.style.opacity = Math.min(d / 60, 1);
      ptr.classList.toggle('ready', d >= 58);
    }
  }, { passive: true });
  addEventListener('touchend', () => {
    if (!pulling) return; pulling = false;
    if (dist * 0.5 >= 58) { ptr.classList.add('spinning'); Promise.resolve(refreshItems()).finally(() => { ptr.classList.remove('spinning', 'ready'); reset(); }); }
    else reset();
  });
})();

/* dedicated Select button — reliable alternative to long-press */
$('#selectBtn').onclick = () => { if (state.selectMode) exitSelect(); else enterSelect(); };

/* connect by address (manual fallback when discovery is blocked) */
function normalizeAddr(raw) {
  let a = (raw || '').trim();
  if (!a) return null;
  if (!/^https?:\/\//i.test(a)) a = 'http://' + a;
  try { const u = new URL(a); if (!u.port) u.port = '3000'; return u.origin; } catch { return null; }
}
$('#manualGo').onclick = () => {
  const url = normalizeAddr($('#manualIp').value);
  if (!url) { toast('Enter a valid address like 192.168.1.5:3000'); return; }
  window.open(url, '_blank');
};
$('#manualIp').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#manualGo').click(); });

/* PWA */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

/* go */
refreshInstallHints();
runOnboarding();
updateCharCount();
async function loadNearby() {
  try { const r = await fetch('/api/nearby'); state.nearby = (await r.json()).devices || []; renderNearby(); } catch (e) {}
}
loadInfo();
refreshItems();
loadNearby();
setInterval(loadNearby, 3000);
connectWS();
