-- Kesehatan sistem: riwayat tarikan BO + ringkasan untuk Super-admin.
--
-- Sebelumnya hanya satu baris di pengaturan_kehadiran (sinkron_terakhir/status/pesan) yang mencatat tarikan BO: tarikan gagal semalam lalu berhasil pagi ini
-- tidak berbekas, dan tidak ada angka "berapa kali gagal dalam 24 jam".
--   sinkron_riwayat    : satu baris per tarikan, ditulis Edge Function tarik-kehadiran-bo (service_role); disimpan 14 hari.
--   kesehatan_sistem() : satu panggilan untuk halaman System Health (hanya Super-admin): tarikan BO, DS tanpa clock-in 3 hari, pesan WA 24 jam terakhir.
-- Semua hitungan memakai waktu absolut (24 jam terakhir), bukan "hari ini", jadi tidak terpengaruh zona waktu DS.

create table if not exists sinkron_riwayat (
  id bigserial primary key,
  waktu timestamptz not null default now(),
  sumber text not null check (sumber in ('cron', 'manual')),
  status text not null check (status in ('berhasil', 'gagal')),
  baris int,
  pesan text
);
create index if not exists sinkron_riwayat_waktu on sinkron_riwayat (waktu desc);
-- RLS menyala tanpa policy: tidak ada pengguna yang membaca langsung. Edge Function (service_role) menulis, Super-admin membaca lewat kesehatan_sistem().
alter table sinkron_riwayat enable row level security;

-- Pangkas otomatis: riwayat lebih dari 14 hari dibuang tiap ada tarikan baru (indeks waktu membuatnya murah)
create or replace function sinkron_riwayat_pangkas() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from sinkron_riwayat where waktu < now() - interval '14 days';
  return null;
end $$;
drop trigger if exists sinkron_riwayat_pangkas on sinkron_riwayat;
create trigger sinkron_riwayat_pangkas after insert on sinkron_riwayat for each statement execute function sinkron_riwayat_pangkas();

create or replace function kesehatan_sistem() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_super() then raise exception 'permission denied for function kesehatan_sistem' using errcode = '42501'; end if;
  return jsonb_build_object(
    'sekarang', now(),
    'tarikan', jsonb_build_object(
      'terakhir_berhasil', (select max(waktu) from sinkron_riwayat where status = 'berhasil'),
      'terakhir', (select to_jsonb(r) from (select waktu, sumber, status, baris, pesan from sinkron_riwayat order by waktu desc limit 1) r),
      'berhasil_24j', (select count(*) from sinkron_riwayat where status = 'berhasil' and waktu > now() - interval '24 hours'),
      'gagal_24j', (select count(*) from sinkron_riwayat where status = 'gagal' and waktu > now() - interval '24 hours'),
      'galat_terbaru', (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from (select waktu, sumber, pesan from sinkron_riwayat where status = 'gagal' order by waktu desc limit 5) r)
    ),
    'ds_sepi', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'nama', d.nama) order by d.nama), '[]') from ds d where d.id in (select ds_tanpa_clockin(3))),
    'wa', jsonb_build_object(
      'terkirim_24j', (select count(*) from log_wa where status = 'terkirim' and waktu > now() - interval '24 hours'),
      'gagal_24j', (select count(*) from log_wa where status = 'gagal' and waktu > now() - interval '24 hours'),
      'terakhir_terkirim', (select max(waktu) from log_wa where status = 'terkirim'),
      'gagal_terbaru', (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from (
        select l.waktu, l.sesi, d.nama as ds_nama, left(l.respons, 200) as respons
        from log_wa l left join ds d on d.id = l.ds_id where l.status = 'gagal' order by l.waktu desc limit 5) r)
    )
  );
end $$;
revoke execute on function kesehatan_sistem() from public, anon;
grant execute on function kesehatan_sistem() to authenticated;
