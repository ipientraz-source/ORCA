-- Unggah data klien: data yang berbeda dari yang sudah tersimpan (tanggal + toko + kode mitra sama) MENGGANTIKANNYA. Tidak ada penolakan,
-- penahanan, atau persetujuan: kalau klien yakin, unggahannya diterima. Yang ditambahkan adalah PENGINGAT: layar memanggil fungsi ini dengan
-- p_cek = true (simulasi, tidak menyimpan apa pun) untuk menampilkan berapa baris yang akan diganti, lalu meminta konfirmasi sebelum menyimpan.
-- Nilai lama tetap tercatat otomatis di order_klien_riwayat (pemicu order_klien_catat), jadi setiap penggantian bisa ditelusuri.
-- Dihapus dari 0082: kunci tanggal 5 bulan berikutnya, penahanan perubahan besar (>10% dan >=5 pesanan), dan persetujuan Super-admin.
-- Dipertahankan: batas 30 unggahan per jam untuk akun klien (pelindung dari penyalahgunaan, bukan proses rekonsiliasi).

do $$ begin
  if exists (select 1 from order_klien_tahan) then
    raise exception 'order_klien_tahan masih berisi data. Putuskan atau kosongkan dulu sebelum menjalankan migrasi ini';
  end if;
end $$;

drop function putuskan_tahan(uuid, boolean);
drop table order_klien_tahan;
alter table unggahan_klien drop column baris_tahan;
drop function simpan_order_klien(uuid, jsonb, text, text);

-- Pembatas SIMULASI unggahan (p_cek): simulasi tidak membuat baris unggahan, jadi tidak ikut batas 30 unggahan per jam. Tanpa pembatas sendiri, akun klien
-- bisa memanggilnya tanpa henti dengan 20.000 baris per panggilan. Satu baris = satu simulasi; hanya fungsi (definer) yang menulis dan membaca tabel ini.
create table cek_unggah_klien (
  id bigint generated always as identity primary key,
  klien_id uuid not null references klien(id) on delete cascade,
  waktu timestamptz not null default now()
);
create index cek_unggah_klien_klien on cek_unggah_klien (klien_id, waktu);
create index cek_unggah_klien_waktu on cek_unggah_klien (waktu);
alter table cek_unggah_klien enable row level security; -- sengaja tanpa kebijakan: tidak terbaca atau tertulis lewat API

