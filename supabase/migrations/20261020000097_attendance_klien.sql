-- 0097. Menu Attendance di akun klien: ringkasan budget per toko per shift (sama dengan Dash Attendance) dan daftar clock-in per rider, hanya untuk toko milik klien itu.
-- Akses sama persis dengan dashboard_klien_bo (0082): Super-admin (semua toko klien), Arcon (hanya DS yang dipegang), atau akun klien (hanya klien miliknya).
-- Akun klien tidak membaca tabel kehadiran_bo, pengaturan_kehadiran, maupun riders: semua lewat dua fungsi SECURITY DEFINER di bawah.
-- Identitas rider yang keluar hanya KODE MITRA (tanpa nama), sama seperti Detail Order. Kolom internal (captain, diabsen, tanpa_orca, hub, id baris) tidak ikut.
--
-- kehadiran_klien_ringkasan: kebutuhan (budget), terpenuhi, hadir, dan tepat waktu per toko per hari, dengan pecahan tiap shift. Angkanya dari aktual_bo_semua,
--   jadi sama dengan Dashboard BO. Rentang di atas 92 hari dipangkas ke 92 hari terakhir (batas aktual_bo_semua).
-- kehadiran_klien_daftar: satu baris per clock-in, dengan shift (dari jam masuk), tepat waktu, dan penanda clock-in kurang dari 3 jam (tidak dihitung masuk),
--   seperti Daftar clock-in di Dash Attendance. Disaring per shift, status, dan kode mitra; berhalaman (p_limit maksimal 1000) dan kolom total = jumlah baris
--   yang lolos saring.

create or replace function kehadiran_klien_ringkasan(p_klien uuid, p_dari date, p_sampai date, p_ds uuid[] default null)
returns table (tanggal date, ds_id uuid, ds_nama text, kebutuhan int, terpenuhi int, hadir int, tepat int,
               b_pagi int, h_pagi int, t_pagi int, b_tengah int, h_tengah int, t_tengah int, b_siang int, h_siang int, t_siang int)
language sql stable security definer set search_path = public as $$
  select a.tanggal, a.ds_id, a.ds_nama, a.kebutuhan, a.terpenuhi, a.hadir, a.tepat,
         a.b_pagi, a.h_pagi, a.t_pagi, a.b_tengah, a.h_tengah, a.t_tengah, a.b_siang, a.h_siang, a.t_siang
  from aktual_bo_semua(
         greatest(p_dari, p_sampai - 91), p_sampai,
         coalesce((select array_agg(d.id) from ds d
                   where d.klien_id = p_klien and (p_ds is null or d.id = any(p_ds))
                     and ((select is_super()) or ((select my_peran()) = 'arcon' and d.id = any ((select my_ds_ids())::uuid[])) or p_klien = (select klien_saya()))),
                 '{}'::uuid[])) a
  where p_sampai - p_dari between 0 and 400
  order by a.tanggal desc, a.ds_nama
$$;

create or replace function kehadiran_klien_daftar(p_klien uuid, p_dari date, p_sampai date, p_ds uuid[] default null, p_shift text default null,
                                                  p_status text default null, p_cari text default null, p_limit int default 50, p_offset int default 0)
returns table (total bigint, tanggal date, ds_id uuid, ds_nama text, kode_mtr text, masuk_lokal time, zona text, keluar_lokal timestamp, shift text, tepat boolean, singkat boolean)
language sql stable security definer set search_path = public as $$
  with a as (select * from pengaturan_kehadiran where id = 1),
  izin as (
    select d.id, d.nama from ds d
    where d.klien_id = p_klien and (p_ds is null or d.id = any(p_ds))
      and ((select is_super()) or ((select my_peran()) = 'arcon' and d.id = any ((select my_ds_ids())::uuid[])) or p_klien = (select klien_saya()))
  ),
  b as (
    select k.tanggal, k.ds_id, izin.nama as ds_nama, k.kode_mtr, k.masuk_lokal, k.zona,
           (k.keluar_wib at time zone (case k.zona when 'WITA' then 'Asia/Makassar' when 'WIT' then 'Asia/Jayapura' else 'Asia/Jakarta' end)) as keluar_lokal,
           sh.shift,
           k.masuk_lokal <= (case sh.shift when 'pagi' then a.mulai_pagi when 'tengah' then a.mulai_tengah else a.mulai_siang end)::time + make_interval(mins => a.toleransi_menit) as tepat,
           k.keluar_wib is not null and k.keluar_wib - k.masuk_wib < interval '3 hours' as singkat
    from kehadiran_bo k
    join izin on izin.id = k.ds_id
    cross join a
    cross join lateral (
      select case when k.masuk_lokal <= a.batas_pagi::time then 'pagi' when k.masuk_lokal <= a.batas_tengah::time then 'tengah' else 'siang' end as shift
    ) sh
    where k.tanggal between p_dari and p_sampai and p_sampai - p_dari between 0 and 92
  )
  select count(*) over (), b.tanggal, b.ds_id, b.ds_nama, b.kode_mtr, b.masuk_lokal, b.zona, b.keluar_lokal, b.shift, b.tepat, b.singkat
  from b
  where (p_shift is null or b.shift = p_shift)
    and (p_status is null or (p_status = 'tepat') = b.tepat)
    and (p_cari is null or b.kode_mtr ilike '%' || replace(replace(replace(p_cari, '\', '\\'), '%', '\%'), '_', '\_') || '%')
  order by b.tanggal desc, b.masuk_lokal desc, b.kode_mtr
  limit greatest(1, least(coalesce(p_limit, 50), 1000)) offset greatest(coalesce(p_offset, 0), 0)
$$;

revoke execute on function kehadiran_klien_ringkasan(uuid, date, date, uuid[]) from public, anon;
revoke execute on function kehadiran_klien_daftar(uuid, date, date, uuid[], text, text, text, int, int) from public, anon;
grant execute on function kehadiran_klien_ringkasan(uuid, date, date, uuid[]) to authenticated;
grant execute on function kehadiran_klien_daftar(uuid, date, date, uuid[], text, text, text, int, int) to authenticated;
