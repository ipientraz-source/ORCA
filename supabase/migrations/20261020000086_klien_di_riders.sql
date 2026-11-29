-- Akun klien menjadi peran 'klien' di tabel riders (satu tempat mengelola semua akun login: Super-admin, Arcon, Captain, Recruiter, dan klien),
-- menggantikan tabel terpisah akun_klien dari 0082. Batas hak TIDAK longgar karena:
--
--  1. me() mengabaikan peran klien. Semua kebijakan dan fungsi lama mengenali orang ORCA hanya lewat me(), my_peran(), is_super(), my_ds_ids()
--     (tidak ada yang membaca email JWT langsung), jadi bagi semuanya klien adalah "bukan siapa-siapa": my_peran() kosong, is_super() salah,
--     my_ds_ids() kosong. Hak klien hanya yang diberikan secara eksplisit lewat klien_saya() (kebijakan klien_sendiri, order_klien_klien,
--     unggahan_klien_klien, dan fungsi dashboard/detail/unggah dari 0082).
--  2. Satu-satunya tambahan di riders: klien boleh membaca BARISNYA SENDIRI (agar aplikasi tahu ia klien mana). Tidak ada hak tulis.
--  3. Hanya Super-admin yang bisa membuat atau mengubah baris klien: riders_insert hanya Super-admin; Arcon hanya boleh menambah peran rider;
--     Captain dan Arcon hanya mengubah baris di DS mereka, dan baris klien tidak punya DS. riders_guard melarang selain Super-admin mengganti peran.
--  4. Baris klien dijaga CHECK: wajib punya klien_id, tidak boleh punya DS, kode MTR, atau nomor HP; peran lain tidak boleh punya klien_id.
--
-- Email sudah unik di riders, jadi satu email tidak mungkin sekaligus rider/Captain/Arcon dan klien. Akun dinonaktifkan lewat status = 'nonaktif'
-- (me() dan klien_saya() hanya mengenali status aktif). Login dibuat lewat fungsi Edge kelola-admin yang sama dengan Captain dan Super-admin.

alter table riders add column klien_id uuid references klien(id) on delete cascade;
alter table riders add constraint riders_klien_cek check (
  (peran = 'klien') = (klien_id is not null)
  and (peran <> 'klien' or (ds_id is null and kode_mtr is null and no_hp is null))
);
create index riders_klien on riders (klien_id) where klien_id is not null;

-- Orang ORCA yang sedang login: klien tidak dihitung (lihat catatan 1)
create or replace function me() returns uuid language sql stable security definer set search_path = public as $$
  select id from riders
  where email = lower(auth.jwt() ->> 'email') and status = 'aktif' and peran <> 'klien' limit 1
$$;

-- Klien milik akun yang sedang login (kosong bila bukan akun klien aktif)
create or replace function klien_saya() returns uuid language sql stable security definer set search_path = public as $$
  select klien_id from riders where email = lower(auth.jwt() ->> 'email') and status = 'aktif' and peran = 'klien' limit 1
$$;

-- Klien membaca barisnya sendiri saja
create policy riders_klien_sendiri on riders for select to authenticated
  using (peran = 'klien' and status = 'aktif' and email = lower(auth.jwt() ->> 'email'));

-- Pindahkan akun klien yang sudah terlanjur dibuat di akun_klien (bila ada), lalu hapus tabel terpisahnya.
-- Pemicu penolak email dilepas lebih dulu karena ia menolak email yang masih tercatat di akun_klien.
drop trigger riders_tolak_email_klien_t on riders;
drop function riders_tolak_email_klien();
insert into riders (nama, email, peran, klien_id, status)
select coalesce(nullif(btrim(nama), ''), email), email, 'klien', klien_id, case when aktif then 'aktif' else 'nonaktif' end::status_rider_t
from akun_klien;
drop table akun_klien;
drop function akun_klien_jaga();
