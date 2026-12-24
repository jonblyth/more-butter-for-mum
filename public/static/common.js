'use strict';
/* Shared by Mum's app and the admin app. */

const KEY = location.pathname.split('/')[2] || '';
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const imgUrl = (id) => (id ? `/img/${encodeURIComponent(id)}` : '');

async function apiFetch(path, opts = {}) {
  const res = await fetch(`/api/${path}`, {
    ...opts,
    headers: { 'x-key': KEY, ...(opts.headers || {}) },
  });
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try { msg = (await res.json()).error || msg; } catch {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res;
}

const getState = () => apiFetch('state').then((r) => r.json());

/* Run an operation on the server; resolves to { result, state }. */
function op(name, args = {}) {
  return apiFetch('do', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op: name, ...args }),
  }).then((r) => r.json());
}

/* Refresh from the server every so often while the page is visible. */
function startPolling(refresh, everyMs = 20000) {
  let timer;
  const tick = () => {
    clearTimeout(timer);
    if (document.visibilityState === 'visible') refresh();
    timer = setTimeout(tick, everyMs);
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
  window.addEventListener('online', tick);
  timer = setTimeout(tick, everyMs);
}

let toastTimer;
function toast(msg, { undo, kind = '' } = {}) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
  if (undo) el.querySelector('button').onclick = () => { undo(); el.remove(); };
  document.body.appendChild(el);
  toastTimer = setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3000);
}

function relDate(iso) {
  const d = new Date(iso);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const that = new Date(d); that.setHours(0, 0, 0, 0);
  const days = Math.round((today - that) / 86400000);
  let rel;
  if (days <= 0) rel = 'today';
  else if (days === 1) rel = 'yesterday';
  else if (days < 14) rel = `${days} days ago`;
  else if (days < 60) rel = `${Math.round(days / 7)} weeks ago`;
  else rel = `${Math.round(days / 30)} months ago`;
  const opts = { weekday: 'short', day: 'numeric', month: 'short' };
  if (d.getFullYear() !== today.getFullYear()) opts.year = 'numeric';
  return { rel, abs: d.toLocaleDateString('en-GB', opts) };
}
