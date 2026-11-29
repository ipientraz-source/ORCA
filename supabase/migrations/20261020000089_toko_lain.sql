-- Toko di file klien yang belum punya DS tidak lagi dilewati: barisnya disimpan sebagai "Toko lain" (kode toko dan nama toko dari file), dihitung di
-- total dashboard dan laporan klien sebagai capaian bahwa klien pernah dilayani di toko itu. Toko yang kodenya terpasang ke DS tetap seperti sebelumnya.
--
-- Tabel terpisah (order_klien_lain), bukan ds_id kosong di order_klien: kunci dan pemicu riwayat order_klien tidak berubah, dan baris tanpa DS tidak pernah
-- bercampur dengan hak per-DS Arcon. Hak baca: Super-admin dan akun klien pemiliknya saja. Arcon dan Captain TIDAK melihatnya (baris ini tidak punya DS).
-- Toko lain hanya ikut bila tidak ada saringan toko (p_ds kosong); memilih toko tertentu hanya menampilkan DS. Bila toko itu kemudian dipasang ke DS dan file
-- diunggah ulang, baris DS menggantikan baris "toko lain" yang sama (tanggal, toko, dan kode mitra), jadi tidak terhitung dua kali.
-- Riwayat penimpaan (order_klien_riwayat) tidak mencatat toko lain; pengingat "akan diganti" di layar unggah tetap berlaku untuk keduanya.
-- unggahan_klien.baris_lewat kini berarti jumlah baris yang disimpan sebagai toko lain.

create table order_klien_lain (
  klien_id uuid not null references klien(id) on delete cascade,
  tanggal date not null,
  kode_toko text not null check (kode_toko = upper(btrim(kode_toko)) and kode_toko <> ''),
  nama_toko text,
  kode_mtr text not null check (kode_mtr <> '' and char_length(kode_mtr) <= 30),
  selesai int not null check (selesai between 0 and 999),
  ontime int not null check (ontime >= 0),
  late int not null check (late >= 0),
  pod_sesuai int not null check (pod_sesuai >= 0),
  pod_tidak int not null check (pod_tidak >= 0),
  unggahan_id uuid references unggahan_klien(id) on delete set null,
  primary key (tanggal, klien_id, kode_toko, kode_mtr),
  check (ontime + late = selesai),
  check (pod_sesuai + pod_tidak = selesai)
);
create index order_klien_lain_klien_tanggal on order_klien_lain (klien_id, tanggal);
alter table order_klien_lain enable row level security;
create policy order_klien_lain_super on order_klien_lain for select to authenticated using ((select is_super()));
create policy order_klien_lain_klien on order_klien_lain for select to authenticated using (klien_id = (select klien_saya()));

-- ───────── fungsi baca: sama dengan 0082, ditambah toko lain (tanpa saringan toko; Super-admin dan akun klien pemilik saja) ─────────
create or replace function dashboard_klien_rentang(p_klien uuid)
returns table (awal date, akhir date, hari int)
language sql stable security definer set search_path = public as $$
  select min(x.tanggal), max(x.tanggal), count(distinct x.tanggal)::int
  from (
    select o.tanggal from order_klien o join ds d on d.id = o.ds_id
    where d.klien_id = p_klien
      and ((select is_super()) or ((select my_peran()) = 'arcon' and d.id = any ((select my_ds_ids())::uuid[])) or p_klien = (select klien_saya()))
    union all
    select l.tanggal from order_klien_lain l
    where l.klien_id = p_klien and ((select is_super()) or p_klien = (select klien_saya()))
  ) x
  having count(*) > 0
$$;

create or replace function dashboard_klien_harian(p_klien uuid, p_dari date, p_sampai date, p_ds uuid[] default null)
returns table (tanggal date, selesai bigint, ontime bigint, late bigint, pod_sesuai bigint, pod_tidak bigint, rider_hari bigint)
language sql stable security definer set search_path = public as $$
  select x.tanggal, sum(x.selesai), sum(x.ontime), sum(x.late), sum(x.pod_sesuai), sum(x.pod_tidak), count(*)
  from (
    select o.tanggal, o.selesai, o.ontime, o.late, o.pod_sesuai, o.pod_tidak
    from order_klien o join ds d on d.id = o.ds_id
    where d.klien_id = p_klien and p_sampai - p_dari between 0 and 400
      and ((select is_super()) or ((select my_peran()) = 'arcon' and d.id = any ((select my_ds_ids())::uuid[])) or p_klien = (select klien_saya()))
      and o.tanggal between p_dari and p_sampai and (p_ds is null or o.ds_id = any(p_ds))
    union all
    select l.tanggal, l.selesai, l.ontime, l.late, l.pod_sesuai, l.pod_tidak
    from order_klien_lain l
    where l.klien_id = p_klien and p_ds is null and p_sampai - p_dari between 0 and 400 and l.tanggal between p_dari and p_sampai
      and ((select is_super()) or p_klien = (select klien_saya()))
  ) x
  group by x.tanggal order by x.tanggal