create function simpan_order_klien(p_klien uuid, p_baris jsonb, p_berkas text default null, p_sidik text default null, p_cek boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_n int; v_id uuid := gen_random_uuid(); v_hari date := today_wib();
  v_super boolean := coalesce(is_super(), false);
  v_klien boolean := coalesce(p_klien = klien_saya(), false);
  v_baru int; v_ubah int; v_ok int; v_tolak int; v_lewat int; v_awal date; v_akhir date;
  v_tolak_daftar jsonb; v_lewat_daftar jsonb; v_ganti jsonb;
begin
  if not (v_super or v_klien) then raise exception 'Hanya Super-admin atau akun klien yang bersangkutan yang boleh mengunggah data order'; end if;
  perform 1 from klien where id = p_klien;
  if not found then raise exception 'Klien tidak ditemukan'; end if;
  if not p_cek and not v_super and (select count(*) from unggahan_klien where klien_id = p_klien and waktu > now() - interval '1 hour') >= 30 then
    raise exception 'Terlalu banyak unggahan dalam satu jam (maksimal 30). Coba lagi nanti';
  end if;
  if p_cek and not v_super then
    -- 60 simulasi per jam per klien (satu unggahan = satu simulasi + satu simpan, jadi batas 30 unggahan tetap bisa dipenuhi penuh)
    if (select count(*) from cek_unggah_klien where klien_id = p_klien and waktu > now() - interval '1 hour') >= 60 then
      raise exception 'Terlalu banyak pemeriksaan unggahan dalam satu jam (maksimal 60). Coba lagi nanti';
    end if;
    insert into cek_unggah_klien (klien_id) values (p_klien);
    delete from cek_unggah_klien where waktu < now() - interval '1 day';
  end if;
  if p_baris is null or jsonb_typeof(p_baris) <> 'array' then raise exception 'Data unggahan harus berupa daftar baris'; end if;
  v_n := jsonb_array_length(p_baris);
  if v_n = 0 then raise exception 'Tidak ada baris untuk disimpan'; end if;
  if v_n > 20000 then raise exception 'Maksimal 20.000 baris per unggahan (file ini % baris). Bagi file menjadi beberapa unggahan', v_n; end if;
  if exists (select 1 from jsonb_array_elements(p_baris) e where jsonb_typeof(e) <> 'object') then
    raise exception 'Setiap baris unggahan harus berupa objek';
  end if;

  if not p_cek then
    insert into unggahan_klien (id, klien_id, oleh, berkas, sidik)
    values (v_id, p_klien, nullif(auth.jwt() ->> 'email', ''), left(p_berkas, 200), left(p_sidik, 128));
  end if;

  drop table if exists _unggah_klien;
  create temp table _unggah_klien on commit drop as
  with s as (
    select
      case when btrim(x.baris) ~ '^\d{1,7}$' then btrim(x.baris)::int else e.o::int end as nomor,
      e.o::int as urut,
      tanggal_aman(btrim(x.tanggal)) as tgl,
      upper(btrim(x.kode_toko)) as kode_toko, btrim(x.nama_toko) as nama_toko, upper(btrim(x.kode_mtr)) as kode_mtr,
      case when btrim(x.selesai) ~ '^\d{1,6}$' then btrim(x.selesai)::int end as selesai,
      case when btrim(x.ontime) ~ '^\d{1,6}$' then btrim(x.ontime)::int end as ontime,
      case when btrim(x.late) ~ '^\d{1,6}$' then btrim(x.late)::int end as late,
      case when btrim(x.pod_sesuai) ~ '^\d{1,6}$' then btrim(x.pod_sesuai)::int end as pod_sesuai,
      case when btrim(x.pod_tidak) ~ '^\d{1,6}$' then btrim(x.pod_tidak)::int end as pod_tidak
    from jsonb_array_elements(p_baris) with ordinality as e(j, o)
    cross join lateral jsonb_to_record(e.j) as x(baris text, tanggal text, kode_toko text, nama_toko text, kode_mtr text,
                                                 selesai text, ontime text, late text, pod_sesuai text, pod_tidak text)
  )
  select s.*, d.id as ds_id,
    case
      when s.tgl is null then 'Tanggal tidak valid (pakai tahun-bulan-tanggal, mis. 2026-11-24)'
      when s.tgl > v_hari then 'Tanggal di masa depan'
      when s.tgl < v_hari - 400 then 'Tanggal lebih dari 400 hari ke belakang'
      when coalesce(s.kode_toko, '') = '' then 'Kode toko kosong'
      when coalesce(s.kode_mtr, '') = '' then 'Kode mitra kosong'
      when char_length(s.kode_mtr) > 30 then 'Kode mitra terlalu panjang'
      when s.selesai is null or s.ontime is null or s.late is null or s.pod_sesuai is null or s.pod_tidak is null
        then 'Angka tidak valid (harus bilangan bulat 0 atau lebih)'
      when s.selesai > 999 then 'Pesanan selesai satu rider dalam sehari lebih dari 999'
      when s.ontime + s.late <> s.selesai then 'Ontime + Late tidak sama dengan Pesanan Selesai'
      when s.pod_sesuai + s.pod_tidak <> s.selesai then 'POD sesuai + tidak sesuai tidak sama dengan Pesanan Selesai'
    end as alasan
  from s
  left join ds d on d.klien_id = p_klien and d.kode_toko = s.kode_toko;

  -- baris kembar dalam satu file (tanggal, toko, kode mitra sama): yang pertama dipakai, sisanya ditolak
  update _unggah_klien t set alasan = 'Baris kembar dalam file (tanggal, toko, dan kode mitra sama dengan baris sebelumnya)'
  from (select urut, row_number() over (partition by tgl, ds_id, kode_mtr order by urut) as rn
        from _unggah_klien where alasan is null and ds_id is not null) k
  where k.urut = t.urut and k.rn > 1;

  -- bandingkan dengan data tersimpan: sudah ada, dan sama persis atau berbeda (berbeda = akan menggantikan)
  alter table _unggah_klien add column ada boolean not null default false, add column sama boolean not null default false, add column lama int, add column lama_ontime int, add column lama_pod int;
  update _unggah_klien t set ada = true, lama = e.selesai, lama_ontime = e.ontime, lama_pod = e.pod_sesuai,
         sama = ((e.selesai, e.ontime, e.late, e.pod_sesuai, e.pod_tidak) = (t.selesai, t.ontime, t.late, t.pod_sesuai, t.pod_tidak))
  from order_klien e
  where t.alasan is null and t.ds_id is not null and e.tanggal = t.tgl and e.ds_id = t.ds_id and e.kode_mtr = t.kode_mtr;

  select count(*) filter (where alasan is not null), count(*) filter (where alasan is null and ds_id is null)
    into v_tolak, v_lewat from _unggah_klien;

  select coalesce(jsonb_agg(jsonb_build_object('baris', nomor, 'alasan', alasan) order by urut), '[]') into v_tolak_daftar
    from (select * from _unggah_klien where alasan is not null order by urut limit 100) q;
  select coalesce(jsonb_agg(jsonb_build_object('kode_toko', kode_toko, 'nama_toko', nama_toko, 'baris', baris) order by kode_toko), '[]') into v_lewat_daftar
    from (select kode_toko, max(nama_toko) as nama_toko, count(*) as baris from _unggah_klien
          where alasan is null and ds_id is null group by kode_toko order by kode_toko limit 100) q;

  if p_cek then
    -- SIMULASI: tidak ada yang disimpan. Mengembalikan hitungan dan contoh baris yang akan diganti (selisih terbesar dulu)
    select count(*) filter (where alasan is null and ds_id is not null), count(*) filter (where alasan is null and ds_id is not null and not ada),
           count(*) filter (where alasan is null and ds_id is not null and ada and not sama)
      into v_ok, v_baru, v_ubah from _unggah_klien;
    select coalesce(jsonb_agg(jsonb_build_object('tanggal', tgl, 'kode_toko', kode_toko, 'nama_toko', nama_toko, 'kode_mtr', kode_mtr, 'lama', lama, 'baru', selesai,
                                                'lama_ontime', lama_ontime, 'baru_ontime', ontime, 'lama_pod', lama_pod, 'baru_pod', pod_sesuai)
                             order by abs(selesai - lama) + abs(ontime - lama_ontime) + abs(pod_sesuai - lama_pod) desc, tgl, kode_mtr), '[]') into v_ganti
      from (select * from _unggah_klien where alasan is null and ds_id is not null and ada and not sama
            order by abs(selesai - lama) + abs(ontime - lama_ontime) + abs(pod_sesuai - lama_pod) desc, tgl, kode_mtr limit 20) q;
    return jsonb_build_object('cek', true, 'total', v_n, 'baru', v_baru, 'ubah', v_ubah, 'sama', v_ok - v_baru - v_ubah,
                              'tolak', v_tolak, 'lewat', v_lewat, 'ganti', v_ganti, 'ditolak', v_tolak_daftar, 'toko_dilewati', v_lewat_daftar);
  end if;

  with masuk as (
    insert into order_klien as o (tanggal, ds_id, kode_mtr, selesai, ontime, late, pod_sesuai, pod_tidak, unggahan_id)
    select tgl, ds_id, kode_mtr, selesai, ontime, late, pod_sesuai, pod_tidak, v_id
    from _unggah_klien where alasan is null and ds_id is not null
    on conflict (tanggal, ds_id, kode_mtr) do update
      set selesai = excluded.selesai, ontime = excluded.ontime, late = excluded.late,
          pod_sesuai = excluded.pod_sesuai, pod_tidak = excluded.pod_tidak, unggahan_id = excluded.unggahan_id
      where (o.selesai, o.ontime, o.late, o.pod_sesuai, o.pod_tidak)
            is distinct from (excluded.selesai, excluded.ontime, excluded.late, excluded.pod_sesuai, excluded.pod_tidak)
    returning (xmax = 0) as baru
  )
  select count(*) filter (where baru), count(*) filter (where not baru) into v_baru, v_ubah from masuk;

  select count(*) filter (where alasan is null and ds_id is not null), min(tgl) filter (where alasan is null), max(tgl) filter (where alasan is null)
    into v_ok, v_awal, v_akhir from _unggah_klien;

  update unggahan_klien set tgl_awal = v_awal, tgl_akhir = v_akhir, baris_total = v_n, baris_baru = v_baru, baris_ubah = v_ubah,
         baris_sama = v_ok - v_baru - v_ubah, baris_tolak = v_tolak, baris_lewat = v_lewat
  where id = v_id;

  return jsonb_build_object('unggahan', v_id, 'total', v_n, 'baru', v_baru, 'ubah', v_ubah, 'sama', v_ok - v_baru - v_ubah,
                            'tolak', v_tolak, 'lewat', v_lewat, 'ditolak', v_tolak_daftar, 'toko_dilewati', v_lewat_daftar);
end $$;

revoke execute on function simpan_order_klien(uuid, jsonb, text, text, boolean) from public, anon;
grant execute on function simpan_order_klien(uuid, jsonb, text, text, boolean) to authenticated;
