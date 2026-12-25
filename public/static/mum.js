'use strict';
/* Mum's picture app. */

let S = null;          // { categories, products, list }
let pending = 0;       // operations in flight; polls are ignored while > 0
let chain = Promise.resolve();

const app = $('#app');
const listMap = () => new Map(S.list.map((l) => [l.product_id, l]));
const qtyOf = (id) => listMap().get(id)?.qty || 0;
const catOf = (id) => S.categories.find((c) => c.id === id);

/* Lay cards out in rows. In a row that has a picture card, each card without a picture
   gets the next picture-less item stacked under it, so the row has no gap and the
   next row starts level. Returns rows of cells; each cell is a list of products. */
function layoutRows(items, cols) {
  const queue = [...items];
  const takeNoPic = () => {
    const i = queue.findIndex((p) => !p.image_id);
    return i >= 0 ? queue.splice(i, 1)[0] : null;
  };
  const rows = [];
  while (queue.length) {
    const row = [];
    while (row.length < cols && queue.length) row.push([queue.shift()]);
    if (row.some((cell) => cell[0].image_id)) {
      for (const cell of row) {
        if (!cell[0].image_id) { const extra = takeNoPic(); if (extra) cell.push(extra); }
      }
    }
    rows.push(row);
  }
  return rows;
}

const gridCols = () => Math.max(2, Math.min(4, Math.floor((Math.min(window.innerWidth, 760) - 18) / 164)));

/* ---------------- views ---------------- */

// Affectionate emoji that take turns next to "Hello Mum!"
const HELLO_EMOJI = ['👋', '💕', '🥰', '🌷', '😘', '🤗', '💐', '💖', '🌸', '😊', '☀️', '❤️'];
let helloIdx = 0;
setInterval(() => {
  helloIdx = (helloIdx + 1) % HELLO_EMOJI.length;
  const el = document.getElementById('hello-emoji');
  if (!el) return;
  el.classList.remove('swap');
  void el.offsetWidth; // restart the animation
  el.textContent = HELLO_EMOJI[helloIdx];
  el.classList.add('swap');
}, 3000);


let draft = ''; // what Mum is typing, kept across refreshes
let quiet = false; // true after she deletes a letter: no suggestions until she types again

function requestBox() {
  return `
    <form class="ask" id="ask" autocomplete="off">
      <label for="ask-text">✏️ Anything else?</label>
      <p>Type anything you'd like that isn't in the pictures.</p>
      <div class="ask-field">
        <div id="ask-suggest" aria-live="polite">${quiet ? '' : suggestHtml(draft)}</div>
        <input id="ask-text" name="text" maxlength="80" autocapitalize="sentences" enterkeyhint="send"
               placeholder="Type it here…" value="${esc(draft)}">
      </div>
      <button class="bigbtn">Add to my list</button>
    </form>`;
}

/* "Do you mean…?" — things she can already pick that match what she's typing. */
const norm = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').trim();
const stem = (w) => (w.length > 4 && w.endsWith('es') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);

function matches(typed) {
  const q = norm(typed);
  if (q.length < 2) return [];
  const qWords = q.split(/\s+/).map(stem);
  const found = [];
  for (const p of S.products) {
    const n = norm(p.name);
    const nWords = n.split(/\s+/).map(stem);
    const hit = n.includes(q) || qWords.every((w) => nWords.some((x) => x.startsWith(w)));
    if (!hit) continue;
    const score = n === q ? 0 : n.startsWith(q) ? 1 : 2;
    found.push({ p, score });
  }
  return found.sort((a, b) => a.score - b.score || a.p.name.length - b.p.name.length).slice(0, 3).map((f) => f.p);
}

function suggestHtml(typed) {
  if (!S) return '';
  const list = matches(typed);
  if (!list.length) return '';
  const rows = list.map((p) => {
    const q = qtyOf(p.id);
    return `
      <div class="sg-row">
        ${p.image_id ? `<span class="sg-thumb"><img src="${imgUrl(p.image_id)}" alt=""></span>` : ''}
        <span class="sg-name">${esc(p.name)}${q ? `<small>On your list ×${q}</small>` : ''}</span>
        <button type="button" class="sg-add" data-act="sg-add" data-id="${esc(p.id)}">${q ? '+1' : 'Add'}</button>
      </div>`;
  }).join('');
  return `<div class="suggest"><div class="sg-title">Do you mean…?</div>${rows}</div>`;
}


