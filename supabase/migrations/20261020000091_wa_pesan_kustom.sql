-- Pesan WhatsApp kustom: isi ditulis sendiri oleh Super-admin dan dikirim berulang pada hari dan jam yang diatur, ke grup pilihan.
-- Memakai jalur yang sama dengan pesan terjadwal lain: tabel pesan_wa, cron tiap 5 menit (pesan_wa_jatuh_tempo), saklar utama, satu kali kirim per tanggal,
-- dan riwayat log_wa (ds_id kosong karena pesan ini tidak terkait satu DS).
--
-- Variabel di dalam teks: {tanggal} = 29 November 2026, {hari} = Minggu (tanggal kirim, WIB). Teks lain dikirim apa adanya.
-- Wajib punya teks (maksimal 2.000 karakter) dan minimal satu grup tujuan, karena tidak ada grup tiap DS yang bisa jadi sasaran otomatis.

alter table pesan_wa add column if not exists teks text check (teks is null or char_length(teks) <= 2000);

alter table pesan_wa drop constraint if exists pesan_wa_jenis_check;
alter table pesan_wa add constraint pesan_wa_jenis_check
  check (jenis in ('fulfillment_shift', 'fulfillment_hari', 'pengingat_captain', 'budget', 'ringkasan_mingguan', 'ringkasan_bulanan', 'kustom'));

-- teks hanya untuk pesan kustom (dan wajib terisi di sana); pesan kustom wajib punya grup tujuan
alter table pesan_wa drop constraint if exists pesan_wa_kustom_cek;
alter table pesan_wa add constraint pesan_wa_kustom_cek
  check ((jenis = 'kustom') = (teks is not null and btrim(teks) <> '') and (jenis <> 'kustom' or cardinality(grup) > 0));

-- Teks pesan kustom untuk satu tanggal. Bentuk keluaran sama dengan laporan_budget_wa (satu baris), supaya kirim-laporan memakai jalur kirim yang sama.
create or replace function laporan_kustom_wa(p_pesan_id uuid, p_tanggal date default today_wib())
returns table (group_wa_id text, ds_ids uuid[], ds_namas text[], pesan text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_teks text; v_grup text[];
  v_bulan text[] := array['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  v_hari text[] := array['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
begin
  select p.teks, p.grup into v_teks, v_grup from pesan_wa p where p.id = p_pesan_id and p.jenis = 'kustom';
  if not found then raise exception 'Pesan kustom tidak ditemukan'; end if;
  group_wa_id := nullif(btrim(coalesce(v_grup[1], '')), '');
  ds_ids := '{}'::uuid[];
  ds_namas := array['Pesan kustom'];
  pesan := replace(replace(v_teks,
    '{tanggal}', extract(day from p_tanggal)::int || ' ' || v_bulan[extract(month from p_tanggal)::int] || ' ' || extract(year from p_tanggal)::int),
    '{hari}', v_hari[extract(isodow from p_tanggal)::int]);
  return next;
end $$;

-- Hanya dipanggil fungsi kirim-laporan (service role); tidak terbuka lewat API
revoke execute on function laporan_kustom_wa(uuid, date) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function laporan_kustom_wa(uuid, date) to service_role;
  end if;
end $$;
