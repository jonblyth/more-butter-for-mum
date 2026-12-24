'use strict';
/* "Sort Mother Out": the shared list, house walk-round, products and history. */

let S = null;
const NEW_LOC = '__new__';
const app = $('#app');
const byName = (a, b) => a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base' });

/* ---------- derived lookups (rebuilt on every state change) ---------- */
let P = new Map(), L = new Map(), CHK = new Set(), CAT = new Map();
function index() {
  P = new Map(S.products.map((p) => [p.id, p]));
  L = new Map(S.list.map((l) => [l.product_id, l]));
  CHK = new Set(S.checks);
  CAT = new Map(S.categories.map((c) => [c.id, c]));
}
const qtyOf = (id) => L.get(id)?.qty || 0;

function setState(next) { S = next; index(); render(); }

async function run(name, args = {}) {
  try {
    const res = await op(name, args);
    setState(res.state);
    return res.result;
  } catch (err) {
    toast(err.message, { kind: 'error' });
    throw err;
  }
}

async function refresh() {
  const busy = reorderCat || orderPending || document.querySelector('dialog[open]') || app.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  if (busy && S) return;
  try {
    const next = await getState();
    if (JSON.stringify(next) !== JSON.stringify(S)) setState(next);
  } catch (err) {
    if (!S) app.innerHTML = `<p class="empty">${err.status === 403 ? 'This link is not valid.' : "Can't reach the server. Check your connection."}</p>`;
  }
}

/* ---------- small helpers ---------- */
function lastBought(id) {
  for (const shop of S.shops) {
    const line = shop.items.find((l) => l.product_id === id);
    if (line) return { date: shop.date, qty: line.qty };
  }
  return null;
}
function lastBoughtText(id) {
  const lb = lastBought(id);
  if (!lb) return 'Never bought';
  const { rel, abs } = relDate(lb.date);
  return `Last bought ${rel} (${abs}) · ×${lb.qty}`;
}

function aisleKey(aisle) {
  const a = (aisle || '').trim();
  if (!a) return [2, 0, ''];
  const m = a.match(/^(\d+)/);
  return m ? [0, parseInt(m[1], 10), a.toLowerCase()] : [1, 0, a.toLowerCase()];
}
function compareAisles(a, b) {
  const ka = aisleKey(a), kb = aisleKey(b);
  for (let i = 0; i < 3; i++) { if (ka[i] < kb[i]) return -1; if (ka[i] > kb[i]) return 1; }
  return 0;
}
const aisleLabel = (a) => (/^\d/.test(a) ? `Aisle ${a}` : a);

function thumb(p) {
  const cat = CAT.get(p.category_id);
  if (p.image_id) return `<span class="thumb"><img src="${imgUrl(p.image_id)}" alt="" loading="lazy"></span>`;
  return cat ? `<span class="thumb ph-only"><span class="ph">${esc(cat.emoji)}</span></span>` : '';
}

function locationOptions(selected, { includeNone = false, placeholder = null } = {}) {
  let html = '';
  if (placeholder) html += `<option value="" selected disabled>${esc(placeholder)}</option>`;
  if (includeNone) html += `<option value="" ${!selected ? 'selected' : ''}>— No location —</option>`;
  html += S.locations.map((l) => `<option value="${esc(l)}" ${l === selected ? 'selected' : ''}>${esc(l)}</option>`).join('');
  html += `<option value="${NEW_LOC}">+ New location…</option>`;
  return html;
}
const MISC = '__misc__';
function categoryOptions(selected, misc = false) {
  return `<option value="${MISC}" ${!selected && misc ? 'selected' : ''}>✨ Special request (sort out later)</option>` +
    `<option value="" ${!selected && !misc ? 'selected' : ''}>— Not shown to Mum —</option>` +
    S.categories.map((c) => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.emoji)} ${esc(c.name)}</option>`).join('');
}

async function askNewLocation() {
  const name = (prompt('Name of the new location (e.g. Under the sink):') || '').trim();
  if (!name) return null;
  const existing = S.locations.find((l) => l.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  await run('location.add', { name });
  return name;
}

/* ================================================================== */
/* List (shop) page                                                    */
/* ================================================================== */
function renderShop() {
  const items = S.list.map((l) => P.get(l.product_id)).filter(Boolean);
  const got = items.filter((p) => L.get(p.id).in_basket).length;
  const fromMum = S.list.filter((l) => l.added_by === 'mum').length;

  $('#page-title').textContent = 'Shopping list';
  $('#page-sub').textContent = items.length
    ? `${got} of ${items.length} in the basket${fromMum ? ` · ${fromMum} chosen by Mum` : ''}`
    : '';

  let html = `
    <form class="card add-form" id="quick-add" autocomplete="off">
      <input name="name" list="product-names" placeholder="Add something to the list…" required>
      <button class="primary">Add</button>
    </form>`;

  if (!items.length) {
    $('#app').innerHTML = html + `<p class="empty">The list is empty.<br>Mum's choices appear here as she makes them, or <a href="#house">walk round the house</a>.</p>`;
    return;
  }

  const groups = new Map();
  items.sort((a, b) => compareAisles(a.aisle, b.aisle) || byName(a, b)).forEach((p) => {
    const key = (p.aisle || '').trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  });

  html += `<div class="progress"><div style="width:${(100 * got) / items.length}%"></div></div>`;
  for (const [aisle, list] of groups) {
    html += `
      <section class="section ${aisle ? '' : 'unplaced'}">
        <h2>${esc(aisle ? aisleLabel(aisle) : 'No aisle yet')} <span class="count">${list.length}</span></h2>
        <ul class="items">${list.map((p) => shopRow(p, !aisle)).join('')}</ul>
      </section>`;
  }
  html += `<div class="finish-bar"><button class="primary" data-act="finish">Finish shop &amp; save</button></div>`;
  $('#app').innerHTML = html;
}

