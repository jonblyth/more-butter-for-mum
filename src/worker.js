/**
 * More Butter for Mum — Cloudflare Worker.
 *
 *   /m/<MUM_KEY>/     Mum's picture app
 *   /a/<ADMIN_KEY>/   "Sort Mother Out": shop list, house walk-round, products, history
 *   /api/*            JSON API, key sent in the X-Key header
 *   /img/<id>         product pictures (stored in D1)
 *
 * Keys live in Worker secrets (MUM_KEY, ADMIN_KEY), never in the repo.
 */

const enc = new TextEncoder();

function sameKey(a, b) {
  if (!a || !b) return false;
  const x = enc.encode(a), y = enc.encode(b);
  if (x.length !== y.length) return false;
  return crypto.subtle.timingSafeEqual(x, y);
}

function roleFor(env, key) {
  if (sameKey(key, env.ADMIN_KEY)) return 'admin';
  if (sameKey(key, env.MUM_KEY)) return 'mum';
  return null;
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => { throw new HttpError(400, msg); };

const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return [...b].map((n) => n.toString(36).padStart(2, '0')).join('').slice(0, 12);
};
const now = () => new Date().toISOString();
const str = (v, max = 80) => String(v ?? '').trim().slice(0, max);
const MAX_IMAGE = 1_500_000;

/* ------------------------------------------------------------------ */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      // App pages
      let m = path.match(/^\/(m|a)\/([^/]+)(\/.*)?$/);
      if (m) {
        const [, which, key, rest = ''] = m;
        const role = roleFor(env, key);
        if (!role || (which === 'a') !== (role === 'admin')) return notFound();
        if (rest === '') return Response.redirect(`${url.origin}/${which}/${key}/`, 301);
        if (rest === '/') return page(env, url, which === 'm' ? 'mum.html' : 'admin.html');
        if (rest === '/manifest.webmanifest') return manifest(which, key);
        return notFound();
      }

      if ((m = path.match(/^\/img\/([a-z0-9]+)$/))) return image(env, m[1]);

      if (path.startsWith('/api/')) {
        const role = roleFor(env, request.headers.get('x-key'));
        if (!role) return json({ error: 'Not allowed' }, 403);
        return await api(request, env, url, role);
      }

      return notFound();
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: 'Something went wrong' }, 500);
    }
  },
};

function notFound() {
  return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
}

async function page(env, url, file) {
  const res = await env.ASSETS.fetch(new Request(new URL(`/static/${file}`, url.origin)));
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'no-cache');
  out.headers.set('referrer-policy', 'no-referrer'); // keep the secret path out of Referer headers
  out.headers.set('x-robots-tag', 'noindex');
  return out;
}

function manifest(which, key) {
  const mum = which === 'm';
  return new Response(
    JSON.stringify({
      name: mum ? 'Shopping' : 'Sort Mother Out',
      short_name: mum ? 'Shopping' : 'Sort Mother',
      start_url: `/${which}/${key}/`,
      scope: `/${which}/${key}/`,
      display: 'standalone',
      background_color: mum ? '#fff7e0' : '#f6f4ef',
      theme_color: mum ? '#ffc93c' : '#2f6f4f',
      icons: [
        { src: '/static/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/static/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    }),
    { headers: { 'content-type': 'application/manifest+json' } },
  );
}

async function image(env, id) {
  const row = await env.DB.prepare('SELECT type, data FROM images WHERE id = ?').bind(id).first();
  if (!row) return notFound();
  return new Response(new Uint8Array(row.data), {
    headers: { 'content-type': row.type, 'cache-control': 'public, max-age=31536000, immutable' },
  });
}

/* ------------------------------------------------------------------ */

async function api(request, env, url, role) {
  const route = url.pathname.slice(5);
  const admin = role === 'admin';

  if (route === 'state' && request.method === 'GET') return json(await getState(env, role));

  if (route === 'do' && request.method === 'POST') {
    const body = await request.json().catch(() => bad('Bad request'));
    const op = String(body.op || '');
    const allowed = admin ? OPS : MUM_OPS;
    if (!Object.hasOwn(allowed, op)) throw new HttpError(403, 'Not allowed');
    const result = await allowed[op](env, body, role);
    return json({ ok: true, result, state: await getState(env, role) });
  }

  if (!admin) throw new HttpError(403, 'Not allowed');

  if (route === 'image' && request.method === 'POST') {
    const type = (request.headers.get('content-type') || '').split(';')[0];
    if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) bad('Pictures must be JPEG, PNG, WebP or GIF');
    const data = new Uint8Array(await request.arrayBuffer());
    if (!data.length || data.length > MAX_IMAGE) bad('That picture is too big');
    const id = newId();
    await env.DB.prepare('INSERT INTO images (id, type, data) VALUES (?, ?, ?)').bind(id, type, data).run();
    return json({ id });
  }

  // Fetches a picture from a link so the browser can resize it (avoids cross-site blocks).
  if (route === 'fetch-image' && request.method === 'GET') {
    let target;
    try { target = new URL(url.searchParams.get('url') || ''); } catch { bad("That isn't a web link"); }
    if (!/^https?:$/.test(target.protocol)) bad("That isn't a web link");
    const res = await fetch(target, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
        accept: 'image/avif,image/webp,image/png,image/*;q=0.8',
      },
      redirect: 'follow',
    });
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!res.ok) bad(`That site refused (error ${res.status}). Save the picture and upload it instead.`);
    if (!type.startsWith('image/')) bad("That link isn't a picture. Right-click the picture and choose 'Copy Image Address'.");
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 8_000_000) bad('That picture is too big');
    return new Response(buf, { headers: { 'content-type': type, 'cache-control': 'no-store' } });
  }

  if (route === 'export' && request.method === 'GET') return json(await exportAll(env));

  if (route === 'import' && request.method === 'POST') {
    const data = await request.json().catch(() => bad("That file isn't a backup"));
    await importAll(env, data);
    return json({ ok: true, state: await getState(env, role) });
  }

  return json({ error: 'Not found' }, 404);
}

