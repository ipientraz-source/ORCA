-- Rekap order per rider dan "Rider teratas" ikut menghitung Captain.
-- Captain juga mengendarai dan melapor order lewat Kode MTR (di prod, belasan laporan Captain per hari, semuanya punya jadwal shift),
-- tetapi rekap_order_rider (0057) dan rekap_order_rider_teratas (0078) hanya mengambil peran 'rider': order Captain ikut di total DS dan tren
-- harian, tetapi tidak muncul di rincian per rider maupun peringkat.
-- Perubahan: peran 'captain' ikut. Captain yang tidak melapor dan tidak terjadwal di rentang itu tidak ditampilkan
-- (rider biasa yang aktif tetap tampil walau 0), jadi daftar tidak penuh baris kosong. Selebihnya sama dengan 0057 dan 0078.

create or replace function rekap_order_rider(p_dari date, p_sampai date, p_ds uuid)
returns table (rider_id uuid, nama text, kode_mtr text, total_order bigint, hari_lapor bigint, hari_jadwal bigint)
language sql stable as $$
  select r.id, r.nama, r.kode_mtr,
    coalesce((select sum(o.jumlah_order) from laporan_order o where o.rider_id = r.id and o.tanggal between p_dari and p_sampai), 0)::bigint,
    (select count(distinct o.tanggal) from laporan_order o where o.rider_id = r.id and o.tanggal between p_dari and p_sampai),
    (select count(distinct j.tanggal) from jadwal j where j.rider_id = r.id and j.shift <> 'off' and j.tanggal between p_dari and p_sampai)
  from riders r
  where r.ds_id = p_ds and p_sampai - p_dari between 0 and 92
    and ((select is_super()) or p_ds = any ((select my_ds_ids())::uuid[]))
    and (
      (r.peran = 'rider' and (r.status = 'aktif' or exists (select 1 from laporan_order o where o.rider_id = r.id and o.tanggal between p_dari and p_sampai)))
      or (r.peran = 'captain' and (
        exists (select 1 from laporan_order o where o.rider_id = r.id and o.tanggal between p_dari and p_sampai)
        or exists (select 1 from jadwal j where j.rider_id = r.id and j.shift <> 'off' and j.tanggal between p_dari and p_sampai)))
    )
  order by 4 desc, r.nama
$$;

create or replace function rekap_order_rider_teratas(p_dari date, p_sampai date, p_min_hari int default 5, p_limit int default 5)
returns table (rider_id uuid, nama text, kode_mtr text, ds_id uuid, ds_nama text, total_order bigint, hari_lapor bigint, rata numeric)
language sql stable as $$
  select r.id, r.nama, r.kode_mtr, r.ds_id, d.nama, s.total, s.hari, round(s.total::numeric / s.hari, 1)
  from riders r
  join ds d on d.id = r.ds_id
  cross join lateral (
    select coalesce(sum(o.jumlah_order), 0)::bigint as total, count(distinct o.tanggal)::bigint as hari
    from laporan_order o where o.rider_id = r.id and o.tanggal between p_dari and p_sampai
  ) s
  where r.peran in ('rider', 'captain') and p_sampai - p_dari between 0 and 92
    and ((select is_super()) or r.ds_id = any ((select my_ds_ids())::uuid[]))
    and s.hari >= greatest(coalesce(p_min_hari, 5), 1)
  order by 8 desc, 6 desc, r.nama
  limit least(greatest(coalesce(p_limit, 5), 1), 50)
$$;