function shopRow(p, noAisle) {
  const l = L.get(p.id);
  const cat = CAT.get(p.category_id);
  const where = [cat ? `${cat.emoji} ${cat.name}` : p.misc ? '✨ Special request' : '', p.location].filter(Boolean).join(' · ');
  return `
    <li class="item shop-item ${l.in_basket ? 'got' : ''}" data-act="tick" data-id="${esc(p.id)}">
      <span class="tick">${l.in_basket ? '✓' : ''}</span>
      ${thumb(p)}
      <div class="info">
        <div class="name">${esc(p.name)}${l.added_by === 'mum' ? '<span class="from-mum">MUM</span>' : ''}</div>
        <div class="meta">${esc(where || lastBoughtText(p.id))}</div>
      </div>
      <button class="qty-chip" data-act="qty" data-id="${esc(p.id)}" aria-label="Quantity">×${l.qty}</button>
      ${noAisle ? '' : `<button class="aisle-chip" data-act="aisle" data-id="${esc(p.id)}">${esc(aisleLabel(p.aisle))}</button>`}
      <button class="more" data-act="edit" data-id="${esc(p.id)}" aria-label="Edit ${esc(p.name)}">⋯</button>
      ${noAisle ? `
        <form class="aisle-setter" data-id="${esc(p.id)}" autocomplete="off">
          <input name="aisle" list="aisle-list" placeholder="Which aisle? e.g. 7 or Bakery">
          <button>Set</button>
        </form>` : ''}
    </li>`;
}

async function finishShop() {
  const got = S.list.filter((l) => l.in_basket && P.get(l.product_id));
  if (!got.length) { alert('Nothing is ticked off yet. Tick items as you put them in the basket.'); return; }
  const missing = S.list.length - got.length;
  const msg = `Save this shop with ${got.length} item(s)?` +
    (missing ? `\n\n${missing} item(s) not ticked will stay on the list for next time.` : '');
  if (!confirm(msg)) return;
  await run('shop.finish');
  location.hash = '#more';
  toast('Shop saved');
}

/* ================================================================== */
/* House page                                                          */
/* ================================================================== */
function houseRow(p) {
  const qty = qtyOf(p.id);
  const dismissed = CHK.has(p.id);
  let controls;
  if (dismissed) controls = `<button data-act="undismiss" data-id="${esc(p.id)}">Undo</button>`;
  else if (qty > 0) controls = `
      <span class="stepper">
        <button data-act="dec" data-id="${esc(p.id)}" aria-label="Fewer">−</button>
        <span class="qty">${qty}</span>
        <button data-act="inc" data-id="${esc(p.id)}" aria-label="More">+</button>
      </span>`;
  else controls = `
      <button class="enough" data-act="dismiss" data-id="${esc(p.id)}">Enough</button>
      <button class="need" data-act="inc" data-id="${esc(p.id)}">Need</button>`;
  const placer = !p.location || !S.locations.includes(p.location)
    ? `<div class="placer"><select data-act="place" data-id="${esc(p.id)}">${locationOptions('', { placeholder: 'Choose where it lives…' })}</select></div>`
    : '';
  return `
    <li class="item ${qty > 0 ? 'needed' : ''}">
      ${thumb(p)}
      <div class="info">
        <div class="name">${esc(p.name)}${L.get(p.id)?.added_by === 'mum' ? '<span class="from-mum">MUM</span>' : ''}</div>
        <div class="meta">${esc(lastBoughtText(p.id))}</div>
      </div>
      <div class="controls">
        ${controls}
        <button class="more" data-act="edit" data-id="${esc(p.id)}" aria-label="Edit ${esc(p.name)}">⋯</button>
      </div>
      ${placer}
    </li>`;
}