$$;

-- ds_id kosong = toko lain (tanpa DS): ds_nama dan kode_toko diambil dari file klien
create or replace function dashboard_klien_toko(p_klien uuid, p_dari date, p_sampai date, p_ds uuid[] default null)
returns table (ds_id uuid, ds_nama text, kode_toko text, selesai bigint, ontime bigint, late bigint, pod_sesuai bigint, pod_tidak bigint, rider_hari bigint, hari bigint)
language sql stable security definer set search_path = public as $$
  select q.* from (
    select d.id, d.nama, d.kode_toko, sum(o.selesai), sum(o.ontime), sum(o.late), sum(o.pod_sesuai), sum(o.pod_tidak), count(*), count(distinct o.tanggal)
    from order_klien o join ds d on d.id = o.ds_id
    where d.klien_id = p_klien and p_sampai - p_dari between 0 and 400
      and ((select is_super()) or ((select my_peran()) = 'arcon' and d.id = any ((select my_ds_ids())::uuid[])) or p_klien = (select klien_saya()))
      and o.tanggal between p_dari and p_sampai and (p_ds is null or o.ds_id = any(p_ds))
    group by d.id, d.nama, d.kode_toko
    union all
    select null::uuid, coalesce(nullif(max(l.nama_toko), ''), l.kode_toko), l.kode_toko, sum(l.selesai), sum(l.ontime), sum(l.late), sum(l.pod_sesuai), sum(l.pod_tidak),
           count(*), count(distinct l.tanggal)
    from order_klien_lain l
    where l.klien_id = p_klien and p_ds is null and p_sampai - p_dari between 0 and 400 and l.tanggal between p_dari and p_sampai
      and ((select is_super()) or p_klien = (select klien_saya()))
    group by l.kode_toko
  ) q
  order by 2
$$;

create or replace function dashboard_klien_detail_rider(p_klien uuid, p_dari date, p_sampai date, p_ds uuid[] default null, p_cari text default null,
                                                        p_limit int default 50, p_offset int default 0)
