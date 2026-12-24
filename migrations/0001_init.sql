-- Categories Mum browses on her phone.
CREATE TABLE categories (
  id     TEXT PRIMARY KEY,
  name   TEXT NOT NULL,
  emoji  TEXT NOT NULL DEFAULT '',
  colour TEXT NOT NULL DEFAULT '#ffb703',
  sort   INTEGER NOT NULL DEFAULT 0
);

-- Places in Mum's house, in walk-round order.
CREATE TABLE locations (
  name TEXT PRIMARY KEY,
  sort INTEGER NOT NULL DEFAULT 0
);

-- Every thing that can go on the list. category_id NULL = not shown to Mum.
CREATE TABLE products (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  category_id TEXT,
  location    TEXT NOT NULL DEFAULT '',
  aisle       TEXT NOT NULL DEFAULT '',
  image_id    TEXT,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE images (
  id         TEXT PRIMARY KEY,
  type       TEXT NOT NULL,
  data       BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- The current shopping list.
CREATE TABLE list (
  product_id TEXT PRIMARY KEY,
  qty        INTEGER NOT NULL,
  added_by   TEXT NOT NULL DEFAULT 'me',   -- 'me' | 'mum'
  in_basket  INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Products marked "has enough" on the current walk-round.
CREATE TABLE checks (
  product_id TEXT PRIMARY KEY
);

CREATE TABLE shops (
  id   TEXT PRIMARY KEY,
  date TEXT NOT NULL
);

CREATE TABLE shop_items (
  shop_id    TEXT NOT NULL,
  product_id TEXT,
  name       TEXT NOT NULL,
  qty        INTEGER NOT NULL
);
CREATE INDEX shop_items_shop ON shop_items (shop_id);

INSERT INTO categories (id, name, emoji, colour, sort) VALUES
  ('jasmine',   'For Jasmine', '💝', '#ff6fa5', 0),
  ('essentials','Essentials',  '🥛', '#3a86ff', 1),
  ('dinners',   'Dinners',     '🍲', '#fb8500', 2),
  ('desserts',  'Desserts',    '🍰', '#8e5cf7', 3),
  ('treats',    'Treats',      '🍫', '#e63946', 4),
  ('household', 'Household',   '🧻', '#2a9d8f', 5);

INSERT INTO locations (name, sort) VALUES
  ('Large fridge', 0), ('Little fridge', 1), ('Freezer', 2), ('Larder', 3), ('Bathroom', 4);