function houseSection(title, items, extraClass = '') {
  const active = items.filter((p) => !CHK.has(p.id)).sort(byName);
  const done = items.filter((p) => CHK.has(p.id)).sort(byName);
  const needed = items.filter((p) => qtyOf(p.id) > 0).length;
  const toCheck = active.filter((p) => !qtyOf(p.id)).length;
  const bits = [];
  if (needed) bits.push(`${needed} needed`);
  if (toCheck) bits.push(`${toCheck} to check`);
  if (!bits.length && items.length) bits.push('all checked ✓');
  return `
    <section class="section ${extraClass}">
      <h2>${esc(title)} <span class="count">${bits.join(' · ')}</span></h2>
      ${active.length ? `<ul class="items">${active.map(houseRow).join('')}</ul>` : ''}
      ${done.length ? `
        <details class="dismissed">
          <summary>${done.length} with enough</summary>
          <ul class="items">${done.map(houseRow).join('')}</ul>
        </details>` : ''}
    </section>`;
}

function renderHouse() {
  const placed = (p) => p.location && S.locations.includes(p.location);
  // Products in Mum's categories only appear here once they're given a location.
  const unplaced = S.products.filter((p) => !placed(p) && !p.category_id && !p.misc);
  const hiddenCat = S.products.filter((p) => !placed(p) && p.category_id).length;

  $('#page-title').textContent = 'Sort Mother Out';
  $('#page-sub').textContent = S.list.length ? `${S.list.length} item${S.list.length === 1 ? '' : 's'} on the list` : 'Walk round and check what she needs';

  let html = `
    <form class="card add-form" id="house-add" autocomplete="off">
      <input name="name" list="product-names" placeholder="Add a new item…" required>
      <select name="location">${locationOptions('', { includeNone: true })}</select>
      <button class="primary">Add</button>
    </form>`;

  if (!S.products.length) html += `<p class="empty">No items yet.<br>Add things above as you spot what Mum needs — they'll be remembered for next time.</p>`;
  if (unplaced.length) html += houseSection('Needs a location', unplaced, 'unplaced');
  for (const loc of S.locations) {
    const inLoc = S.products.filter((p) => p.location === loc);
    if (inLoc.length) html += houseSection(loc, inLoc);
  }
  const emptyLocs = S.locations.filter((loc) => !S.products.some((p) => p.location === loc));
  if (S.products.length && emptyLocs.length) html += `<p class="muted small">Empty locations: ${emptyLocs.map(esc).join(', ')}</p>`;
  if (hiddenCat) html += `<p class="muted small">${hiddenCat} of Mum's picture items have no house location, so they aren't shown here. Give them one with ⋯ on the Products page.</p>`;
  if (S.list.length) html += `<div class="finish-bar"><a class="btn primary" href="#shop" style="text-align:center;text-decoration:none;padding:13px">Go shopping → (${S.list.length})</a></div>`;
  $('#app').innerHTML = html;
}

/* ================================================================== */
/* Products page                                                       */
/* ================================================================== */
function pcard(p) {
  return `
    <button type="button" class="pcard ${p.image_id ? '' : 'nopic'}" data-act="edit" data-id="${esc(p.id)}">
      <span class="img">${p.image_id ? `<img src="${imgUrl(p.image_id)}" alt="" loading="lazy">` : '<span class="ph">📷</span>'}</span>
      <span class="pn">${esc(p.name)}${qtyOf(p.id) ? ` <span class="muted">· ×${qtyOf(p.id)}</span>` : ''}</span>
    </button>`;
}