returns table (tanggal date, ds_id uuid, ds_nama text, kode_toko text, kode_mtr text, selesai int, ontime int, late int, pod_sesuai int, pod_tidak int, total bigint)
language sql stable security definer set search_path = public as $$
  select x.tanggal, x.ds_id, x.ds_nama, x.kode_toko, x.kode_mtr, x.selesai, x.ontime, x.late, x.pod_sesuai, x.pod_tidak, count(*) over ()
  from (
    select o.tanggal, d.id as ds_id, d.nama as ds_nama, d.kode_toko, o.kode_mtr, o.selesai, o.ontime, o.late, o.pod_sesuai, o.pod_tidak
    from order_klien o join ds d on d.id = o.ds_id
    where d.klien_id = p_klien and p_sampai - p_dari between 0 and 400
      and ((select is_super()) or ((select my_peran()) = 'arcon' and d.id = any ((select my_ds_ids())::uuid[])) or p_klien = (select klien_saya()))
      and o.tanggal between p_dari and p_sampai and (p_ds is null or o.ds_id = any(p_ds))
    union all
    select l.tanggal, null::uuid, coalesce(nullif(l.nama_toko, ''), l.kode_toko), l.kode_toko, l.kode_mtr, l.selesai, l.ontime, l.late, l.pod_sesuai, l.pod_tidak
    from order_klien_lain l
    where l.klien_id = p_klien and p_ds is null and p_sampai - p_dari between 0 and 400 and l.tanggal between p_dari and p_sampai
      and ((select is_super()) or p_klien = (select klien_saya()))
  ) x
  where (coalesce(btrim(p_cari), '') = ''
         or x.kode_mtr ilike '%' || replace(replace(replace(btrim(p_cari), '\', '\\'), '%', '\%'), '_', '\_') || '%')
  order by x.tanggal desc, x.ds_nama, x.kode_mtr
  limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)
$$;

create or replace function dashboard_klien_detail_hari(p_klien uuid, p_dari date, p_sampai date, p_ds uuid[] default null,
                                                       p_limit int default 50, p_offset int default 0)
returns table (tanggal date, ds_id uuid, ds_nama text, kode_toko text, selesai bigint, ontime bigint, late bigint, pod_sesuai bigint, pod_tidak bigint,
               rider bigint, total bigint)
language sql stable security definer set search_path = public as $$
  select x.tanggal, x.ds_id, x.ds_nama, x.kode_toko, x.selesai, x.ontime, x.late, x.pod_sesuai, x.pod_tidak, x.rider, count(*) over ()
  from (
    select o.tanggal, d.id as ds_id, d.nama as ds_nama, d.kode_toko, sum(o.selesai) as selesai, sum(o.ontime) as ontime, sum(o.late) as late,
           sum(o.pod_sesuai) as pod_sesuai, sum(o.pod_tidak) as pod_tidak, count(*) as rider
    from order_klien o join ds d on d.id = o.ds_id
    where d.klien_id = p_klien and p_sampai - p_dari between 0 and 400
      and ((select is_super()) or ((select my_peran()) = 'arcon' and d.id = any ((select my_ds_ids())::uuid[])) or p_klien = (select klien_saya()))
      and o.tanggal between p_dari and p_sampai and (p_ds is null or o.ds_id = any(p_ds))
    group by o.tanggal, d.id, d.nama, d.kode_toko
    union all
    select l.tanggal, null::uuid, coalesce(nullif(max(l.nama_toko), ''), l.kode_toko), l.kode_toko, sum(l.selesai), sum(l.ontime), sum(l.late),
           sum(l.pod_sesuai), sum(l.pod_tidak), count(*)
    from order_klien_lain l
    where l.klien_id = p_klien and p_ds is null and p_sampai - p_dari between 0 and 400 and l.tanggal between p_dari and p_sampai
      and ((select is_super()) or p_klien = (select klien_saya()))
    group by l.tanggal, l.kode_toko
  ) x
  order by x.tanggal desc, x.ds_nama
  limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)
$$;

-- ───────── unggah: toko tanpa DS disimpan sebagai toko lain ─────────
create or replace function simpan_order_klien(p_klien uuid, p_baris jsonb, p_berkas text default null, p_sidik text default null, p_cek boolean default false)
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
  from (select urut, row_number() over (partition by tgl, coalesce(ds_id::text, 'k:' || kode_toko), kode_mtr order by urut) as rn
        from _unggah_klien where alasan is null) k
  where k.urut = t.urut and k.rn > 1;

  -- bandingkan dengan data tersimpan: sudah ada, dan sama persis atau berbeda (berbeda = akan menggantikan)
  alter table _unggah_klien add column ada boolean not null default false, add column sama boolean not null default false, add column lama int, add column lama_ontime int, add column lama_pod int;
  update _unggah_klien t set ada = true, lama = e.selesai, lama_ontime = e.ontime, lama_pod = e.pod_sesuai,
         sama = ((e.selesai, e.ontime, e.late, e.pod_sesuai, e.pod_tidak) = (t.selesai, t.ontime, t.late, t.pod_sesuai, t.pod_tidak))
  from order_klien e
  where t.alasan is null and t.ds_id is not null and e.tanggal = t.tgl and e.ds_id = t.ds_id and e.kode_mtr = t.kode_mtr;
  update _unggah_klien t set ada = true, lama = e.selesai, lama_ontime = e.ontime, lama_pod = e.pod_sesuai,
         sama = ((e.selesai, e.ontime, e.late, e.pod_sesuai, e.pod_tidak) = (t.selesai, t.ontime, t.late, t.pod_sesuai, t.pod_tidak))
  from order_klien_lain e
  where t.alasan is null and t.ds_id is null and e.klien_id = p_klien and e.tanggal = t.tgl and e.kode_toko = t.kode_toko and e.kode_mtr = t.kode_mtr;

  select count(*) filter (where alasan is not null), count(*) filter (where alasan is null and ds_id is null)
    into v_tolak, v_lewat from _unggah_klien;

  select coalesce(jsonb_agg(jsonb_build_object('baris', nomor, 'alasan', alasan) order by urut), '[]') into v_tolak_daftar
    from (select * from _unggah_klien where alasan is not null order by urut limit 100) q;
  select coalesce(jsonb_agg(jsonb_build_object('kode_toko', kode_toko, 'nama_toko', nama_toko, 'baris', baris) order by kode_toko), '[]') into v_lewat_daftar
    from (select kode_toko, max(nama_toko) as nama_toko, count(*) as baris from _unggah_klien
          where alasan is null and ds_id is null group by kode_toko order by kode_toko limit 100) q;

  if p_cek then
    -- SIMULASI: tidak ada yang disimpan. Mengembalikan hitungan dan contoh baris yang akan diganti (selisih terbesar dulu)
    select count(*) filter (where alasan is null), count(*) filter (where alasan is null and not ada),
           count(*) filter (where alasan is null and ada and not sama)
      into v_ok, v_baru, v_ubah from _unggah_klien;
    select coalesce(jsonb_agg(jsonb_build_object('tanggal', tgl, 'kode_toko', kode_toko, 'nama_toko', nama_toko, 'kode_mtr', kode_mtr, 'lama', lama, 'baru', selesai,
                                                'lama_ontime', lama_ontime, 'baru_ontime', ontime, 'lama_pod', lama_pod, 'baru_pod', pod_sesuai)
                             order by abs(selesai - lama) + abs(ontime - lama_ontime) + abs(pod_sesuai - lama_pod) desc, tgl, kode_mtr), '[]') into v_ganti
      from (select * from _unggah_klien where alasan is null and ada and not sama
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

  -- Baris "toko lain" yang kini punya DS (tanggal, toko, dan kode mitra sama dengan baris yang baru masuk ke DS) digantikan, supaya tidak terhitung dua kali.
  delete from order_klien_lain l using _unggah_klien u
  where l.klien_id = p_klien and u.alasan is null and u.ds_id is not null and l.tanggal = u.tgl and l.kode_toko = u.kode_toko and l.kode_mtr = u.kode_mtr;

  -- Toko yang belum punya DS tetap disimpan (kode dan nama toko dari file), sebagai capaian: klien pernah dilayani di toko itu.
  with masuk_lain as (
    insert into order_klien_lain as o (klien_id, tanggal, kode_toko, nama_toko, kode_mtr, selesai, ontime, late, pod_sesuai, pod_tidak, unggahan_id)
    select p_klien, tgl, kode_toko, nullif(nama_toko, ''), kode_mtr, selesai, ontime, late, pod_sesuai, pod_tidak, v_id
    from _unggah_klien where alasan is null and ds_id is null
    on conflict (tanggal, klien_id, kode_toko, kode_mtr) do update
      set nama_toko = excluded.nama_toko, selesai = excluded.selesai, ontime = excluded.ontime, late = excluded.late,
          pod_sesuai = excluded.pod_sesuai, pod_tidak = excluded.pod_tidak, unggahan_id = excluded.unggahan_id
      where (o.selesai, o.ontime, o.late, o.pod_sesuai, o.pod_tidak)
            is distinct from (excluded.selesai, excluded.ontime, excluded.late, excluded.pod_sesuai, excluded.pod_tidak)
    returning (xmax = 0) as baru
  )
  select v_baru + count(*) filter (where baru), v_ubah + count(*) filter (where not baru) into v_baru, v_ubah from masuk_lain;

  select count(*) filter (where alasan is null), min(tgl) filter (where alasan is null), max(tgl) filter (where alasan is null)
    into v_ok, v_awal, v_akhir from _unggah_klien;

  update unggahan_klien set tgl_awal = v_awal, tgl_akhir = v_akhir, baris_total = v_n, baris_baru = v_baru, baris_ubah = v_ubah,
         baris_sama = v_ok - v_baru - v_ubah, baris_tolak = v_tolak, baris_lewat = v_lewat
  where id = v_id;

  return jsonb_build_object('unggahan', v_id, 'total', v_n, 'baru', v_baru, 'ubah', v_ubah, 'sama', v_ok - v_baru - v_ubah,
                            'tolak', v_tolak, 'lewat', v_lewat, 'ditolak', v_tolak_daftar, 'toko_dilewati', v_lewat_daftar);
end $$;

