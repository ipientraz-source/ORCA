-- Pesan Fulfillment WhatsApp bersumber clock-in BO melaporkan SEMUA DS aktif yang dilayani berdasarkan total budget,
-- terlepas hari itu belum ada jadwal, belum ada clock-in, atau shift belum mulai.
--
-- Sebelumnya (0074/0075) pesan memakai aktual_bo_semua, yang menghitung budget hari ini hanya setelah jam mulai shift dan hanya memuat DS yang
-- sudah punya clock-in atau jadwal. Akibatnya pesan T-30 (sebelum shift mulai) hanya menampilkan sedikit DS dengan "0 dari 0":
-- mis. pesan Siang WITA jam 12.30 hanya memuat 2 dari 44 DS. Sekarang:
--   * daftar DS = semua DS aktif yang punya budget di shift itu (seharian: budget semua shift), kuota khusus tanggal itu menimpa kuota bawaan DS
--   * budget = rencana penuh, tidak dibatasi jam mulai shift; hasil setelah shift mulai tidak berubah
--   * clock-in tetap dari aktual_bo_semua (sama dengan Dashboard BO); DS tanpa clock-in dihitung 0
--   * DS tanpa budget di shift itu dan tanpa clock-in tetap tidak dilaporkan
-- Dashboard BO dan aktual_bo_semua tidak diubah. Format teks pesan sama dengan 0075.

create or replace function laporan_wa_bo(p_sesi text, p_tanggal date default today_wib())
returns table (ds_id uuid, ds_nama text, group_wa_id text, pesan text, n_terpenuhi int, n_kebutuhan int, n_belum int, n_pagi int, k_pagi int, n_siang int, k_siang int, n_tengah int, k_tengah int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_jenis text := split_part(p_sesi, '_', 1);
  v_shift text := split_part(p_sesi, '_', 2);
  v_label text;
  v_hari text;
  a record;
  v_keb int; v_t int; v_h int; v_tw int; v_tp int; v_tt int; v_ts int;
  v_teks text;
begin
  if v_jenis <> 'laporan' or v_shift not in ('pagi', 'tengah', 'siang', 'hari') then
    raise exception 'Sesi tidak dikenal: %', p_sesi;
  end if;
  v_label := case v_shift when 'tengah' then 'Middle' when 'hari' then 'Seharian' else initcap(v_shift) end;
  v_hari := wa_hari_tgl(p_tanggal);
  for a in
    select d.id as ds_id, d.nama as ds_nama, d.group_wa_id as gid,
           coalesce(kh.kuota_pagi, d.kuota_pagi) as bp, coalesce(kh.kuota_tengah, d.kuota_tengah) as bt, coalesce(kh.kuota_siang, d.kuota_siang) as bs,
           coalesce(x.h_pagi, 0) as h_pagi, coalesce(x.t_pagi, 0) as t_pagi,
           coalesce(x.h_tengah, 0) as h_tengah, coalesce(x.t_tengah, 0) as t_tengah,
           coalesce(x.h_siang, 0) as h_siang, coalesce(x.t_siang, 0) as t_siang,
           coalesce(x.hadir, 0) as hadir, coalesce(x.tepat, 0) as tepat
    from ds d
    left join kuota_harian kh on kh.ds_id = d.id and kh.tanggal = p_tanggal
    left join aktual_bo_semua(p_tanggal, p_tanggal) x on x.ds_id = d.id
    where d.aktif
    order by d.nama
  loop
    -- terpenuhi per shift dibatasi budget (rider lebih tidak dihitung), sama seperti Dashboard BO
    v_tp := least(a.h_pagi, a.bp); v_tt := least(a.h_tengah, a.bt); v_ts := least(a.h_siang, a.bs);
    v_keb := case v_shift when 'pagi' then a.bp when 'tengah' then a.bt when 'siang' then a.bs else a.bp + a.bt + a.bs end;
    v_t   := case v_shift when 'pagi' then v_tp when 'tengah' then v_tt when 'siang' then v_ts else v_tp + v_tt + v_ts end;
    v_h   := case v_shift when 'pagi' then a.h_pagi when 'tengah' then a.h_tengah when 'siang' then a.h_siang else a.hadir end;
    v_tw  := case v_shift when 'pagi' then a.t_pagi when 'tengah' then a.t_tengah when 'siang' then a.t_siang else a.tepat end;
    -- DS yang tidak punya budget maupun clock-in di shift ini tidak perlu dilaporkan
    continue when v_keb = 0 and v_h = 0;
    v_teks := '*' || case when v_shift = 'hari' then 'Daily Update Fulfillment' else 'Shift ' || v_label || ' Fulfillment Update' end || E'*\n' || a.ds_nama || ' · ' || v_hari || ' · Live dari Dash Attendance' || E'\n\n'
           || 'Terpenuhi: ' || v_t || ' dari ' || v_keb || ' rider' || case when v_keb > 0 then ' (' || round(100.0 * v_t / v_keb) || '%)' else '' end
           || E'\nClock-in BO: ' || v_h || ' · Tepat waktu: ' || v_tw;
    if v_shift = 'siang' then
      v_teks := v_teks || E'\n\n*Rekap hari ini*\nPagi: ' || v_tp || '/' || a.bp
             || case when a.bt > 0 or a.h_tengah > 0 then ' · Middle: ' || v_tt || '/' || a.bt else '' end || ' · Siang: ' || v_ts || '/' || a.bs;
    end if;
    ds_id := a.ds_id; ds_nama := a.ds_nama; group_wa_id := nullif(trim(a.gid), ''); pesan := v_teks;
    n_terpenuhi := v_t; n_kebutuhan := v_keb; n_belum := 0;
    n_pagi := v_tp; k_pagi := a.bp; n_siang := v_ts; k_siang := a.bs; n_tengah := v_tt; k_tengah := a.bt;
    return next;
  end loop;
end $$;
