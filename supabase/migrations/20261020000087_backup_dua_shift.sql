-- Batas 2 shift per rider per hari, baik rider itu terjadwal maupun libur. Sebelumnya rider tanpa jadwal (libur) hanya boleh MENUTUP SATU shift
-- (satu isian pengganti per hari), padahal rider terjadwal boleh bekerja shift sendiri + menutup satu shift lain (2 shift). Akibatnya rider libur
-- yang pagi menjadi pengganti rider sakit tidak muncul di daftar pengganti saat siang ingin lanjut menutup shift rider lain.
--
-- ATURAN: rider terjadwal = shift miliknya + 1 shift tambahan (tidak berubah). Rider libur/tanpa jadwal = sampai 2 shift tambahan, dan kedua shift
-- yang ditutup harus BERBEDA. Shift ketiga ditolak. Insentif tiap shift sendiri-sendiri (satu isian pengganti per rider yang digantikan, masing-masing
-- punya nominalnya), dan tiap rider yang tidak hadir tetap kena potongan menurut isiannya sendiri.
--
-- TEKNIS: kunci unik actual_harian_satu_jenis kini (tanggal, rider, jenis isian, rider yang digantikan). Untuk isian biasa kunci terakhir selalu
-- kosong (tetap satu isian biasa per rider per hari); isian pengganti unik per rider yang digantikan (satu rider bisa punya dua). Data lama
-- (paling banyak satu isian per jenis) otomatis memenuhi kunci baru. catat_actual disalin dari 0053 dengan tiga perubahan (aturan batas, pemeriksaan
-- shift berbeda, dan target ON CONFLICT). riwayat_absensi_rider dan pengganti_rider kini mengambil shift tiap isian pengganti lewat shift_ditutup
-- (shift rider yang digantikannya, atau shift rekan tukarnya), bukan "satu shift pengganti per rider", supaya dua isian tidak menampilkan shift yang sama.
-- Berkas ini sudah diselaraskan dengan versi yang berjalan di produksi (catat_actual dan dua fungsi akun rider memakai shift_ditutup).

drop index actual_harian_satu_jenis;
create unique index actual_harian_satu_jenis on actual_harian
  (tanggal, rider_id, ((status = 'pengganti')), (coalesce(case when status = 'pengganti' then backup_untuk_id end, '00000000-0000-0000-0000-000000000000'::uuid)));

-- Shift yang ditutup seorang pengganti untuk rider yang tidak hadir: rider yang bertukar shift sebenarnya mengerjakan shift REKANNYA, jadi bila ada
-- isian tukar (selain dengan pengganti itu sendiri) yang dipakai shift rekannya; selain itu shift terjadwal rider yang digantikan.
create or replace function shift_ditutup(p_tanggal date, p_absen uuid, p_pengganti uuid default null) returns shift_t
language sql stable set search_path = public as $$
  select coalesce(
    -- isian tukar milik rider itu sendiri (belum dicatat tidak hadir)
    (select j.shift from actual_harian t
       join jadwal j on j.tanggal = t.tanggal and j.rider_id = t.backup_untuk_id and j.shift <> 'off'
      where t.tanggal = p_tanggal and t.rider_id = p_absen and t.status = 'tukar' and t.backup_untuk_id is distinct from p_pengganti limit 1),
    -- sudah dicatat tidak hadir: isian tukar REKANNYA yang menunjuk ke dia. Rider ini mengerjakan shift terjadwal rekan itu, jadi itulah yang ditutup
    (select j.shift from actual_harian t
       join jadwal j on j.tanggal = t.tanggal and j.rider_id = t.rider_id and j.shift <> 'off'
      where t.tanggal = p_tanggal and t.backup_untuk_id = p_absen and t.status = 'tukar' and t.rider_id is distinct from p_pengganti limit 1),
    (select j.shift from jadwal j where j.tanggal = p_tanggal and j.rider_id = p_absen and j.shift <> 'off' limit 1))
