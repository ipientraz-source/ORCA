-- 0096. Clock-in BO yang jam masuknya DIKOREKSI di BO tidak lagi menumpuk di Orca, dan koreksinya tercatat di riwayat.
-- Sebab: impor_kehadiran_bo menyimpan dengan kunci (hub, kode mitra, jam masuk). Saat BO mengubah jam masuk (mis. 06:10 menjadi 06:00), sinkron berikutnya
-- menganggapnya baris baru dan baris lama tetap tinggal, sehingga satu clock-in tercatat dua kali (daftar Clock-in BO terlihat dobel dan ada label Telat palsu;
-- bila koreksi BO ke jam yang lebih lambat, baris lama yang lebih awal bisa menang di perhitungan tepat waktu).
-- pangkas_kehadiran_bo(p_dari, p_sampai, p_kunci): setelah sinkron menarik SEMUA halaman BO dengan lengkap, baris sumber 'api' yang tidak lagi dikirim BO dihapus,
-- jadi data terbaru dari BO yang berlaku (menimpa yang lama). Baris yang ditimpa DISIMPAN di kehadiran_bo_koreksi (jam lama, jam baru dari BO, kapan ditimpa)
-- supaya perubahan bisa ditelusuri. Pengaman:
--   * hanya baris sumber 'api' (unggahan CSV tidak disentuh)
--   * tanggal pertama rentang tidak disentuh: BO menyaring tanggal menurut WIB, sedangkan tanggal Orca menurut zona hub (WITA/WIT), jadi baris di tepi bisa
--     jatuh di luar tarikan
--   * kunci kosong tidak menghapus apa pun
--   * bila yang akan dihapus lebih dari 25% baris api di rentang itu (dan lebih dari 20 baris), tidak ada yang dihapus dan hasilnya 'terlalu_banyak':
--     tarikan yang tidak lengkap tidak boleh menyapu data sah
-- p_kunci = array {hub, kode_mtr, masuk_wib} semua baris yang BO kirim pada tarikan itu. Pemanggil sama dengan impor_kehadiran_bo.
-- Jam baru pada riwayat = kunci BO terdekat (dalam 6 jam) untuk rider dan hub yang sama; kosong bila BO tidak lagi mengirim clock-in itu sama sekali.

create table if not exists kehadiran_bo_koreksi (
  id uuid primary key default gen_random_uuid(),
  hub text not null,
  ds_id uuid references ds(id) on delete set null,
  kode_mtr text not null,
  tanggal date not null,
  zona text not null,
  masuk_lokal_lama time not null,
  masuk_wib_lama timestamptz not null,
  keluar_wib_lama timestamptz,
  masuk_lokal_baru time,
  masuk_wib_baru timestamptz,
  ditimpa_pada timestamptz not null default now()
);
create index if not exists kehadiran_bo_koreksi_tgl on kehadiran_bo_koreksi (tanggal desc, ds_id);
alter table kehadiran_bo_koreksi enable row level security;
drop policy if exists kehadiran_bo_koreksi_baca on kehadiran_bo_koreksi;
-- sama dengan kehadiran_bo: Super-admin semua DS, Arcon hanya DS yang dipegangnya. Tidak ada kebijakan tulis: hanya fungsi di bawah yang mengisinya.
create policy kehadiran_bo_koreksi_baca on kehadiran_bo_koreksi for select to authenticated
  using ((select is_super()) or ((select my_peran()) = 'arcon' and ds_id = any((select my_ds_ids())::uuid[])));
revoke all on kehadiran_bo_koreksi from anon;
revoke insert, update, delete, truncate on kehadiran_bo_koreksi from authenticated;

create or replace function pangkas_kehadiran_bo(p_dari date, p_sampai date, p_kunci jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_total int; v_basi int; v_dihapus int;
begin
  if not (is_super() or coalesce(coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb->>'role' = 'service_role', false)) then
    raise exception 'Hanya Super-admin yang bisa memangkas kehadiran';
  end if;
  if p_dari is null or p_sampai is null or p_dari >= p_sampai then return jsonb_build_object('dihapus', 0, 'dilewati', 'rentang'); end if;
  if jsonb_typeof(p_kunci) <> 'array' or jsonb_array_length(p_kunci) = 0 then return jsonb_build_object('dihapus', 0, 'dilewati', 'kosong'); end if;

  with kunci as (
    select regexp_replace(trim(e->>'hub'), '\s+', ' ', 'g') as hub, upper(trim(e->>'kode_mtr')) as kode_mtr, (e->>'masuk_wib')::timestamptz as masuk_wib
    from jsonb_array_elements(p_kunci) e
  )
  select count(*), count(*) filter (where not exists (select 1 from kunci k where k.hub = b.hub and k.kode_mtr = b.kode_mtr and k.masuk_wib = b.masuk_wib))
    into v_total, v_basi
  from kehadiran_bo b where b.sumber = 'api' and b.tanggal > p_dari and b.tanggal <= p_sampai;

  if v_basi = 0 then return jsonb_build_object('dihapus', 0); end if;
  if v_basi > 20 and v_basi > v_total * 0.25 then
    return jsonb_build_object('dihapus', 0, 'dilewati', 'terlalu_banyak', 'basi', v_basi, 'total', v_total);
  end if;

  with kunci as (
    select regexp_replace(trim(e->>'hub'), '\s+', ' ', 'g') as hub, upper(trim(e->>'kode_mtr')) as kode_mtr, (e->>'masuk_wib')::timestamptz as masuk_wib
    from jsonb_array_elements(p_kunci) e
  ), del as (
    delete from kehadiran_bo b
    where b.sumber = 'api' and b.tanggal > p_dari and b.tanggal <= p_sampai
      and not exists (select 1 from kunci k where k.hub = b.hub and k.kode_mtr = b.kode_mtr and k.masuk_wib = b.masuk_wib)
    returning b.hub, b.ds_id, b.kode_mtr, b.tanggal, b.zona, b.masuk_lokal, b.masuk_wib, b.keluar_wib
  ), catat as (
    insert into kehadiran_bo_koreksi (hub, ds_id, kode_mtr, tanggal, zona, masuk_lokal_lama, masuk_wib_lama, keluar_wib_lama, masuk_lokal_baru, masuk_wib_baru)
    select d.hub, d.ds_id, d.kode_mtr, d.tanggal, d.zona, d.masuk_lokal, d.masuk_wib, d.keluar_wib,
           case when n.masuk_wib is null then null else d.masuk_lokal + (n.masuk_wib - d.masuk_wib) end, n.masuk_wib
    from del d
    left join lateral (
      select k.masuk_wib from kunci k
      where k.hub = d.hub and k.kode_mtr = d.kode_mtr and abs(extract(epoch from (k.masuk_wib - d.masuk_wib))) <= 21600
      order by abs(extract(epoch from (k.masuk_wib - d.masuk_wib))) limit 1
    ) n on true
    returning 1
  )
  select count(*) into v_dihapus from catat;
  return jsonb_build_object('dihapus', v_dihapus);
end $$;
revoke execute on function pangkas_kehadiran_bo(date, date, jsonb) from public, anon;
grant execute on function pangkas_kehadiran_bo(date, date, jsonb) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function pangkas_kehadiran_bo(date, date, jsonb) to service_role;
  end if;
end $$;