/* ------------------------------------------------------------------ */

async function getState(env, role) {
  const db = env.DB;
  if (role === 'mum') {
    const [cats, prods, list] = await db.batch([
      db.prepare('SELECT id, name, emoji, colour FROM categories ORDER BY sort, name'),
      db.prepare(`SELECT id, name, category_id, image_id FROM products
                  WHERE category_id IS NOT NULL OR id IN (SELECT product_id FROM list)
                  ORDER BY sort, name COLLATE NOCASE`),
      db.prepare('SELECT product_id, qty, added_by FROM list'),
    ]);
    return { role, categories: cats.results, products: prods.results, list: list.results };
  }

  const [cats, prods, list, checks, locs, shops, items] = await db.batch([
    db.prepare('SELECT * FROM categories ORDER BY sort, name'),
    db.prepare('SELECT id, name, category_id, location, aisle, image_id, misc FROM products ORDER BY sort, name COLLATE NOCASE'),
    db.prepare('SELECT product_id, qty, added_by, in_basket, updated_at FROM list'),
    db.prepare('SELECT product_id FROM checks'),
    db.prepare('SELECT name FROM locations ORDER BY sort, name'),
    db.prepare('SELECT id, date FROM shops ORDER BY date DESC LIMIT 100'),
    db.prepare(`SELECT shop_id, product_id, name, qty FROM shop_items
                WHERE shop_id IN (SELECT id FROM shops ORDER BY date DESC LIMIT 100)`),
  ]);
  const byShop = new Map(shops.results.map((s) => [s.id, { ...s, items: [] }]));
  for (const it of items.results) byShop.get(it.shop_id)?.items.push(it);
  return {
    role,
    categories: cats.results,
    products: prods.results,
    list: list.results,
    checks: checks.results.map((c) => c.product_id),
    locations: locs.results.map((l) => l.name),
    shops: [...byShop.values()],
    mum_path: env.MUM_KEY ? `/m/${env.MUM_KEY}/` : null,
  };
}

async function product(env, id) {
  const p = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(String(id)).first();
  if (!p) bad('That item no longer exists');
  return p;
}

async function dropImageIfUnused(env, imageId) {
  if (!imageId) return;
  await env.DB.prepare('DELETE FROM images WHERE id = ? AND NOT EXISTS (SELECT 1 FROM products WHERE image_id = ?)')
    .bind(imageId, imageId).run();
}

async function setListQty(env, productId, qty, role) {
  await product(env, productId);
  qty = Math.max(0, Math.min(99, Math.round(Number(qty) || 0)));
  const db = env.DB;
  if (qty === 0) {
    await db.prepare('DELETE FROM list WHERE product_id = ?').bind(productId).run();
  } else {
    await db.batch([
      db.prepare(`INSERT INTO list (product_id, qty, added_by, updated_at) VALUES (?1, ?2, ?3, ?4)
                  ON CONFLICT (product_id) DO UPDATE SET qty = ?2, updated_at = ?4`)
        .bind(productId, qty, role === 'mum' ? 'mum' : 'me', now()),
      db.prepare('DELETE FROM checks WHERE product_id = ?').bind(productId),
    ]);
  }
}