function renderProducts() {
  const total = S.products.filter((p) => p.category_id).length;
  const noPic = S.products.filter((p) => p.category_id && !p.image_id).length;
  $('#page-title').textContent = "Mum's pictures";
  $('#page-sub').textContent = `${total} item${total === 1 ? '' : 's'} on Mum's phone${noPic ? ` · ${noPic} without a picture` : ''}`;

  const misc = S.products.filter((p) => p.misc).sort(byName);
  let html = `<div class="chips">${misc.length ? `<a href="#products" data-act="jump" data-id="misc">✨ Special requests (${misc.length})</a>` : ''}${S.categories.map((c) => `<a href="#products" data-act="jump" data-id="${esc(c.id)}">${esc(c.emoji)} ${esc(c.name)}</a>`).join('')}</div>`;

  if (misc.length) {
    html += `
      <section class="section misc" id="cat-misc">
        <div class="cat-head" style="--c:#d9a514">
          <span class="dot"></span>
          <h2>✨ Special requests <span class="count">${misc.length}</span></h2>
        </div>
        <p class="muted small">Things Mum typed in herself. Tap one to give it a category (and a picture) so it shows on her phone next time.</p>
        <div class="pgrid">${misc.map(pcard).join('')}</div>
      </section>`;
  }

  S.categories.forEach((c, i) => {
    const items = catItems(c.id); // already in Mum's order
    const reordering = reorderCat === c.id;
    html += `
      <section class="section ${reordering ? 'reordering' : ''}" id="cat-${esc(c.id)}">
        <div class="cat-head" style="--c:${esc(c.colour)}">
          <span class="dot"></span>
          <h2>${esc(c.emoji)} ${esc(c.name)} <span class="count">${items.length}</span></h2>
          ${reordering ? '' : `
          <button data-act="cat-up" data-idx="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move category up">↑</button>
          <button data-act="cat-down" data-idx="${i}" ${i === S.categories.length - 1 ? 'disabled' : ''} aria-label="Move category down">↓</button>
          <button data-act="cat-edit" data-id="${esc(c.id)}">Edit</button>`}
        </div>
        ${reordering ? reorderList(c, items) : `
        <div class="pgrid">
          ${items.map(pcard).join('')}
          <button type="button" class="pcard addcard" data-act="new-product" data-id="${esc(c.id)}"><span class="img">＋</span><span class="pn">Add item</span></button>
        </div>
        ${items.length > 1 ? `<button class="link small" data-act="ro-start" data-id="${esc(c.id)}">↕ Change the order</button>` : ''}`}
      </section>`;
  });

  const others = S.products.filter((p) => !p.category_id && !p.misc).sort(byName);
  html += `
    <section class="section">
      <details>
        <summary><strong>Not shown to Mum</strong> <span class="muted small">(${others.length}) — house items without a category</span></summary>
        <div class="pgrid">${others.map(pcard).join('')}</div>
      </details>
    </section>
    <div class="finish-bar"><button data-act="cat-new">+ New category</button></div>`;
  $('#app').innerHTML = html;
}

/* ---------- reordering items within a category ---------- */
let reorderCat = null;
let orderTimer = null, orderPending = null, orderSeq = 0;
const catItems = (catId) => S.products.filter((p) => p.category_id === catId);

function reorderList(c, items) {
  const rows = items.map((p, k) => `
    <li class="ro-row" data-id="${esc(p.id)}">
      <span class="handle" title="Drag to move" aria-hidden="true">☰</span>
      ${thumb(p)}
      <span class="ro-name">${esc(p.name)}</span>
      <button data-act="mv-up" ${k === 0 ? 'disabled' : ''} aria-label="Move ${esc(p.name)} up">↑</button>
      <button data-act="mv-down" ${k === items.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(p.name)} down">↓</button>
    </li>`).join('');
  return `
    <p class="muted small">Drag ☰ or use the arrows. Mum sees them in this order, left to right, row by row.</p>
    <ol class="reorder" data-cat="${esc(c.id)}">${rows}</ol>
    <div class="row ro-actions">
      <button data-act="ro-az" data-id="${esc(c.id)}">Sort A–Z</button>
      <span class="spacer"></span>
      <button class="primary" data-act="ro-done">Done</button>
    </div>`;
}

/* Show the new order straight away, then save it (batched while you keep moving things). */
function applyOrder(catId, ids) {
  const positions = [];
  S.products.forEach((p, i) => { if (p.category_id === catId) positions.push(i); });
  if (ids.length !== positions.length) return;
  const byId = new Map(S.products.map((p) => [p.id, p]));
  ids.forEach((id, k) => { S.products[positions[k]] = byId.get(id); });
  index();
  render();
  clearTimeout(orderTimer);
  orderPending = ids;
  orderTimer = setTimeout(flushOrder, 600);
}

async function flushOrder() {
  clearTimeout(orderTimer);
  if (!orderPending) return;
  const ids = orderPending, seq = ++orderSeq;
  orderPending = null;
  try {
    const res = await op('product.order', { ids });
    if (seq === orderSeq && !orderPending) setState(res.state);
  } catch (err) {
    toast(`Couldn't save the order: ${err.message}`, { kind: 'error' });
    getState().then(setState).catch(() => {});
  }
}

function endReorder() {
  if (!reorderCat) return;
  reorderCat = null;
  flushOrder();
}

