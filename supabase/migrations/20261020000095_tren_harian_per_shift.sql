-- 0095. Tren harian dashboard klien dipecah per shift (Pagi, Middle, Siang), memakai pembagian order per shift yang sama dengan order_per_shift_rider (0094).
--   * Logika pembagian (satu shift = persis, dua shift = estimasi berbobot) dipindah ke fungsi internal order_per_shift_hitung tanpa cek akses; pemanggil
--     yang memberi izin lewat p_izin. order_per_shift_rider (Super-admin, maksimal 92 hari) tetap sama hasilnya, kini hanya pembungkus.
--   * dashboard_klien_shift_harian: jumlah order per hari per shift untuk satu klien, dengan aturan akses yang sama seperti dashboard_klien_harian
--     (Super-admin, Arcon pemegang toko, atau akun klien itu sendiri). Hanya agregat per hari; rincian per rider tidak keluar. Order yang tidak punya
--     shift (tanpa clock-in sah, toko lain) tidak dihitung di sini: pemanggil mengurangkannya dari total harian.

create or replace function order_per_shift_hitung(p_dari date, p_sampai date, p_ds uuid[], p_izin boolean)
returns table (tanggal date, ds_id uuid, ds_nama text, kode_mtr text, rider_nama text, shift text, selesai int, selesai_hari int, jml_shift int, dasar text)
language sql stable security definer set search_path = public as $$
  with ok as (
    select o.tanggal, o.ds_id, o.kode_mtr, o.selesai from order_klien o
    where p_izin and o.tanggal between p_dari and p_sampai and (p_ds is null or o.ds_id = any(p_ds))
  ),
  rs as (
    select s.tanggal, s.ds_id, s.kode_mtr, s.shift
    from shift_clockin_bo(p_dari, p_sampai, p_ds) s
    where p_izin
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
revoke execute on function order_per_shift_hitung(date, date, uuid[], boolean) from public, anon, authenticated;

create or replace function order_per_shift_rider(p_dari date, p_sampai date, p_ds uuid default null)
returns table (tanggal date, ds_id uuid, ds_nama text, kode_mtr text, rider_nama text, shift text, selesai int, selesai_hari int, jml_shift int, dasar text)
language sql stable security definer set search_path = public as $$
  select * from order_per_shift_hitung(p_dari, p_sampai, case when p_ds is null then null else array[p_ds] end, (select is_super()) and p_sampai - p_dari between 0 and 92)
$$;
revoke execute on function order_per_shift_rider(date, date, uuid) from public, anon;
grant execute on function order_per_shift_rider(date, date, uuid) to authenticated;

create or replace function dashboard_klien_shift_harian(p_klien uuid, p_dari date, p_sampai date, p_ds uuid[] default null)
returns table (tanggal date, pagi bigint, tengah bigint, siang bigint)
language sql stable security definer set search_path = public as $$
  select h.tanggal,
         coalesce(sum(h.selesai) filter (where h.shift = 'pagi'), 0), coalesce(sum(h.selesai) filter (where h.shift = 'tengah'), 0), coalesce(sum(h.selesai) filter (where h.shift = 'siang'), 0)
  from order_per_shift_hitung(p_dari, p_sampai,
    -- hanya DS klien itu yang boleh dilihat pemanggil; tanpa DS yang sah = larik kosong (bukan null, supaya tidak berarti "semua DS")
    coalesce((select array_agg(d.id) from ds d
              where d.klien_id = p_klien and (p_ds is null or d.id = any(p_ds))
                and ((select is_super()) or ((select my_peran()) = 'arcon' and d.id = any ((select my_ds_ids())::uuid[])) or p_klien = (select klien_saya()))), '{}'::uuid[]),
    p_sampai - p_dari between 0 and 400) h
  where h.shift is not null
  group by h.tanggal order by h.tanggal
$$;
revoke execute on function dashboard_klien_shift_harian(uuid, date, date, uuid[]) from public, anon;
grant execute on function dashboard_klien_shift_harian(uuid, date, date, uuid[]) to authenticated;