/* New items go at the end of their category. */
async function nextSort(env, categoryId) {
  const row = await env.DB.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM products WHERE category_id IS ?').bind(categoryId).first();
  return row.n;
}

/* Find a product by name, or create one. */
async function findOrCreate(env, name, fields = {}) {
  name = str(name);
  if (!name) bad('Please give it a name');
  const existing = await env.DB.prepare('SELECT * FROM products WHERE name = ? COLLATE NOCASE').bind(name).first();
  if (existing) return { product: existing, created: false };
  const id = newId();
  const category = fields.category_id || null;
  await env.DB.prepare('INSERT INTO products (id, name, category_id, location, aisle, image_id, sort, misc) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, name, category, str(fields.location), str(fields.aisle, 30), fields.image_id || null, await nextSort(env, category), fields.misc && !category ? 1 : 0)
    .run();
  return { product: await product(env, id), created: true };
}

const MUM_OPS = {
  'list.set': (env, b, role) => setListQty(env, String(b.product_id), b.qty, role),

  // Mum asks for something that isn't in the pictures.
  async 'request.add'(env, b, role) {
    const { product: p } = await findOrCreate(env, b.name, { misc: 1 });
    const row = await env.DB.prepare('SELECT qty FROM list WHERE product_id = ?').bind(p.id).first();
    await setListQty(env, p.id, (row?.qty || 0) + 1, role);
    return { id: p.id };
  },
};

const OPS = {
  ...MUM_OPS,

  async 'list.basket'(env, b) {
    await env.DB.prepare('UPDATE list SET in_basket = ? WHERE product_id = ?').bind(b.on ? 1 : 0, String(b.product_id)).run();
  },

  async 'check.set'(env, b) {
    const id = String(b.product_id);
    const db = env.DB;
    if (b.on) await db.batch([
      db.prepare('INSERT OR IGNORE INTO checks (product_id) VALUES (?)').bind(id),
      db.prepare('DELETE FROM list WHERE product_id = ?').bind(id),
    ]);
    else await db.prepare('DELETE FROM checks WHERE product_id = ?').bind(id).run();
  },

  async 'product.add'(env, b) {
    const { product: p, created } = await findOrCreate(env, b.name, b);
    if (!created) bad(`"${p.name}" already exists`);
    if (b.qty > 0) await setListQty(env, p.id, b.qty, 'me');
    return { id: p.id };
  },

  // Add by name from the shop/house pages: reuse an existing product if the name matches.
  async 'list.addByName'(env, b) {
    const { product: p, created } = await findOrCreate(env, b.name, { location: b.location });
    if (!created && b.location && !p.location) {
      await env.DB.prepare('UPDATE products SET location = ? WHERE id = ?').bind(str(b.location), p.id).run();
    }
    const row = await env.DB.prepare('SELECT qty FROM list WHERE product_id = ?').bind(p.id).first();
    await setListQty(env, p.id, (row?.qty || 0) + 1, 'me');
    return { id: p.id, existed: !created, name: p.name };
  },

  async 'product.update'(env, b) {
    const p = await product(env, b.id);
    const f = b.fields || {};
    const next = {
      name: 'name' in f ? str(f.name) || p.name : p.name,
      category_id: 'category_id' in f ? (f.category_id || null) : p.category_id,
      location: 'location' in f ? str(f.location) : p.location,
      aisle: 'aisle' in f ? str(f.aisle, 30) : p.aisle,
      image_id: 'image_id' in f ? (f.image_id || null) : p.image_id,
    };
    // Giving it a real category files it away; otherwise keep (or set) the miscellaneous flag.
    next.misc = next.category_id ? 0 : ('misc' in f ? (f.misc ? 1 : 0) : p.misc);
    const clash = await env.DB.prepare('SELECT id FROM products WHERE name = ? COLLATE NOCASE AND id != ?').bind(next.name, p.id).first();
    if (clash) bad(`Another item is already called "${next.name}"`);
    const sort = next.category_id === p.category_id ? p.sort : await nextSort(env, next.category_id);
    await env.DB.prepare('UPDATE products SET name = ?, category_id = ?, location = ?, aisle = ?, image_id = ?, sort = ?, misc = ? WHERE id = ?')
      .bind(next.name, next.category_id, next.location, next.aisle, next.image_id, sort, next.misc, p.id).run();
    if (p.image_id !== next.image_id) await dropImageIfUnused(env, p.image_id);
  },

  async 'product.delete'(env, b) {
    const p = await product(env, b.id);
    const db = env.DB;
    await db.batch([
      db.prepare('DELETE FROM products WHERE id = ?').bind(p.id),
      db.prepare('DELETE FROM list WHERE product_id = ?').bind(p.id),
      db.prepare('DELETE FROM checks WHERE product_id = ?').bind(p.id),
    ]);
    await dropImageIfUnused(env, p.image_id);
  },

  // Set the order of items within a category: ids in display order.
  async 'product.order'(env, b) {
    const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 1000) : bad('Bad order');
    if (!ids.length) return;
    const db = env.DB;
    await db.batch(ids.map((id, i) => db.prepare('UPDATE products SET sort = ? WHERE id = ?').bind(i, id)));
  },

  async 'category.add'(env, b) {
    const name = str(b.name, 40) || bad('Please give it a name');
    const max = await env.DB.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM categories').first();
    await env.DB.prepare('INSERT INTO categories (id, name, emoji, colour, sort) VALUES (?, ?, ?, ?, ?)')
      .bind(newId(), name, str(b.emoji, 8) || '🛒', str(b.colour, 9) || '#ffb703', max.m + 1).run();
  },

  async 'category.update'(env, b) {
    const c = await env.DB.prepare('SELECT * FROM categories WHERE id = ?').bind(String(b.id)).first();
    if (!c) bad('That category no longer exists');
    await env.DB.prepare('UPDATE categories SET name = ?, emoji = ?, colour = ? WHERE id = ?')
      .bind(str(b.name, 40) || c.name, str(b.emoji, 8) || c.emoji, str(b.colour, 9) || c.colour, c.id).run();
  },

  async 'category.delete'(env, b) {
    const db = env.DB;
    await db.batch([
      db.prepare('UPDATE products SET category_id = NULL WHERE category_id = ?').bind(String(b.id)),
      db.prepare('DELETE FROM categories WHERE id = ?').bind(String(b.id)),
    ]);
  },

  async 'category.order'(env, b) {
    const ids = Array.isArray(b.ids) ? b.ids.map(String) : bad('Bad order');
    const db = env.DB;
    await db.batch(ids.map((id, i) => db.prepare('UPDATE categories SET sort = ? WHERE id = ?').bind(i, id)));
  },

  async 'location.add'(env, b) {
    const name = str(b.name, 40) || bad('Please give it a name');
    const max = await env.DB.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM locations').first();
    await env.DB.prepare('INSERT OR IGNORE INTO locations (name, sort) VALUES (?, ?)').bind(name, max.m + 1).run();
  },

  async 'location.rename'(env, b) {
    const from = str(b.from, 40), to = str(b.to, 40) || bad('Please give it a name');
    const db = env.DB;
    await db.batch([
      db.prepare('UPDATE locations SET name = ? WHERE name = ?').bind(to, from),
      db.prepare('UPDATE products SET location = ? WHERE location = ?').bind(to, from),
    ]);
  },

  async 'location.delete'(env, b) {
    const name = str(b.name, 40);
    const db = env.DB;
    await db.batch([
      db.prepare('DELETE FROM locations WHERE name = ?').bind(name),
      db.prepare("UPDATE products SET location = '' WHERE location = ?").bind(name),
    ]);
  },

  async 'location.order'(env, b) {
    const names = Array.isArray(b.names) ? b.names.map((n) => str(n, 40)) : bad('Bad order');
    const db = env.DB;
    await db.batch(names.map((n, i) => db.prepare('UPDATE locations SET sort = ? WHERE name = ?').bind(i, n)));
  },

  async 'shop.finish'(env) {
    const db = env.DB;
    const { results: got } = await db.prepare(
      'SELECT l.product_id, l.qty, p.name FROM list l JOIN products p ON p.id = l.product_id WHERE l.in_basket = 1',
    ).all();
    if (!got.length) bad('Nothing is ticked off yet');
    const shopId = newId();
    await db.batch([
      db.prepare('INSERT INTO shops (id, date) VALUES (?, ?)').bind(shopId, now()),
      ...got.map((g) => db.prepare('INSERT INTO shop_items (shop_id, product_id, name, qty) VALUES (?, ?, ?, ?)')
        .bind(shopId, g.product_id, g.name, g.qty)),
      db.prepare('DELETE FROM list WHERE in_basket = 1'),
      db.prepare('DELETE FROM checks'),
    ]);
    return { count: got.length };
  },

  async 'shop.delete'(env, b) {
    const db = env.DB;
    await db.batch([
      db.prepare('DELETE FROM shop_items WHERE shop_id = ?').bind(String(b.id)),
      db.prepare('DELETE FROM shops WHERE id = ?').bind(String(b.id)),
    ]);
  },

  async 'walk.reset'(env) {
    const db = env.DB;
    await db.batch([db.prepare('DELETE FROM list'), db.prepare('DELETE FROM checks')]);
  },
};