// Drag by the ☰ handle (works with mouse and touch).
let drag = null;
app.addEventListener('pointerdown', (e) => {
  const handle = e.target.closest('.reorder .handle');
  if (!handle) return;
  e.preventDefault();
  const row = handle.closest('.ro-row');
  drag = { row, list: row.parentElement, pointerId: e.pointerId };
  row.classList.add('dragging');
  handle.setPointerCapture(e.pointerId);
});
app.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  e.preventDefault();
  const y = e.clientY;
  const others = [...drag.list.children].filter((r) => r !== drag.row);
  const before = others.find((r) => { const b = r.getBoundingClientRect(); return y < b.top + b.height / 2; });
  if (before) { if (drag.row.nextElementSibling !== before) drag.list.insertBefore(drag.row, before); }
  else if (drag.list.lastElementChild !== drag.row) drag.list.appendChild(drag.row);
  if (y < 90) window.scrollBy(0, -10);
  else if (y > window.innerHeight - 140) window.scrollBy(0, 10);
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const { row, list } = drag;
  drag = null;
  row.classList.remove('dragging');
  const ids = [...list.children].map((r) => r.dataset.id);
  const cat = list.dataset.cat;
  if (ids.join() !== catItems(cat).map((p) => p.id).join()) applyOrder(cat, ids);
}
app.addEventListener('pointerup', endDrag);
app.addEventListener('pointercancel', endDrag);

/* ================================================================== */
/* More page: Mum's link, history, locations, backup                   */
/* ================================================================== */
function renderMore() {
  $('#page-title').textContent = 'More';
  $('#page-sub').textContent = `${S.shops.length} previous shop${S.shops.length === 1 ? '' : 's'}`;
  const mumLink = S.mum_path ? location.origin + S.mum_path : '';

  let html = `
    <section class="section">
      <h2>Mum's link</h2>
      <div class="card">
        <p class="small muted" style="margin-top:0">Open this on Mum's phone, then Share → <strong>Add to Home Screen</strong>. Anyone with this link can change her list, so only give it to her.</p>
        <div class="linkbox">${esc(mumLink)}</div>
        <div class="row" style="margin-top:8px">
          <button data-act="copy-link">Copy</button>
          ${navigator.share ? '<button data-act="share-link">Share…</button>' : ''}
          <a class="btn" href="${esc(mumLink)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:inline-flex;align-items:center">See Mum's view</a>
        </div>
      </div>
    </section>

    <section class="section"><h2>Previous shops</h2>`;
  if (!S.shops.length) html += `<p class="muted small">No shops saved yet. Finish a shop on the List page and it will appear here.</p>`;
  html += S.shops.map((s) => {
    const { rel, abs } = relDate(s.date);
    return `
      <details class="card shop-log">
        <summary>${esc(abs)} <span class="muted small">— ${esc(rel)}, ${s.items.length} item${s.items.length === 1 ? '' : 's'}</span></summary>
        <ul>${s.items.map((l) => `<li>${esc(l.name)}${l.qty > 1 ? ` ×${l.qty}` : ''}</li>`).join('')}</ul>
        <p><button class="link danger" data-act="del-shop" data-id="${esc(s.id)}">Delete this shop</button></p>
      </details>`;
  }).join('');
  html += `</section>

    <section class="section">
      <h2>Locations in the house</h2>
      <p class="muted small">Put them in the order you walk round.</p>
      <div class="card">
        ${S.locations.map((l, idx) => `
          <div class="loc-row">
            <span>${esc(l)}</span>
            <button data-act="loc-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
            <button data-act="loc-down" data-idx="${idx}" ${idx === S.locations.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
            <button data-act="loc-rename" data-idx="${idx}">Rename</button>
            <button data-act="loc-del" data-idx="${idx}" class="danger" aria-label="Delete">✕</button>
          </div>`).join('')}
        <div class="row" style="margin-top:8px"><button data-act="loc-add">+ Add location</button></div>
      </div>
    </section>

    <section class="section">
      <h2>Backup</h2>
      <p class="muted small">Everything is saved online and shared with Mum's phone. A backup file includes the pictures. You can also import a backup from the first, phone-only version of this app.</p>
      <div class="card row">
        <button data-act="export">Export backup</button>
        <label class="btn" style="display:inline-flex;align-items:center">Import backup
          <input type="file" id="import-file" accept="application/json,.json" hidden>
        </label>
      </div>
      <p><button class="link" data-act="reset-walk">Clear the whole list and start the walk-round again</button></p>
    </section>`;
  $('#app').innerHTML = html;
}

/* ================================================================== */
/* Pictures                                                            */
/* ================================================================== */
function processImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const max = 600;
      const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read that picture'))), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file isn't a picture I can read")); };
    img.src = url;
  });
}

async function blobFromLink(link) {
  const res = await apiFetch(`fetch-image?url=${encodeURIComponent(link)}`);
  return res.blob();
}

async function uploadImage(blob) {
  const res = await apiFetch('image', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob });
  return (await res.json()).id;
}

/* ================================================================== */
/* Product dialog                                                      */
/* ================================================================== */
const pDialog = $('#product-dialog');
const pForm = $('#product-form');
let editing = null; // { id, image_id, blob, blobUrl }