function viewHome() {
  const lm = listMap();
  const total = S.list.length;
  const tiles = S.categories.map((c) => {
    const n = S.products.filter((p) => p.category_id === c.id && lm.has(p.id)).length;
    return `
      <a class="cat" href="#c/${encodeURIComponent(c.id)}" style="--c:${esc(c.colour)}">
        ${n ? `<span class="count" aria-label="${n} on your list">${n}</span>` : ''}
        <span class="emoji" aria-hidden="true">${esc(c.emoji)}</span>
        <span class="cname">${esc(c.name)}</span>
      </a>`;
  }).join('');
  app.innerHTML = `
    <header class="hello">
      <h1>Hello Mum! <span class="hello-emoji" id="hello-emoji" aria-hidden="true">${HELLO_EMOJI[helloIdx]}</span></h1>
      <p>Tap a picture to choose what you'd like</p>
    </header>
    <nav class="cats">${tiles}</nav>
    ${requestBox()}
    <div class="bottom">
      <a class="bigbtn" href="#list">🛒 My list${total ? ` · ${total} thing${total === 1 ? '' : 's'}` : ''}</a>
    </div>`;
}

function stepper(p, q) {
  return `
    <div class="stepper">
      <button class="minus" data-act="dec" data-id="${esc(p.id)}" aria-label="One less ${esc(p.name)}">−</button>
      <span class="n" aria-label="${q} on your list">${q}</span>
      <button class="plus" data-act="inc" data-id="${esc(p.id)}" aria-label="One more ${esc(p.name)}">+</button>
    </div>`;
}

function viewCategory(id) {
  const cat = catOf(id);
  if (!cat) { location.hash = ''; return; }
  const items = S.products.filter((p) => p.category_id === cat.id);
  const total = S.list.length;
  const card = (p) => {
    const q = qtyOf(p.id);
    const act = `data-act="${q ? 'inc' : 'add'}" data-id="${esc(p.id)}" aria-label="${q ? 'One more' : 'Add'} ${esc(p.name)}"`;
    const tick = q ? '<span class="tick" aria-hidden="true">✓</span>' : '';
    return `
      <div class="prod ${q ? 'on' : ''} ${p.image_id ? '' : 'nopic'}" data-card="${esc(p.id)}">
        ${p.image_id
          ? `<button class="pic" ${act}><img src="${imgUrl(p.image_id)}" alt="" loading="lazy">${tick}</button>
             <div class="pname">${esc(p.name)}</div>`
          : `<button class="pname" ${act}>${esc(p.name)}${tick}</button>`}
        <div class="act">
          ${q ? stepper(p, q) : `<button class="addbtn" data-act="add" data-id="${esc(p.id)}">Add +</button>`}
        </div>
      </div>`;
  };
  const cols = gridCols();
  const cards = layoutRows(items, cols)
    .map((row) => row.map((cell) => `<div class="cell">${cell.map(card).join('')}</div>`).join(''))
    .join('');
  app.innerHTML = `
    <header class="cathead" style="--c:${esc(cat.colour)}">
      <a class="back" href="#">← Back</a>
      <h1>${esc(cat.emoji)} ${esc(cat.name)}</h1>
    </header>
    ${items.length ? `<div class="grid" style="--cols:${cols}">${cards}</div>` : '<p class="empty">Nothing here yet.</p>'}
    <div class="bottom">
      <a class="bigbtn" href="#list">🛒 My list${total ? ` · ${total} thing${total === 1 ? '' : 's'}` : ''}</a>
    </div>`;
}

function viewList() {
  const byId = new Map(S.products.map((p) => [p.id, p]));
  const rows = S.list
    .map((l) => ({ l, p: byId.get(l.product_id) }))
    .filter((x) => x.p)
    .sort((a, b) => a.p.name.localeCompare(b.p.name, 'en-GB'));
  const html = rows.map(({ l, p }) => `
      <div class="row">
        ${p.image_id ? `<div class="thumb"><img src="${imgUrl(p.image_id)}" alt=""></div>` : ''}
        <div class="info">
          <div class="name">${esc(p.name)}</div>
          <div class="who">${l.added_by === 'mum' ? 'You chose this' : 'Added for you'}</div>
        </div>
        ${stepper(p, l.qty)}
      </div>`).join('');
  app.innerHTML = `
    <header class="listhead">
      <h1>🛒 My list</h1>
      <p>${rows.length ? `${rows.length} thing${rows.length === 1 ? '' : 's'}` : 'Nothing on it yet'}</p>
    </header>
    ${rows.length ? `<div class="rows">${html}</div>` : '<p class="empty">Go back and tap the pictures to add things.</p>'}
    ${requestBox()}
    ${rows.length ? '<p class="saved">✓ Your list is saved and sent automatically</p>' : ''}
    <div class="bottom"><a class="bigbtn plain" href="#">← Back to the pictures</a></div>`;
}

