-- Shift tiap clock-in pada fulfillment aktual (Dashboard BO, menu Clock-in BO, pesan WA sumber BO, dashboard klien) kini dibaca HANYA dari jam clock-in BO.
-- Sebelumnya (0070, 0073, 0074) rider yang clock-in sekali mengikuti laporan absensi Captain lebih dulu, lalu jadwal, baru jam masuk. Akibatnya data BO
-- bisa dibantah catatan Captain: mis. Alam Sutera 1 Des 2026, rider clock-in 13:52 dicatat Captain sebagai pengganti shift Pagi, sehingga Pagi tampil 11/10
-- dan Siang 9/10 padahal Pagi 10 dan Siang 10. Clock-in BO adalah sumber data kehadiran, jadi shiftnya ditentukan jam masuk: sampai batas_pagi = pagi,
-- sampai batas_tengah = tengah, selebihnya siang (pengaturan_kehadiran). Rider yang clock-in dua kali (selisih 5 jam atau lebih) sudah dibaca dengan aturan
-- jam ini sejak 0067, sekarang semua clock-in sama.
-- Hanya isi aktual_bo_semua yang berubah (CTE sk dan cabang laporan Captain/jadwal dibuang); kolom keluaran, hak akses, aktual_bo, aktual_bo_harian, dan semua
-- yang memakainya tidak berubah. Kolom captain dan diabsen (perbandingan dengan absensi Captain) tetap ada.
-- Catatan: bila kelak ada DS yang memakai shift Tengah dengan jam mulai jauh setelah batas pagi, rider Tengah yang clock-in lebih awal dari batas pagi akan terbaca Pagi.

create or replace function aktual_bo_semua(p_dari date, p_sampai date, p_ds uuid[] default null)
returns table (tanggal date, ds_id uuid, ds_nama text, kebutuhan int, terpenuhi int, hadir int, tepat int, captain int, diabsen int, tanpa_orca int,
               b_pagi int, h_pagi int, t_pagi int, b_tengah int, h_tengah int, t_tengah int, b_siang int, h_siang int, t_siang int)
language sql stable security definer set search_path = public as $$
  with a as (select * from pengaturan_kehadiran where id = 1),
  izin as (
    select d.id, d.nama, d.kuota_pagi, d.kuota_tengah, d.kuota_siang from ds d
    where p_ds is null or d.id = any(p_ds)
  ),
  -- Clock-in dibaca per mitra DAN per shift. Clock-in pertama tiap rider per DS per hari selalu dihitung; clock-in berikutnya dihitung bila jaraknya
  -- 5 jam atau lebih dari yang pertama (rider yang jalan dua shift atau long shift). Clock-in ulang dalam waktu singkat (mis. 06:00 lalu 06:01) diabaikan.
  k as (
    select b.tanggal, b.ds_id, b.kode_mtr, b.masuk_lokal,
           min(b.masuk_lokal) over (partition by b.tanggal, b.ds_id, b.kode_mtr) as pertama
    from kehadiran_bo b join izin on izin.id = b.ds_id
    where b.tanggal between p_dari and least(p_sampai, today_wib())
  ),
  o as (
    select k.* from k where k.masuk_lokal = k.pertama or k.masuk_lokal >= k.pertama + interval '5 hours'
  ),
  -- Shift tiap clock-in dari jam masuk saja. Satu rider dihitung sekali per shift (clock-in paling awal di shift itu); tepat waktu dinilai dari clock-in tersebut.
  s as (
    select distinct on (o.tanggal, o.ds_id, o.kode_mtr, sh.shift)
           o.tanggal, o.ds_id, o.kode_mtr, sh.shift,
           o.masuk_lokal <= (case sh.shift when 'pagi' then a.mulai_pagi when 'tengah' then a.mulai_tengah else a.mulai_siang end)::time + make_interval(mins => a.toleransi_menit) as tepat,
           not exists (select 1 from riders r where r.kode_mtr = o.kode_mtr) as tanpa
    from o cross join a
    cross join lateral (
      select case when o.masuk_lokal <= a.batas_pagi::time then 'pagi' when o.masuk_lokal <= a.batas_tengah::time then 'tengah' else 'siang' end as shift
    ) sh
    order by o.tanggal, o.ds_id, o.kode_mtr, sh.shift, o.masuk_lokal
  ),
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
           case when hr.tanggal < today_wib() or w.t >= a.mulai_pagi::time then coalesce(kh.kuota_pagi, d.kuota_pagi) else 0 end as bp,
           case when hr.tanggal < today_wib() or w.t >= a.mulai_tengah::time then coalesce(kh.kuota_tengah, d.kuota_tengah) else 0 end as bt,
           case when hr.tanggal < today_wib() or w.t >= a.mulai_siang::time then coalesce(kh.kuota_siang, d.kuota_siang) else 0 end as bs,
           coalesce(h.hp, 0) as hp, coalesce(h.tp, 0) as tp, coalesce(h.ht, 0) as ht, coalesce(h.tt, 0) as tt, coalesce(h.hs, 0) as hs, coalesce(h.ts, 0) as ts,
           coalesce(c.n, 0) as cap, coalesce(ab.n, 0) as dia, coalesce(h.tanpa, 0) as tanpa
    from hari hr cross join izin d cross join a
    cross join (select (now() at time zone 'Asia/Jakarta')::time as t) w
    left join kuota_harian kh on kh.ds_id = d.id and kh.tanggal = hr.tanggal
    left join h on h.tanggal = hr.tanggal and h.ds_id = d.id
    left join c on c.tanggal = hr.tanggal and c.ds_id = d.id
    left join ab on ab.tanggal = hr.tanggal and ab.ds_id = d.id
    where h.ds_id is not null or exists (select 1 from jadwal j where j.tanggal = hr.tanggal and j.ds_id = d.id and j.shift <> 'off')
  )
  select x.tanggal, x.ds_id, x.nama, x.bp + x.bt + x.bs, least(x.hp, x.bp) + least(x.ht, x.bt) + least(x.hs, x.bs), x.hp + x.ht + x.hs, x.tp + x.tt + x.ts, x.cap, x.dia, x.tanpa,
         x.bp, x.hp, x.tp, x.bt, x.ht, x.tt, x.bs, x.hs, x.ts
  from x order by x.tanggal, x.nama
$$;