function showPreview() {
  const box = $('#pic-preview');
  if (editing.blobUrl) box.innerHTML = `<img src="${editing.blobUrl}" alt="">`;
  else if (editing.image_id) box.innerHTML = `<img src="${imgUrl(editing.image_id)}" alt="">`;
  else box.innerHTML = 'No picture yet';
  $('#pic-remove').hidden = !(editing.blobUrl || editing.image_id);
}

async function setPicture(blobPromise) {
  const box = $('#pic-preview');
  box.textContent = 'Loading…';
  try {
    const blob = await processImage(await blobPromise);
    if (editing.blobUrl) URL.revokeObjectURL(editing.blobUrl);
    editing.blob = blob;
    editing.blobUrl = URL.createObjectURL(blob);
  } catch (err) {
    toast(err.message, { kind: 'error' });
  }
  showPreview();
}

function openProduct(id, { category_id = '' } = {}) {
  const p = id ? P.get(id) : null;
  editing = { id: p?.id || null, image_id: p?.image_id || null, blob: null, blobUrl: null };
  $('#product-dialog-title').textContent = p ? 'Edit item' : 'New item';
  pForm.pname.value = p?.name || '';
  pForm.category.innerHTML = categoryOptions(p ? p.category_id : category_id, !!p?.misc);
  pForm.location.innerHTML = locationOptions(p?.location || '', { includeNone: true });
  pForm.aisle.value = p?.aisle || '';
  pForm.addtolist.checked = p ? qtyOf(p.id) > 0 : false;
  pForm.addtolist.parentElement.lastChild.textContent = p ? ' On the list' : ' Put it on the list now';
  $('#product-delete').hidden = !p;
  $('#pic-file').value = '';
  showPreview();
  pDialog.showModal();
  if (!p) pForm.pname.focus();
}

function closeProduct() {
  if (editing?.blobUrl) URL.revokeObjectURL(editing.blobUrl);
  editing = null;
  pDialog.close();
}

$('#pic-file').addEventListener('change', (e) => { if (e.target.files[0]) setPicture(Promise.resolve(e.target.files[0])); });
$('#pic-link').addEventListener('click', () => {
  const link = (prompt("Paste the picture's web address\n(right-click the picture → Copy Image Address):") || '').trim();
  if (link) setPicture(blobFromLink(link));
});
$('#pic-remove').addEventListener('click', () => {
  if (editing.blobUrl) URL.revokeObjectURL(editing.blobUrl);
  editing.blob = null; editing.blobUrl = null; editing.image_id = null;
  showPreview();
});

// Paste a copied picture (or picture link) anywhere in the dialog.
document.addEventListener('paste', (e) => {
  if (!pDialog.open || !editing) return;
  const items = [...(e.clipboardData?.items || [])];
  const file = items.find((i) => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
  if (file) { e.preventDefault(); setPicture(Promise.resolve(file)); return; }
  const text = e.clipboardData?.getData('text/plain')?.trim();
  if (text && /^https?:\/\/\S+$/.test(text) && document.activeElement?.name !== 'pname') {
    e.preventDefault();
    setPicture(blobFromLink(text));
  }
});

// Drag a picture (from a file or another browser tab) onto the preview.
const preview = $('#pic-preview');
preview.addEventListener('dragover', (e) => { e.preventDefault(); preview.classList.add('drag'); });
preview.addEventListener('dragleave', () => preview.classList.remove('drag'));
preview.addEventListener('drop', (e) => {
  e.preventDefault();
  preview.classList.remove('drag');
  const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
  if (file) return setPicture(Promise.resolve(file));
  const link = (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')).split('\n')[0].trim();
  if (/^https?:\/\//.test(link)) setPicture(blobFromLink(link));
});

pForm.location.addEventListener('change', async () => {
  if (pForm.location.value !== NEW_LOC) return;
  const keep = P.get(editing?.id)?.location || '';
  const loc = await askNewLocation().catch(() => null);
  pForm.location.innerHTML = locationOptions(loc || keep, { includeNone: true });
});

pForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.submitter?.value === 'cancel') return closeProduct();
  const saveBtn = $('#product-save');
  saveBtn.disabled = true;
  try {
    let image_id = editing.image_id;
    if (editing.blob) image_id = await uploadImage(editing.blob);
    const fields = {
      name: pForm.pname.value.trim(),
      category_id: pForm.category.value && pForm.category.value !== MISC ? pForm.category.value : null,
      misc: pForm.category.value === MISC ? 1 : 0,
      location: pForm.location.value === NEW_LOC ? '' : pForm.location.value,
      aisle: pForm.aisle.value.trim(),
      image_id,
    };
    if (editing.id) {
      await run('product.update', { id: editing.id, fields });
      const want = pForm.addtolist.checked, has = qtyOf(editing.id) > 0;
      if (want !== has) await run('list.set', { product_id: editing.id, qty: want ? 1 : 0 });
    } else {
      await run('product.add', { ...fields, qty: pForm.addtolist.checked ? 1 : 0 });
    }
    closeProduct();
  } catch (err) {
    if (!err.status) toast(err.message, { kind: 'error' });
  } finally {
    saveBtn.disabled = false;
  }
});

