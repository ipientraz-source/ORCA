-- Rider yang menjalankan dua shift terbaca satu shift: jarak minimal antar clock-in diturunkan dari 5 jam menjadi 4 jam.
--
-- Kasus nyata (DS Surya Sesetan, WITA): satu rider clock-in 09:03 (keluar 13:47) lalu clock-in lagi 13:47 untuk shift siang. Jaraknya 4 jam 44 menit,
-- kurang dari 5 jam, jadi clock-in kedua diabaikan: pagi 1/1, siang 0/1, terbaca 50% padahal kedua shift terisi.
-- Dengan batas 4 jam, clock-in pertama tetap dihitung, clock-in berikutnya dihitung bila jaraknya 4 jam atau lebih dari yang pertama.
--
-- Yang tidak berubah: clock-in kurang dari 3 jam (jam keluar - jam masuk) tetap dibuang lebih dulu (0094); clock-in ulang singkat (mis. 06:00 lalu 06:01)
-- dan clock-in di shift yang sama tetap diabaikan; satu rider dihitung sekali per shift; penentuan shift dari jam masuk (0093).
-- Hanya shift_clockin_bo yang diganti. aktual_bo_semua, Dashboard BO, pesan WA sumber BO, dashboard klien, dan order per shift memakainya lewat fungsi itu.

create or replace function shift_clockin_bo(p_dari date, p_sampai date, p_ds uuid[] default null)
returns table (tanggal date, ds_id uuid, kode_mtr text, shift text, tepat boolean, tanpa boolean)
language sql stable security definer set search_path = public as $$
  with a as (select * from pengaturan_kehadiran where id = 1),
  -- Clock-in dibaca per mitra DAN per shift. Clock-in pertama tiap rider per DS per hari selalu dihitung; clock-in berikutnya dihitung bila jaraknya
  -- 4 jam atau lebih dari yang pertama (rider yang jalan dua shift atau long shift). Clock-in kurang dari 3 jam tidak dihitung sama sekali.
  k as (
    select b.tanggal, b.ds_id, b.kode_mtr, b.masuk_lokal,
           min(b.masuk_lokal) over (partition by b.tanggal, b.ds_id, b.kode_mtr) as pertama
    from kehadiran_bo b join ds on ds.id = b.ds_id
    where b.tanggal between p_dari and least(p_sampai, today_wib())
      and (p_ds is null or b.ds_id = any(p_ds))
      and (b.keluar_wib is null or b.keluar_wib - b.masuk_wib >= interval '3 hours')
  ),
  o as (
    select k.* from k where k.masuk_lokal = k.pertama or k.masuk_lokal >= k.pertama + interval '4 hours'
  )
  -- Shift tiap clock-in dari jam masuk saja (0093). Satu rider dihitung sekali per shift (clock-in paling awal di shift itu); tepat waktu dinilai dari clock-in tersebut.
  select distinct on (o.tanggal, o.ds_id, o.kode_mtr, sh.shift)
         o.tanggal, o.ds_id, o.kode_mtr, sh.shift,
         o.masuk_lokal <= (case sh.shift when 'pagi' then a.mulai_pagi when 'tengah' then a.mulai_tengah else a.mulai_siang end)::time + make_interval(mins => a.toleransi_menit),
         not exists (select 1 from riders r where r.kode_mtr = o.kode_mtr)
  from o cross join a
  cross join lateral (
    select case when o.masuk_lokal <= a.batas_pagi::time then 'pagi' when o.masuk_lokal <= a.batas_tengah::time then 'tengah' else 'siang' end as shift
  ) sh
  order by o.tanggal, o.ds_id, o.kode_mtr, sh.shift, o.masuk_lokal
$$;
