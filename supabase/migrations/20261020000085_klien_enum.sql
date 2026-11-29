-- Peran baru: klien (akun login klien, dikelola di tempat yang sama dengan Captain, Arcon, dan Super-admin).
-- Dipisah dari migrasi berikutnya karena nilai enum baru tidak boleh dipakai dalam transaksi yang sama dengan penambahannya.
-- Jalankan file ini LEBIH DULU dan sendirian, baru jalankan 20261020000086_klien_di_riders.sql.
alter type peran_t add value if not exists 'klien';