function render() {
  if (!S) return;
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('c/')) viewCategory(h.slice(2));
  else if (h === 'list') viewList();
  else viewHome();
}

/* ---------------- changes ---------------- */

function setQty(id, qty) {
  qty = Math.max(0, Math.min(99, qty));
  // Show it straight away; the server's answer replaces this.
  const existing = S.list.find((l) => l.product_id === id);
  if (qty === 0) S.list = S.list.filter((l) => l.product_id !== id);
  else if (existing) existing.qty = qty;
  else S.list.push({ product_id: id, qty, added_by: 'mum' });
  render();
  const card = app.querySelector(`[data-card="${CSS.escape(id)}"]`);
  card?.classList.add('pop');

  send(() => op('list.set', { product_id: id, qty }));
}

function send(fn) {
  pending++;
  chain = chain
    .then(fn)
    .then((res) => { if (pending === 1) { S = res.state; render(); } })
    .catch((err) => {
      Duck.say(err.status === 403 ? 'This link has stopped working' : "Oh dear, I couldn't save that. Please check the internet.", { kind: 'error' });
      return refresh(true);
    })
    .finally(() => { pending--; });
}

async function refresh(force = false) {
  if (pending && !force) return;
  try {
    const next = await getState();
    if (pending && !force) return;
    const changed = JSON.stringify(next) !== JSON.stringify(S);
    S = next;
    if (changed && document.activeElement?.id !== 'ask-text') render();
  } catch (err) {
    if (!S) app.innerHTML = `<p class="empty">${err.status === 403 ? 'This link doesn\'t work. Please ask for a new one.' : "Can't reach the shopping list.<br>Please check the internet and try again."}</p>`;
  }
}

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id } = el.dataset;
  if (act === 'sg-add') {
    const p = S.products.find((x) => x.id === id);
    draft = '';
    document.activeElement?.blur();
    setQty(id, qtyOf(id) + 1);
    Duck.say(`✓ ${p?.name || 'It'} is on your list`, { quack: Duck.countAdd() });
  } else if (act === 'add') {
    setQty(id, 1);
    const p = S.products.find((x) => x.id === id);
    Duck.say(`✓ ${p?.name || 'Added'} is on your list`, { quack: Duck.countAdd() });
  } else if (act === 'inc') {
    const q = qtyOf(id) + 1;
    setQty(id, q);
    if (Duck.countAdd()) {
      const p = S.products.find((x) => x.id === id);
      Duck.say(`${q} × ${p?.name || 'that'} on your list`, { quack: true });
    }
  }
  else if (act === 'dec') {
    const q = qtyOf(id);
    if (q === 1) {
      const p = S.products.find((x) => x.id === id);
      setQty(id, 0);
      Duck.say(`${p?.name || 'It'} taken off`, { undo: () => setQty(id, 1) });
    } else setQty(id, q - 1);
  }
});

app.addEventListener('input', (e) => {
  if (e.target.id !== 'ask-text') return;
  const deleted = e.target.value.length < draft.length || /^delete/.test(e.inputType || '');
  draft = e.target.value;
  quiet = deleted;
  $('#ask-suggest').innerHTML = quiet ? '' : suggestHtml(draft);
});

// Tapping a suggestion mustn't close the keyboard first (the page would jump under her finger).
app.addEventListener('mousedown', (e) => { if (e.target.closest('.suggest button')) e.preventDefault(); });

app.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id !== 'ask') return;
  const input = $('#ask-text');
  const name = input.value.trim();
  if (!name) { input.focus(); return; }
  draft = '';
  input.value = '';
  input.blur(); // put the keyboard away
  Duck.say(`✓ ${name} is on your list`, { quack: Duck.countAdd() });
  send(() => op('request.add', { name }));
});

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
let lastCols = gridCols();
window.addEventListener('resize', () => {
  const c = gridCols();
  if (c !== lastCols && location.hash.startsWith('#c/') && document.activeElement?.id !== 'ask-text') { lastCols = c; render(); }
});

refresh();
startPolling(refresh);
