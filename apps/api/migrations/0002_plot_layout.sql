-- 0002_plot_layout.sql
-- Tata letak kavling mengikuti data lama db_grave:
-- 1 blok = 2 baris x 10 kavling (20 kavling), baris 1 Medium dan baris 2 Large.

ALTER TABLE blocks ALTER COLUMN capacity SET DEFAULT 20;

-- Tarif dan ukuran mengikuti grave_types lama (Medium 120x200 Rp 7.500.000; Large 150x200 Rp 9.000.000).
UPDATE plot_types
SET width_cm = 120,
    height_cm = 200,
    price = 7500000,
    description = 'Kavling standar untuk satu petak makam dewasa, termasuk biaya penggalian dan papan nama.',
    updated_at = now()
WHERE name = 'Medium';

UPDATE plot_types
SET width_cm = 150,
    height_cm = 200,
    price = 9000000,
    description = 'Kavling lebih luas untuk makam keluarga inti dengan ruang kunjungan di sisi kaki.',
    updated_at = now()
WHERE name = 'Large';

-- Skema Family tidak lagi dipakai. Plot lama dipindahkan ke Large; baris Family dinonaktifkan
-- (tidak dihapus) agar snapshot pesanan lama yang merujuk plot_type_id tetap valid.
UPDATE plots p
SET plot_type_id = large.id,
    updated_at = now()
FROM plot_types family
JOIN plot_types large ON large.site_id = family.site_id AND large.name = 'Large'
WHERE p.plot_type_id = family.id
  AND family.name = 'Family';

UPDATE plot_types
SET is_active = false,
    updated_at = now()
WHERE name = 'Family';

-- Blok hasil seed lama (8 kavling, kapasitas 12) diselaraskan ke kapasitas 20.
UPDATE blocks b
SET capacity = 20,
    updated_at = now()
WHERE b.capacity = 12
  AND (SELECT count(*) FROM plots p WHERE p.block_id = b.id) = 8;