$('#product-delete').addEventListener('click', async () => {
  const p = P.get(editing?.id);
  if (!p || !confirm(`Delete "${p.name}"? Past shops will still show it.`)) return;
  await run('product.delete', { id: p.id }).catch(() => {});
  closeProduct();
});

pDialog.addEventListener('cancel', () => { if (editing?.blobUrl) URL.revokeObjectURL(editing.blobUrl); editing = null; });

/* ================================================================== */
/* Category dialog                                                     */
/* ================================================================== */
const cDialog = $('#category-dialog');
const cForm = $('#category-form');
let editingCat = null;

function openCategory(id) {
  const c = id ? CAT.get(id) : null;
  editingCat = c?.id || null;
  $('#category-dialog-title').textContent = c ? 'Edit category' : 'New category';
  cForm.cname.value = c?.name || '';
  cForm.emoji.value = c?.emoji || '';
  cForm.colour.value = c?.colour || '#ffb703';
  $('#category-delete').hidden = !c;
  cDialog.showModal();
}

cForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.submitter?.value === 'cancel') return cDialog.close();
  const args = { name: cForm.cname.value.trim(), emoji: cForm.emoji.value.trim(), colour: cForm.colour.value };
  try {
    if (editingCat) await run('category.update', { id: editingCat, ...args });
    else await run('category.add', args);
    cDialog.close();
  } catch {}
});

$('#category-delete').addEventListener('click', async () => {
  const c = CAT.get(editingCat);
  if (!c) return;
  const n = S.products.filter((p) => p.category_id === c.id).length;
  if (!confirm(`Delete the "${c.name}" category?${n ? `\n\nIts ${n} item(s) will be kept, but won't show on Mum's phone.` : ''}`)) return;
  await run('category.delete', { id: c.id }).catch(() => {});
  cDialog.close();
});

/* ================================================================== */
/* Events                                                              */
/* ================================================================== */
function swap(arr, i, j) { const a = [...arr]; [a[i], a[j]] = [a[j], a[i]]; return a; }