/* ------------------------------------------------------------------ */
/* Backup                                                              */

const toB64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

async function exportAll(env) {
  const db = env.DB;
  const q = (sql) => db.prepare(sql).all().then((r) => r.results);
  const images = await q('SELECT id, type, data FROM images');
  return {
    app: 'more-butter-for-mum',
    version: 2,
    exported_at: now(),
    categories: await q('SELECT * FROM categories'),
    locations: await q('SELECT * FROM locations'),
    products: await q('SELECT * FROM products'),
    list: await q('SELECT * FROM list'),
    checks: await q('SELECT * FROM checks'),
    shops: await q('SELECT * FROM shops'),
    shop_items: await q('SELECT * FROM shop_items'),
    images: images.map((i) => ({ id: i.id, type: i.type, data: toB64(new Uint8Array(i.data)) })),
  };
}

async function runChunked(db, stmts) {
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

async function importAll(env, data) {
  const db = env.DB;
  if (data?.app === 'more-butter-for-mum' && data.version === 2) {
    // Full restore: replace everything.
    const tables = ['categories', 'locations', 'products', 'list', 'checks', 'shops', 'shop_items', 'images'];
    await db.batch(tables.map((t) => db.prepare(`DELETE FROM ${t}`)));
    const ins = (table, rows, cols) => rows.map((r) =>
      db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
        .bind(...cols.map((c) => r[c] ?? (c === 'misc' || c === 'sort' ? 0 : null))));
    await runChunked(db, [
      ...ins('categories', data.categories || [], ['id', 'name', 'emoji', 'colour', 'sort']),
      ...ins('locations', data.locations || [], ['name', 'sort']),
      ...ins('products', data.products || [], ['id', 'name', 'category_id', 'location', 'aisle', 'image_id', 'sort', 'created_at', 'misc']),
      ...ins('list', data.list || [], ['product_id', 'qty', 'added_by', 'in_basket', 'updated_at']),
      ...ins('checks', data.checks || [], ['product_id']),
      ...ins('shops', data.shops || [], ['id', 'date']),
      ...ins('shop_items', data.shop_items || [], ['shop_id', 'product_id', 'name', 'qty']),
    ]);
    for (const img of data.images || []) {
      await db.prepare('INSERT INTO images (id, type, data) VALUES (?, ?, ?)').bind(img.id, img.type, fromB64(img.data)).run();
    }
    return;
  }

  // Backup from the first, phone-only version: merge it in.
  if (data && typeof data.items === 'object' && Array.isArray(data.locations)) {
    const stmts = [];
    data.locations.forEach((name, i) =>
      stmts.push(db.prepare('INSERT INTO locations (name, sort) VALUES (?, ?) ON CONFLICT (name) DO NOTHING').bind(str(name, 40), i)));
    for (const it of Object.values(data.items)) {
      stmts.push(db.prepare(`INSERT INTO products (id, name, location, aisle) VALUES (?, ?, ?, ?)
                             ON CONFLICT (id) DO UPDATE SET location = excluded.location, aisle = excluded.aisle`)
        .bind(String(it.id), str(it.name), str(it.location), str(it.aisle, 30)));
    }
    for (const [id, qty] of Object.entries(data.list || {})) {
      if (qty > 0 && data.items[id]) {
        stmts.push(db.prepare(`INSERT INTO list (product_id, qty, in_basket) VALUES (?, ?, ?)
                               ON CONFLICT (product_id) DO UPDATE SET qty = excluded.qty`)
          .bind(id, qty, (data.basket || []).includes(id) ? 1 : 0));
      }
    }
    for (const s of data.shops || []) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO shops (id, date) VALUES (?, ?)').bind(String(s.id), String(s.date)));
      stmts.push(db.prepare('DELETE FROM shop_items WHERE shop_id = ?').bind(String(s.id)));
      for (const l of s.items || []) {
        stmts.push(db.prepare('INSERT INTO shop_items (shop_id, product_id, name, qty) VALUES (?, ?, ?, ?)')
          .bind(String(s.id), String(l.itemId), str(l.name), Number(l.qty) || 1));
      }
    }
    await runChunked(db, stmts);
    return;
  }

  bad("That file doesn't look like a backup from this app");
}
