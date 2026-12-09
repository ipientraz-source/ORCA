-- Zona waktu per DS (WIB, WITA, WIT).
--
-- Aturan sistem sejak migrasi ini:
--   * HARI operasional satu: tanggal laporan, jadwal, dan pesan WA mengikuti WIB (today_wib()), supaya laporan lintas DS tetap cocok.
--   * JAM shift mengikuti zona DS: mulai_pagi/tengah/siang di pengaturan_kehadiran dan penutupan hari pukul 22:00 adalah jam setempat.
--
-- Sebelumnya jam mulai shift (mis. 06:00 lokal) dibandingkan dengan jam WIB. Untuk DS WITA budget shift baru dihitung satu jam terlambat
-- (pukul 06:00 WIB, padahal shift mulai 05:00 WIB). Fungsi yang diperbaiki: aktual_bo_semua (Dashboard BO dan pesan WA sumber BO),
-- laporan_fulfillment dan laporan_ds (batas hari dianggap selesai pukul 22:00 setempat).
--
-- ds.zona terisi dari data clock-in BO (kolom zona di kehadiran_bo) dan mengikuti otomatis bila hub pindah zona. DS tanpa data clock-in
-- tetap WIB sampai ada data. Hanya Super-admin yang boleh mengubahnya langsung (lihat ds_guard).

alter table ds add column if not exists zona text not null default 'WIB' check (zona in ('WIB', 'WITA', 'WIT'));

-- isi awal dari clock-in terbaru tiap DS
update ds d set zona = z.zona
from (select distinct on (k.ds_id) k.ds_id, k.zona from kehadiran_bo k where k.ds_id is not null order by k.ds_id, k.tanggal desc, k.masuk_wib desc) z
where z.ds_id = d.id and d.zona is distinct from z.zona;

create or replace function zona_tz(p_zona text) returns text language sql immutable as $$
  select case p_zona when 'WITA' then 'Asia/Makassar' when 'WIT' then 'Asia/Jayapura' else 'Asia/Jakarta' end
$$;

-- jam dinding setempat sekarang untuk zona itu (tanpa zona waktu, supaya bisa dibandingkan dengan tanggal + jam mulai shift)
create or replace function sekarang_zona(p_zona text) returns timestamp language sql stable as $$
  select now() at time zone zona_tz(p_zona)
$$;

-- DS mengikuti zona clock-in BO terbaru. Hanya baris dua hari terakhir yang dihitung supaya tarikan ulang data lama tidak membalik zona.
create or replace function ds_ikuti_zona_bo() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ds_id is not null and new.tanggal >= today_wib() - 1 then
    update ds set zona = new.zona where id = new.ds_id and zona is distinct from new.zona;
  end if;
  return null;
end $$;
drop trigger if exists kehadiran_bo_zona on kehadiran_bo;
create trigger kehadiran_bo_zona after insert or update of zona on kehadiran_bo for each row execute function ds_ikuti_zona_bo();

-- Arcon tetap hanya boleh mengubah kuota (migrasi 0018 dan 0079): zona turunan dari data BO, bukan isian.
create or replace function ds_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_user = 'authenticated' and not is_super() then
    if (new.id, new.nama, new.captain_id, new.arcon_id, new.group_wa_id, new.klien_id, new.kode_toko, new.zona)
       is distinct from (old.id, old.nama, old.captain_id, old.arcon_id, old.group_wa_id, old.klien_id, old.kode_toko, old.zona) then
      raise exception 'Arcon hanya boleh mengubah kebutuhan rider (kuota) DS';
    end if;
  end if;
  return new;
end $$;

-- ───────── jam mulai shift dan penutupan hari menurut zona DS (definisi sebelumnya: 0094 dan 0050, hanya satu ekspresi yang berubah) ─────────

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
           case when hr.tanggal + a.mulai_pagi::time <= sekarang_zona(d.zona) then coalesce(kh.kuota_pagi, d.kuota_pagi) else 0 end as bp,
           case when hr.tanggal + a.mulai_tengah::time <= sekarang_zona(d.zona) then coalesce(kh.kuota_tengah, d.kuota_tengah) else 0 end as bt,
           case when hr.tanggal + a.mulai_siang::time <= sekarang_zona(d.zona) then coalesce(kh.kuota_siang, d.kuota_siang) else 0 end as bs,
           coalesce(h.hp, 0) as hp, coalesce(h.tp, 0) as tp, coalesce(h.ht, 0) as ht, coalesce(h.tt, 0) as tt, coalesce(h.hs, 0) as hs, coalesce(h.ts, 0) as ts,
           coalesce(c.n, 0) as cap, coalesce(ab.n, 0) as dia, coalesce(h.tanpa, 0) as tanpa
    from hari hr cross join izin d cross join a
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

create or replace function laporan_fulfillment(p_dari date, p_sampai date)
returns table (tanggal date, ds_id uuid, ds_nama text, kebutuhan_pagi int, kebutuhan_siang int,
               terpenuhi_pagi int, terpenuhi_siang int, terpenuhi_lain int, lapor_pagi boolean, lapor_siang boolean, siang_jatuh_tempo boolean)