app.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT' || el.tagName === 'FORM') return;
  if (e.target.closest('form.aisle-setter')) return;
  const { act, id } = el.dataset;
  const idx = Number(el.dataset.idx);
  const p = P.get(id);

  try {
    switch (act) {
      case 'inc': await run('list.set', { product_id: id, qty: qtyOf(id) + 1 }); break;
      case 'dec': await run('list.set', { product_id: id, qty: qtyOf(id) - 1 }); break;
      case 'dismiss':
        await run('check.set', { product_id: id, on: true });
        toast(`${p.name}: has enough`, { undo: () => run('check.set', { product_id: id, on: false }) });
        break;
      case 'undismiss': await run('check.set', { product_id: id, on: false }); break;
      case 'edit': e.stopPropagation(); openProduct(id); break;
      case 'tick': await run('list.basket', { product_id: id, on: !L.get(id)?.in_basket }); break;
      case 'qty': {
        e.stopPropagation();
        const v = prompt(`How many ${p.name}? (0 takes it off the list)`, qtyOf(id));
        if (v !== null && v.trim() !== '' && !isNaN(v)) await run('list.set', { product_id: id, qty: Number(v) });
        break;
      }
      case 'aisle': {
        e.stopPropagation();
        const v = prompt(`Aisle for ${p.name} (number or name, blank to clear):`, p.aisle || '');
        if (v !== null) await run('product.update', { id, fields: { aisle: v } });
        break;
      }
      case 'finish': await finishShop(); break;
      case 'new-product': openProduct(null, { category_id: id }); break;
      case 'ro-start': endReorder(); reorderCat = id; render(); break;
      case 'ro-done': endReorder(); render(); break;
      case 'ro-az': applyOrder(id, [...catItems(id)].sort(byName).map((x) => x.id)); break;
      case 'mv-up':
      case 'mv-down': {
        const cat = el.closest('.reorder').dataset.cat;
        const ids = catItems(cat).map((x) => x.id);
        const i = ids.indexOf(el.closest('.ro-row').dataset.id);
        applyOrder(cat, swap(ids, i, act === 'mv-up' ? i - 1 : i + 1));
        break;
      }
      case 'jump': e.preventDefault(); document.getElementById(`cat-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); break;
      case 'cat-edit': openCategory(id); break;
      case 'cat-new': openCategory(null); break;
      case 'cat-up':
      case 'cat-down':
        await run('category.order', { ids: swap(S.categories.map((c) => c.id), idx, act === 'cat-up' ? idx - 1 : idx + 1) });
        break;
      case 'copy-link':
        await navigator.clipboard.writeText(location.origin + S.mum_path);
        toast("Mum's link copied");
        break;
      case 'share-link':
        navigator.share({ title: 'Shopping', url: location.origin + S.mum_path }).catch(() => {});
        break;
      case 'del-shop':
        if (confirm('Delete this shop from the history?')) await run('shop.delete', { id });
        break;
      case 'loc-up':
      case 'loc-down':
        await run('location.order', { names: swap(S.locations, idx, act === 'loc-up' ? idx - 1 : idx + 1) });
        break;
      case 'loc-rename': {
        const from = S.locations[idx];
        const to = (prompt('Rename location:', from) || '').trim();
        if (to && to !== from) await run('location.rename', { from, to });
        break;
      }
      case 'loc-del': {
        const name = S.locations[idx];
        const n = S.products.filter((x) => x.location === name).length;
        if (confirm(`Delete "${name}"?${n ? `\n\n${n} item(s) will move to "Needs a location".` : ''}`)) await run('location.delete', { name });
        break;
      }
      case 'loc-add': await askNewLocation(); break;
      case 'export': await exportData(); break;
      case 'reset-walk':
        if (confirm('Clear the whole list (including what Mum chose) and all "enough" marks?')) await run('walk.reset');
        break;
    }
  } catch { /* already shown as a toast */ }
});

app.addEventListener('change', async (e) => {
  const el = e.target;
  try {
    if (el.matches('select[data-act="place"]')) {
      let loc = el.value;
      if (loc === NEW_LOC) loc = await askNewLocation();
      if (loc) await run('product.update', { id: el.dataset.id, fields: { location: loc } });
      else render();
    } else if (el.matches('#house-add select[name=location]') && el.value === NEW_LOC) {
      const loc = await askNewLocation();
      const sel = $('#house-add select[name=location]');
      if (sel) sel.value = loc || '';
    } else if (el.id === 'import-file' && el.files[0]) {
      await importData(el.files[0]);
    }
  } catch {}
});

app.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    if (f.id === 'quick-add' || f.id === 'house-add') {
      const name = f.name.value.trim();
      const loc = f.location && f.location.value !== NEW_LOC ? f.location.value : '';
      const r = await run('list.addByName', { name, location: loc });
      if (r?.existed) toast(`${r.name} is on the list`);
      const input = $(`#${f.id} input[name=name]`);
      const sel = $(`#${f.id} select[name=location]`);
      if (sel) sel.value = loc;
      input?.focus();
    } else if (f.classList.contains('aisle-setter')) {
      const v = f.aisle.value.trim();
      if (v) await run('product.update', { id: f.dataset.id, fields: { aisle: v } });
    }
  } catch {}
});

/* ---------- backup ---------- */
async function exportData() {
  const res = await apiFetch('export');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `more-butter-for-mum-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importData(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { alert("That file isn't a backup."); return; }
  const full = data?.app === 'more-butter-for-mum';
  const msg = full
    ? 'Replace EVERYTHING (products, pictures, list, history) with this backup?'
    : 'Add the items, locations and history from the old phone-only app?';
  if (!confirm(msg)) return;
  try {
    const res = await apiFetch('import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    setState((await res.json()).state);
    toast('Backup imported');
  } catch (err) {
    toast(err.message, { kind: 'error' });
  }
}

/* ---------- routing ---------- */
function currentTab() {
  const t = location.hash.slice(1);
  return ['shop', 'house', 'products', 'more'].includes(t) ? t : 'shop';
}

function render() {
  if (!S) return;
  const tab = currentTab();
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  const badge = $('#shop-badge');
  badge.hidden = !S.list.length;
  badge.textContent = S.list.length;
  const aisles = [...new Set(S.products.map((p) => (p.aisle || '').trim()).filter(Boolean))].sort(compareAisles);
  $('#aisle-list').innerHTML = aisles.map((a) => `<option value="${esc(a)}">`).join('');
  $('#product-names').innerHTML = S.products.map((p) => `<option value="${esc(p.name)}">`).join('');

  if (tab === 'house') renderHouse();
  else if (tab === 'products') renderProducts();
  else if (tab === 'more') renderMore();
  else renderShop();
}

window.addEventListener('hashchange', () => { endReorder(); render(); window.scrollTo(0, 0); });
window.addEventListener('pagehide', flushOrder);
refresh();
startPolling(refresh);
