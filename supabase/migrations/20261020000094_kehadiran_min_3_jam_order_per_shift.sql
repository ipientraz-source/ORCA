-- 1. Clock-in BO yang kurang dari 3 jam (jam keluar - jam masuk) tidak dihitung masuk. Jam keluar kosong (masih bekerja atau data belum ada) tetap dihitung.
--    Berlaku untuk semua perhitungan "hadir" dari BO: Dashboard BO, Clock-in BO, pesan WA sumber BO, dashboard klien, tepat waktu. Clock-in singkat dibuang
--    SEBELUM aturan "clock-in pertama" dan "jarak 5 jam": clock-in salah di pagi hari tidak lagi menutupi clock-in yang sebenarnya.
-- 2. Penentuan shift tiap clock-in (isi aktual_bo_semua sejak 0093) diekstrak ke fungsi internal shift_clockin_bo, supaya aturan yang sama dipakai
--    aktual_bo_semua dan pembagian order per shift di bawah. Hasil aktual_bo_semua tidak berubah selain aturan 3 jam.
-- 3. order_per_shift_rider (Super-admin): order klien (order_klien, hanya total per rider per hari) ditabrakkan dengan shift dari clock-in BO.
--      * rider satu shift: seluruh order hari itu = shift tersebut ('persis')
--      * rider dua shift atau lebih: total hari DIBAGI ke shift-nya, berdasarkan rata-rata order rider satu shift di DS dan hari yang sama. Bila ada shift
--        yang tidak punya pembanding, dibagi sama rata. Pembulatan memakai sisa terbesar sehingga jumlahnya tetap sama dengan total hari ('estimasi')
--      * order rider yang tidak punya clock-in sah (mis. kurang dari 3 jam, atau tidak ada di BO): shift kosong ('tanpa_shift')
--    Pembagian hanya memakai data DS dan hari yang sama, bukan rentang yang diminta, jadi angkanya tidak berubah bila rentang tampilan diubah.
--    Hanya selesai yang dibagi; ontime dan late tetap per hari karena jamnya tidak diketahui.