language sql stable as $$
  with w as (
    select s.tanggal, s.ds_id,
           (count(*) filter (where s.shift = 'pagi'))::int as pagi,
           (count(*) filter (where s.shift = 'siang'))::int as siang,
           (count(*) filter (where s.shift is null or s.shift not in ('pagi', 'siang')))::int as lain
    from shift_dikerjakan(p_dari, least(p_sampai, today_wib())) s
    group by s.tanggal, s.ds_id
  )
  select g.tgl::date, d.id, d.nama,
    coalesce(k.kuota_pagi, d.kuota_pagi), coalesce(k.kuota_siang, d.kuota_siang),
    coalesce(w.pagi, 0), coalesce(w.siang, 0), coalesce(w.lain, 0),
    exists (select 1 from jadwal j join actual_harian a on a.tanggal = j.tanggal and a.rider_id = j.rider_id and absensi_sendiri(a.status, a.tanggal, a.backup_untuk_id, a.tukar_dikonfirmasi)
            where j.ds_id = d.id and j.tanggal = g.tgl::date and j.shift = 'pagi'),
    exists (select 1 from jadwal j join actual_harian a on a.tanggal = j.tanggal and a.rider_id = j.rider_id and absensi_sendiri(a.status, a.tanggal, a.backup_untuk_id, a.tukar_dikonfirmasi)
            where j.ds_id = d.id and j.tanggal = g.tgl::date and j.shift = 'siang'),
    (g.tgl::date <= (sekarang_zona(d.zona) - interval '22 hours')::date)
  from ds d
  cross join generate_series(p_dari::timestamp, least(p_sampai, today_wib())::timestamp, interval '1 day') g(tgl)
  left join kuota_harian k on k.ds_id = d.id and k.tanggal = g.tgl::date
  left join w on w.tanggal = g.tgl::date and w.ds_id = d.id
  where is_super() or d.id = any(my_ds_ids())
  order by g.tgl, d.nama
$$;

create or replace function laporan_ds(p_dari date, p_sampai date)
returns table (ds_id uuid, ds_nama text, dijadwalkan int, terisi int, patuh int, alpha int, tukar int, pengganti int,
               belum_diisi int, hari_belum_isi int, terakhir_input timestamptz, pagi_belum_isi int, siang_belum_isi int)
language sql stable as $$
  select d.id, d.nama,
    (select count(*) from jadwal j where j.ds_id = d.id and j.shift <> 'off' and j.tanggal between p_dari and p_sampai)::int,
    (select count(*) from jadwal j join actual_harian a on a.tanggal = j.tanggal and a.rider_id = j.rider_id and absensi_sendiri(a.status, a.tanggal, a.backup_untuk_id, a.tukar_dikonfirmasi)
       where j.ds_id = d.id and j.shift <> 'off' and j.tanggal between p_dari and p_sampai)::int,
    (select count(*) from jadwal j join actual_harian a on a.tanggal = j.tanggal and a.rider_id = j.rider_id and absensi_sendiri(a.status, a.tanggal, a.backup_untuk_id, a.tukar_dikonfirmasi)
       where j.ds_id = d.id and j.shift <> 'off' and j.tanggal between p_dari and p_sampai and a.status = 'hadir')::int,
    (select count(*) from actual_harian a where a.ds_id = d.id and a.tanggal between p_dari and p_sampai and a.status = 'alpha')::int,
    (select count(*) from actual_harian a where a.ds_id = d.id and a.tanggal between p_dari and p_sampai and a.status in ('tukar', 'tukar_libur'))::int,
    (select count(*) from actual_harian a where a.ds_id = d.id and a.tanggal between p_dari and p_sampai and a.status = 'pengganti')::int,
    (select count(*) from jadwal j where j.ds_id = d.id and j.shift <> 'off'
       and j.tanggal between p_dari and least(p_sampai, today_wib())
       and not exists (select 1 from actual_harian a where a.tanggal = j.tanggal and a.rider_id = j.rider_id and absensi_sendiri(a.status, a.tanggal, a.backup_untuk_id, a.tukar_dikonfirmasi)))::int,
    (select count(distinct j.tanggal) from jadwal j where j.ds_id = d.id and j.shift <> 'off'
       and j.tanggal between p_dari and least(p_sampai, today_wib())
       and not exists (select 1 from actual_harian a where a.tanggal = j.tanggal and a.ds_id = d.id))::int,
    (select max(a.jam_input) from actual_harian a where a.ds_id = d.id),
    (select count(distinct j.tanggal) from jadwal j where j.ds_id = d.id and j.shift = 'pagi'
       and j.tanggal between p_dari and least(p_sampai, today_wib())
       and not exists (select 1 from jadwal j2 join actual_harian a on a.tanggal = j2.tanggal and a.rider_id = j2.rider_id and absensi_sendiri(a.status, a.tanggal, a.backup_untuk_id, a.tukar_dikonfirmasi)
                       where j2.ds_id = d.id and j2.tanggal = j.tanggal and j2.shift = 'pagi'))::int,
    (select count(distinct j.tanggal) from jadwal j where j.ds_id = d.id and j.shift = 'siang'
       and j.tanggal between p_dari and least(p_sampai, (sekarang_zona(d.zona) - interval '22 hours')::date)
       and not exists (select 1 from jadwal j2 join actual_harian a on a.tanggal = j2.tanggal and a.rider_id = j2.rider_id and absensi_sendiri(a.status, a.tanggal, a.backup_untuk_id, a.tukar_dikonfirmasi)
                       where j2.ds_id = d.id and j2.tanggal = j.tanggal and j2.shift = 'siang'))::int
  from ds d
  where is_super() or d.id = any(my_ds_ids())
  order by d.nama
$$;
