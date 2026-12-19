-- Budget (kebutuhan rider) di Attendance, Dashboard BO, dan unduhan CSV mengikuti RIWAYAT budget, bukan budget terakhir.
--
-- Sebelumnya aktual_bo_semua memakai kuota khusus hari itu (kuota_harian) atau, bila tidak ada, kuota bawaan DS SAAT INI untuk semua hari yang
-- sudah lewat. Akibatnya unduhan Attendance satu bulan memperlihatkan budget terakhir di semua tanggal, walau budget DS naik atau turun di
-- tengah bulan (di prod, belasan perubahan budget tiap pekan sepanjang November).
--
-- Sekarang budget tiap DS tiap hari diambil dari budget_harian_dasar (0076, sumber yang sama dengan layar Budget Trend):
--   foto harian (budget_snapshot) > kuota khusus hari itu (kuota_harian) > pemulihan mundur dari log perubahan budget DS.
-- Perubahan budget pada hari D berlaku untuk hari D itu juga (sama seperti Budget Trend). Hari yang tidak ditemukan di sana (mis. sebelum DS dicatat
-- dibuat) tetap memakai kuota khusus hari itu atau kuota DS saat ini, seperti dulu. Hari ini dan seterusnya tidak berubah (belum ada perubahan di depan).
-- Selain itu definisinya sama persis dengan 0099 (hanya tiga ekspresi budget dan satu join yang berubah). Dipakai oleh aktual_bo, aktual_bo_harian,
-- Dashboard BO, Attendance klien, dan pesan WA sumber BO. Angka lama sebelum log perubahan tercatat tidak bisa dipulihkan.

create or replace function aktual_bo_semua(p_dari date, p_sampai date, p_ds uuid[] default null)
returns table (tanggal date, ds_id uuid, ds_nama text, kebutuhan int, terpenuhi int, hadir int, tepat int, captain int, diabsen int, tanpa_orca int,
               b_pagi int, h_pagi int, t_pagi int, b_tengah int, h_tengah int, t_tengah int, b_siang int, h_siang int, t_siang int)
language sql stable security definer set search_path = public as $$
  with a as (select * from pengaturan_kehadiran where id = 1),
  izin as (
    select d.id, d.nama, d.zona, d.kuota_pagi, d.kuota_tengah, d.kuota_siang from ds d
    where p_ds is null or d.id = any(p_ds)
  ),
  s as (select * from shift_clockin_bo(p_dari, p_sampai, p_ds)),
  h as (
    select s.tanggal, s.ds_id,
           (count(*) filter (where s.shift = 'pagi'))::int as hp, (count(*) filter (where s.shift = 'pagi' and s.tepat))::int as tp,
           (count(*) filter (where s.shift = 'tengah'))::int as ht, (count(*) filter (where s.shift = 'tengah' and s.tepat))::int as tt,
           (count(*) filter (where s.shift = 'siang'))::int as hs, (count(*) filter (where s.shift = 'siang' and s.tepat))::int as ts,
           (count(distinct s.kode_mtr) filter (where s.tanpa))::int as tanpa
    from s group by s.tanggal, s.ds_id
  ),
  c as (
    select sd.tanggal, sd.ds_id, count(*)::int as n
    from shift_dikerjakan(p_dari, least(p_sampai, today_wib())) sd join izin on izin.id = sd.ds_id
    group by sd.tanggal, sd.ds_id
  ),
  ab as (
    select ah.tanggal, ah.ds_id, count(*)::int as n
    from actual_harian ah join izin on izin.id = ah.ds_id
    where ah.tanggal between p_dari and least(p_sampai, today_wib())
    group by ah.tanggal, ah.ds_id
  ),
  hari as (
    select g::date as tanggal from generate_series(p_dari::timestamp, least(p_sampai, today_wib())::timestamp, interval '1 day') g
    where p_sampai - p_dari between 0 and 92
  ),
  x as (
    select hr.tanggal, d.id as ds_id, d.nama,
           case when hr.tanggal + a.mulai_pagi::time <= sekarang_zona(d.zona) then coalesce(bh.pagi, kh.kuota_pagi, d.kuota_pagi) else 0 end as bp,
           case when hr.tanggal + a.mulai_tengah::time <= sekarang_zona(d.zona) then coalesce(bh.tengah, kh.kuota_tengah, d.kuota_tengah) else 0 end as bt,
           case when hr.tanggal + a.mulai_siang::time <= sekarang_zona(d.zona) then coalesce(bh.siang, kh.kuota_siang, d.kuota_siang) else 0 end as bs,
           coalesce(h.hp, 0) as hp, coalesce(h.tp, 0) as tp, coalesce(h.ht, 0) as ht, coalesce(h.tt, 0) as tt, coalesce(h.hs, 0) as hs, coalesce(h.ts, 0) as ts,
           coalesce(c.n, 0) as cap, coalesce(ab.n, 0) as dia, coalesce(h.tanpa, 0) as tanpa
    from hari hr cross join izin d cross join a
    left join kuota_harian kh on kh.ds_id = d.id and kh.tanggal = hr.tanggal
    left join budget_harian_dasar(p_dari, p_sampai, p_ds) bh on bh.tanggal = hr.tanggal and bh.ds_id = d.id
    left join h on h.tanggal = hr.tanggal and h.ds_id = d.id
    left join c on c.tanggal = hr.tanggal and c.ds_id = d.id
    left join ab on ab.tanggal = hr.tanggal and ab.ds_id = d.id
    where h.ds_id is not null or exists (select 1 from jadwal j where j.tanggal = hr.tanggal and j.ds_id = d.id and j.shift <> 'off')
  )
  select x.tanggal, x.ds_id, x.nama, x.bp + x.bt + x.bs, least(x.hp, x.bp) + least(x.ht, x.bt) + least(x.hs, x.bs), x.hp + x.ht + x.hs, x.tp + x.tt + x.ts, x.cap, x.dia, x.tanpa,
         x.bp, x.hp, x.tp, x.bt, x.ht, x.tt, x.bs, x.hs, x.ts
  from x order by x.tanggal, x.nama
$$;