create or replace function shift_clockin_bo(p_dari date, p_sampai date, p_ds uuid[] default null)
returns table (tanggal date, ds_id uuid, kode_mtr text, shift text, tepat boolean, tanpa boolean)
language sql stable security definer set search_path = public as $$
  with a as (select * from pengaturan_kehadiran where id = 1),
  -- Clock-in dibaca per mitra DAN per shift. Clock-in pertama tiap rider per DS per hari selalu dihitung; clock-in berikutnya dihitung bila jaraknya
  -- 5 jam atau lebih dari yang pertama (rider yang jalan dua shift atau long shift). Clock-in kurang dari 3 jam tidak dihitung sama sekali.
  k as (
    select b.tanggal, b.ds_id, b.kode_mtr, b.masuk_lokal,
           min(b.masuk_lokal) over (partition by b.tanggal, b.ds_id, b.kode_mtr) as pertama
    from kehadiran_bo b join ds on ds.id = b.ds_id
    where b.tanggal between p_dari and least(p_sampai, today_wib())
      and (p_ds is null or b.ds_id = any(p_ds))
      and (b.keluar_wib is null or b.keluar_wib - b.masuk_wib >= interval '3 hours')
  ),
  o as (
    select k.* from k where k.masuk_lokal = k.pertama or k.masuk_lokal >= k.pertama + interval '5 hours'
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
revoke execute on function shift_clockin_bo(date, date, uuid[]) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function shift_clockin_bo(date, date, uuid[]) to service_role;
  end if;
end $$;

create or replace function aktual_bo_semua(p_dari date, p_sampai date, p_ds uuid[] default null)
returns table (tanggal date, ds_id uuid, ds_nama text, kebutuhan int, terpenuhi int, hadir int, tepat int, captain int, diabsen int, tanpa_orca int,
               b_pagi int, h_pagi int, t_pagi int, b_tengah int, h_tengah int, t_tengah int, b_siang int, h_siang int, t_siang int)
language sql stable security definer set search_path = public as $$
  with a as (select * from pengaturan_kehadiran where id = 1),
  izin as (
    select d.id, d.nama, d.kuota_pagi, d.kuota_tengah, d.kuota_siang from ds d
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

create or replace function order_per_shift_rider(p_dari date, p_sampai date, p_ds uuid default null)
returns table (tanggal date, ds_id uuid, ds_nama text, kode_mtr text, rider_nama text, shift text, selesai int, selesai_hari int, jml_shift int, dasar text)
language sql stable security definer set search_path = public as $$
  with ok as (
    select o.tanggal, o.ds_id, o.kode_mtr, o.selesai from order_klien o
    where is_super() and p_sampai - p_dari between 0 and 92 and o.tanggal between p_dari and p_sampai and (p_ds is null or o.ds_id = p_ds)
  ),
  rs as (
    select s.tanggal, s.ds_id, s.kode_mtr, s.shift
    from shift_clockin_bo(p_dari, p_sampai, case when p_ds is null then null else array[p_ds] end) s
    where is_super()
  ),
  jml as (select r.tanggal, r.ds_id, r.kode_mtr, count(*)::int as n from rs r group by r.tanggal, r.ds_id, r.kode_mtr),
  -- pembanding: rata-rata order rider satu shift di DS dan hari yang sama, per shift
  tunggal as (
    select r.tanggal, r.ds_id, r.shift, avg(ok.selesai)::numeric as rata
    from rs r
    join jml j on j.tanggal = r.tanggal and j.ds_id = r.ds_id and j.kode_mtr = r.kode_mtr
    join ok on ok.tanggal = r.tanggal and ok.ds_id = r.ds_id and ok.kode_mtr = r.kode_mtr
    where j.n = 1
    group by r.tanggal, r.ds_id, r.shift
  ),
  -- bobot tiap shift sebuah rider: rata-rata pembanding bila SEMUA shift rider itu punya pembanding (lebih dari 0), selain itu semuanya berbobot sama
  bagi as (
    select ok.tanggal, ok.ds_id, ok.kode_mtr, r.shift, ok.selesai, j.n,
           case when (count(*) filter (where t.rata > 0) over w) = j.n then t.rata else 1 end as bobot
    from ok
    join rs r on r.tanggal = ok.tanggal and r.ds_id = ok.ds_id and r.kode_mtr = ok.kode_mtr
    join jml j on j.tanggal = ok.tanggal and j.ds_id = ok.ds_id and j.kode_mtr = ok.kode_mtr
    left join tunggal t on t.tanggal = r.tanggal and t.ds_id = r.ds_id and t.shift = r.shift
    window w as (partition by ok.tanggal, ok.ds_id, ok.kode_mtr)
  ),
  porsi as (
    select b.*, b.selesai * b.bobot / sum(b.bobot) over (partition by b.tanggal, b.ds_id, b.kode_mtr) as mentah from bagi b
  ),
  -- pembulatan sisa terbesar: lantai tiap porsi, sisanya (selesai - jumlah lantai) diberikan satu-satu ke porsi dengan pecahan terbesar
  lantai as (
    select p.*, floor(p.mentah)::int as bawah,
           row_number() over (partition by p.tanggal, p.ds_id, p.kode_mtr order by (p.mentah - floor(p.mentah)) desc, p.shift) as urut,
           p.selesai - sum(floor(p.mentah)::int) over (partition by p.tanggal, p.ds_id, p.kode_mtr) as sisa
    from porsi p
  )
  select l.tanggal, l.ds_id, d.nama, l.kode_mtr, rd.nama, l.shift, l.bawah + case when l.urut <= l.sisa then 1 else 0 end, l.selesai, l.n,
         case when l.n = 1 then 'persis' else 'estimasi' end
  from lantai l
  join ds d on d.id = l.ds_id
  left join lateral (select r.nama from riders r where r.kode_mtr = l.kode_mtr limit 1) rd on true
  union all
  select ok.tanggal, ok.ds_id, d.nama, ok.kode_mtr, rd.nama, null::text, ok.selesai, ok.selesai, 0, 'tanpa_shift'
  from ok
  join ds d on d.id = ok.ds_id
  left join lateral (select r.nama from riders r where r.kode_mtr = ok.kode_mtr limit 1) rd on true
  where not exists (select 1 from rs where rs.tanggal = ok.tanggal and rs.ds_id = ok.ds_id and rs.kode_mtr = ok.kode_mtr)
  order by 1, 3, 4, 6
$$;
revoke execute on function order_per_shift_rider(date, date, uuid) from public, anon;
grant execute on function order_per_shift_rider(date, date, uuid) to authenticated;
