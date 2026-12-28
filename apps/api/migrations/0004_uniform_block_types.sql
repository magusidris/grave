-- 0004_uniform_block_types.sql
-- Blok seragam satu tipe: Blok A seluruhnya Medium (001-020), Blok B seluruhnya Large (001-020).
-- Kavling reserved/sold tidak diubah agar snapshot harga dan tipe pesanan tetap valid.

UPDATE plots p
SET plot_type_id = medium.id,
    updated_at = now()
FROM blocks b
JOIN clusters c ON c.id = b.cluster_id
JOIN plot_types medium ON medium.site_id = c.site_id AND medium.name = 'Medium'
WHERE p.block_id = b.id
  AND b.name = 'A'
  AND p.status NOT IN ('reserved', 'sold')
  AND p.plot_type_id <> medium.id;

UPDATE plots p
SET plot_type_id = large.id,
    updated_at = now()
FROM blocks b
JOIN clusters c ON c.id = b.cluster_id
JOIN plot_types large ON large.site_id = c.site_id AND large.name = 'Large'
WHERE p.block_id = b.id
  AND b.name = 'B'
  AND p.status NOT IN ('reserved', 'sold')
  AND p.plot_type_id <> large.id;
