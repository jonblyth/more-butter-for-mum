-- Things Mum typed in herself that still need a category.
ALTER TABLE products ADD COLUMN misc INTEGER NOT NULL DEFAULT 0;

-- Earlier "Something else?" requests: uncategorised, unplaced and chosen by Mum.
UPDATE products SET misc = 1
WHERE category_id IS NULL AND location = ''
  AND id IN (SELECT product_id FROM list WHERE added_by = 'mum');