$$;
-- Fungsi internal: hanya dipanggil dari dalam catat_actual (yang berjalan sebagai pemilik), tidak terbuka lewat API.
revoke execute on function shift_ditutup(date, uuid, uuid) from public, anon, authenticated;

create or replace function catat_actual(p_tanggal date, p_rider uuid, p_status actual_status_t,
                             p_backup uuid default null, p_penjelasan text default null,
                             p_potongan boolean default null, p_insentif int default 0,
                             p_tanpa_pengganti boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_ds uuid; v_me uuid := me(); v_ins int := coalesce(p_insentif, 0); v_tanpa boolean := coalesce(p_tanpa_pengganti, false);
  v_sr shift_t; v_sb shift_t; v_kerja shift_t; v_sx shift_t; v_partner uuid; v_tahan boolean := false; v_jadwal boolean; v_dua boolean := false; v_b_jadwal boolean; v_lain int;
begin
  if is_super() or my_peran() = 'arcon' then
    select ds_id into v_ds from riders where id = p_rider;
    if v_ds is null then raise exception 'Rider belum punya DS, masukkan ke DS dulu'; end if;
    -- Arcon hanya boleh membantu mengisi untuk DS yang ia pegang
    if not is_super() and not (v_ds = any(my_ds_ids())) then raise exception 'Rider bukan anggota DS yang Anda pegang'; end if;
  else
    v_ds := my_ds();
    if v_ds is null then raise exception 'Hanya Captain, Arcon, atau Super-admin yang bisa mengisi actual'; end if;
  end if;
  if p_tanggal > today_wib() then raise exception 'Tidak bisa mengisi actual untuk tanggal mendatang'; end if;
  if not exists (select 1 from riders where id = p_rider and ds_id = v_ds) then
    raise exception 'Rider bukan anggota DS Anda';
  end if;
  if p_backup is not null and (p_backup = p_rider or not exists (select 1 from riders where id = p_backup and ds_id = v_ds)) then
    raise exception 'Backup/rekan harus rider lain di DS Anda';
  end if;
  if p_status = 'tukar' and p_backup is null then raise exception 'Tukar terencana wajib memilih rekan'; end if;
  if p_status = 'tukar' then
    -- tukar dua arah: keduanya terjadwal di shift BERBEDA (pagi jadi siang, siang jadi pagi). Rekan tanpa jadwal: perilaku lama (rekan jadi pengganti).
    select shift into v_sr from jadwal j where j.tanggal = p_tanggal and j.rider_id = p_rider and j.shift <> 'off';
    select shift into v_sb from jadwal j where j.tanggal = p_tanggal and j.rider_id = p_backup and j.shift <> 'off';
    if v_sr is not null and v_sb is not null and v_sr = v_sb then
      raise exception 'Tukar shift butuh dua rider di shift yang berbeda';
    end if;
    v_dua := v_sr is not null and v_sb is not null;
  end if;
  if p_status = 'hadir' and p_backup is not null then
    raise exception 'Rider pengganti hanya untuk rider yang tidak hadir';
  end if;
  if v_tanpa and p_status not in ('alpha', 'izin', 'sakit', 'tukar_libur') then
    raise exception '"Tidak dapat pengganti" hanya untuk alpha, izin, sakit, atau tukar libur';
  end if;
  if v_ins < 0 then raise exception 'Nominal insentif tidak boleh negatif'; end if;
  if v_ins > 0 and not (p_status = 'pengganti' or (p_status in ('alpha', 'izin', 'sakit', 'tukar_libur') and p_backup is not null)) then
    raise exception 'Insentif hanya untuk rider pengganti';
  end if;
  if p_status in ('alpha', 'izin', 'sakit') and p_potongan is null then
    raise exception 'Pilih dulu apakah rider ini kena potongan (Ya atau Tidak)';
  end if;
  if p_status in ('alpha', 'izin', 'sakit', 'tukar_libur') then
    if p_backup is null and not v_tanpa then
      raise exception 'Pilih rider pengganti, atau pilih "Tidak dapat pengganti"';
    end if;
    if p_backup is not null and v_tanpa then
      raise exception 'Pilih rider pengganti atau "Tidak dapat pengganti", tidak keduanya';
    end if;
    if p_backup is not null then
      select shift into v_sb from jadwal j where j.tanggal = p_tanggal and j.rider_id = p_backup and j.shift <> 'off';
      select shift into v_sr from jadwal j where j.tanggal = p_tanggal and j.rider_id = p_rider and j.shift <> 'off';
      -- rider yang tidak hadir dan sedang bertukar shift sebenarnya mengerjakan shift REKANNYA (yang ia tidak datangi). Pengganti selain rekan
      -- tukarnya itu menutup shift tersebut, jadi pembandingnya shift rekan, bukan shift terjadwal rider. Pengganti = rekan tukarnya sendiri
      -- (tukar batal, kasus 0049) tetap dibandingkan dengan shift terjadwal rider.
      v_sx := shift_ditutup(p_tanggal, p_rider, p_backup);
      v_sr := coalesce(v_sx, v_sr);
      -- pengganti yang sedang bertukar shift (tukar dua arah) mengerjakan shift REKANNYA, bukan shift terjadwalnya
      select j.shift into v_kerja from actual_harian t
        join jadwal j on j.tanggal = t.tanggal and j.rider_id = t.backup_untuk_id and j.shift <> 'off'
        where t.tanggal = p_tanggal and t.rider_id = p_backup and t.status = 'tukar' and t.backup_untuk_id is distinct from p_rider;
      v_sb := coalesce(v_kerja, v_sb);
      if v_sb is not null then
        -- long shift: rider yang sudah masuk boleh menutup SHIFT LAIN (bukan shift yang sama), asalkan dirinya hadir
        if v_sb = v_sr then
          raise exception 'Rider pengganti sudah dijadwalkan di shift yang sama, pilih rider lain';
        end if;
      elsif exists (select 1 from actual_harian a where a.tanggal = p_tanggal and a.rider_id = p_backup and a.status <> 'pengganti') then
        -- rider tanpa jadwal yang sudah punya absensi sendiri (izin, tukar, dst.) tidak bisa jadi pengganti
        raise exception 'Rider pengganti sudah punya absensi di hari itu';
      end if;
      -- BATAS 2 SHIFT PER RIDER PER HARI: rider terjadwal = shift miliknya + 1 shift tambahan; rider libur/tanpa jadwal = sampai 2 shift tambahan.
      -- v_lain = shift tambahan yang SUDAH ia tutup untuk rider lain (isian untuk p_rider sendiri tidak dihitung: itu koreksi isian yang sama).
      v_b_jadwal := exists (select 1 from jadwal j where j.tanggal = p_tanggal and j.rider_id = p_backup and j.shift <> 'off');
      select count(*) into v_lain from actual_harian a
        where a.tanggal = p_tanggal and a.rider_id = p_backup and a.status = 'pengganti' and a.backup_untuk_id is distinct from p_rider;
      if v_b_jadwal and v_lain >= 1 then
        raise exception 'Rider pengganti sudah menutup shift rider lain di hari itu';
      elsif not v_b_jadwal and v_lain >= 2 then
        raise exception 'Rider pengganti sudah menutup dua shift di hari itu (maksimal dua shift per rider per hari)';
      end if;
      -- dua shift yang ditutup seorang rider tanpa jadwal harus BERBEDA (tidak bisa menutup dua rider di shift yang sama)
      if not v_b_jadwal and v_lain >= 1 and v_sr is not null and exists (
           select 1 from actual_harian a where a.tanggal = p_tanggal and a.rider_id = p_backup and a.status = 'pengganti'
             and a.backup_untuk_id is distinct from p_rider and shift_ditutup(p_tanggal, a.backup_untuk_id, p_backup) = v_sr) then
        raise exception 'Rider pengganti sudah menutup shift yang sama untuk rider lain, pilih rider lain';
      end if;
    end if;
  end if;

  v_jadwal := exists (select 1 from jadwal j where j.tanggal = p_tanggal and j.rider_id = p_rider and j.shift <> 'off');
  -- rider hasil tukar dua arah yang tidak hadir (alpha/izin/sakit): rekannya SUDAH mengerjakan shift pertama. Tukar itu hanya batal kalau
  -- penggantinya rekannya sendiri (0049, rekan lanjut shift kedua). Pengganti lain atau tanpa pengganti: tukar tetap, rekan tetap hadir di shift pertama.
  if p_status in ('alpha', 'izin', 'sakit') and v_jadwal then
    select t.rider_id into v_partner from actual_harian t
      where t.tanggal = p_tanggal and t.backup_untuk_id = p_rider and t.status = 'tukar' limit 1;
    v_tahan := v_partner is not null and p_backup is distinct from v_partner;
  end if;
  if v_jadwal and p_status = 'pengganti' then
    raise exception 'Rider yang dijadwalkan hanya bisa jadi pengganti lewat isian rider yang tidak hadir (long shift)';
  end if;
  if p_status = 'tukar' and p_backup is not null
     and exists (select 1 from actual_harian a where a.tanggal = p_tanggal and a.rider_id = p_backup
                 and a.status = 'pengganti' and a.backup_untuk_id is distinct from p_rider and not absensi_sendiri(a.status, a.tanggal, a.backup_untuk_id)) then
    raise exception 'Rekan tukar sedang menutup shift rider lain hari ini, pilih rekan lain';
  end if;
  if not v_jadwal then
    -- rider tanpa jadwal tetap satu isian per hari seperti sebelumnya: isian baru menggantikan yang lama
    delete from actual_harian where tanggal = p_tanggal and rider_id = p_rider
      and (status = 'pengganti') is distinct from (p_status = 'pengganti');
  end if;
  if p_status = 'tukar' and p_backup is not null then
    -- tukar terencana: isian rekan diganti (bukan ditambah). Pasangan lama rekan ikut dilepas supaya tidak menggantung.
    delete from actual_harian where tanggal = p_tanggal and backup_untuk_id = p_backup and rider_id <> p_rider and status in ('pengganti', 'tukar');
    delete from actual_harian where tanggal = p_tanggal and rider_id = p_backup and status <> 'pengganti';
  end if;

  if p_status <> 'pengganti' then  -- bersihkan paket lama milik rider ini (pengganti dan pasangan tukar, termasuk insentif pengganti lama)
    delete from actual_harian where tanggal = p_tanggal and backup_untuk_id = p_rider and status in ('pengganti', 'tukar')
      and not (v_tahan and rider_id = v_partner);
    -- isian pengganti hasil tukar lama (satu arah) milik rider ini ditimpa seperti sebelumnya
    delete from actual_harian x where x.tanggal = p_tanggal and x.rider_id = p_rider and x.status = 'pengganti'
      and exists (select 1 from actual_harian t where t.tanggal = x.tanggal and t.rider_id = x.backup_untuk_id and t.status = 'tukar');
  end if;

  insert into actual_harian (tanggal, rider_id, ds_id, status, backup_untuk_id, penjelasan, potongan, insentif, tanpa_pengganti, diinput_oleh, tukar_dikonfirmasi)
  values (p_tanggal, p_rider, v_ds, p_status, case when p_status in ('pengganti', 'tukar') then p_backup end, p_penjelasan,
          case when p_status in ('alpha', 'izin', 'sakit') then p_potongan end,
          case when p_status = 'pengganti' then v_ins else 0 end, v_tanpa, v_me, not v_dua)
  on conflict (tanggal, rider_id, ((status = 'pengganti')), (coalesce(case when status = 'pengganti' then backup_untuk_id end, '00000000-0000-0000-0000-000000000000'::uuid))) do update set
    status = excluded.status, backup_untuk_id = excluded.backup_untuk_id, penjelasan = excluded.penjelasan,
    potongan = excluded.potongan, insentif = excluded.insentif, tanpa_pengganti = excluded.tanpa_pengganti, tukar_dikonfirmasi = excluded.tukar_dikonfirmasi,
    diinput_oleh = v_me, jam_input = now(), ds_id = v_ds;

  if p_status in ('alpha', 'izin', 'sakit', 'tukar_libur', 'tukar') and p_backup is not null then
    insert into actual_harian (tanggal, rider_id, ds_id, status, backup_untuk_id, potongan, insentif, diinput_oleh, tukar_dikonfirmasi)
    values (p_tanggal, p_backup, v_ds, case when v_dua then 'tukar'::actual_status_t else 'pengganti'::actual_status_t end, p_rider, null, case when p_status = 'tukar' then 0 else v_ins end, v_me, not v_dua)
    on conflict (tanggal, rider_id, ((status = 'pengganti')), (coalesce(case when status = 'pengganti' then backup_untuk_id end, '00000000-0000-0000-0000-000000000000'::uuid))) do update set
      status = excluded.status, backup_untuk_id = p_rider, potongan = null, tanpa_pengganti = false,
      insentif = case when p_status = 'tukar' then 0 else v_ins end, tukar_dikonfirmasi = not v_dua,
      diinput_oleh = v_me, jam_input = now(), ds_id = v_ds;
  end if;
end $$;

-- Akun rider (Kode MTR): shift tiap isian pengganti = shift rider yang digantikannya. Sebelumnya diambil "satu shift pengganti per rider" (limit 1),
-- yang menampilkan shift yang sama untuk dua isian pengganti. Isi selain itu sama dengan 0058.
drop function if exists riwayat_absensi_rider(text, int);
create function riwayat_absensi_rider(p_kode text, p_hari int default 60)
returns table (tanggal date, status text, shift text, jenis text)
language sql stable security definer set search_path = public as $$
  with r as (select id from riders where kode_mtr = upper(trim(p_kode)) and status = 'aktif'),
  h as (select today_wib() - least(greatest(coalesce(p_hari, 60), 1), 90) as dari)
  select a.tanggal, a.status::text,
    coalesce(case when a.status = 'pengganti'
                  then shift_ditutup(a.tanggal, a.backup_untuk_id, a.rider_id)::text
                  else (select sd.shift::text from shift_dikerjakan(a.tanggal, a.tanggal) sd where sd.rider_id = a.rider_id and sd.sumber <> 'pengganti' limit 1) end,
             (select j.shift::text from jadwal j where j.tanggal = a.tanggal and j.rider_id = a.rider_id and j.shift <> 'off' limit 1)),
    case when a.status = 'pengganti' then
      case when exists (select 1 from jadwal j where j.tanggal = a.tanggal and j.rider_id = a.rider_id and j.shift <> 'off') then 'long_shift' else 'backup' end
    end
  from actual_harian a, r, h
  where a.rider_id = r.id and a.tanggal between h.dari and today_wib()
  union all
  select j.tanggal, 'belum', j.shift::text, null::text
  from jadwal j, r, h
  where j.rider_id = r.id and j.shift <> 'off' and j.tanggal between h.dari and today_wib() - 1
    and not exists (select 1 from actual_harian a where a.tanggal = j.tanggal and a.rider_id = j.rider_id)
  order by 1 desc
  limit 120
$$;
revoke execute on function riwayat_absensi_rider(text, int) from public;
grant execute on function riwayat_absensi_rider(text, int) to anon, authenticated;

drop function if exists pengganti_rider(text);
create function pengganti_rider(p_kode text)
returns table (tanggal date, shift text, jenis text)
language sql stable security definer set search_path = public as $$
  select a.tanggal,
    shift_ditutup(a.tanggal, a.backup_untuk_id, a.rider_id)::text,
    case when exists (select 1 from jadwal j where j.tanggal = a.tanggal and j.rider_id = a.rider_id and j.shift <> 'off') then 'long_shift' else 'backup' end
  from actual_harian a
  where a.status = 'pengganti' and a.tanggal >= today_wib() and a.tanggal <= today_wib() + 14
    and a.rider_id = (select id from riders where kode_mtr = upper(trim(p_kode)) and status = 'aktif')
  order by a.tanggal, 2
$$;
revoke execute on function pengganti_rider(text) from public;
grant execute on function pengganti_rider(text) to anon, authenticated;
