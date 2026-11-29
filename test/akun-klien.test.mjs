// Uji akun klien (migrasi 0082): identitas terpisah dari riders, ISOLASI (klien tidak boleh melihat apa pun selain datanya),
// fungsi baca bagi klien, unggah mandiri yang menggantikan data lama dengan simulasi pengingat (migrasi 0084). Data sintetis di PGlite.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const S = 'super@test.local', CG = 'cap-a@test.local', AA = 'arcon-a@test.local'
const KL1 = 'klien1@test.local', KL2 = 'klien2@test.local', KOFF = 'off@test.local'
const K1 = id(901), K2 = id(902)
const DS_A = id(101), DS_B = id(102), DS_C = id(103), DS_X = id(104)
const q = async (sql, p) => (await db.query(sql, p)).rows
async function as(email, fn) {
  const claims = JSON.stringify(email ? { email } : {})
  await db.exec(`reset role; select set_config('request.jwt.claims', '${claims}', false); set role ${email ? 'authenticated' : 'anon'}`)
  try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
const num = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v instanceof Date ? v.toISOString().slice(0, 10) : v])))
const D = (n) => `(today_wib() - ${n})`
const tgl = async (n) => (await q(`select ${D(n)}::text as t`))[0].t
const panggil = (email, fn, args) => as(email, async () => num(await q(`select * from ${fn}(${args})`)))
const baris = async (o = {}) => ({ tanggal: await tgl(3), kode_toko: 'T001', nama_toko: 'Toko A', kode_mtr: 'M1', selesai: '10', ontime: '9', late: '1', pod_sesuai: '8', pod_tidak: '2', ...o })
const angka = (sel, lt = 0) => ({ selesai: String(sel), ontime: String(sel - lt), late: String(lt), pod_sesuai: String(sel), pod_tidak: '0' })
const simpan = (email, klien, rows) => as(email, async () => (await q('select simpan_order_klien($1, $2::jsonb, $3, $4) as h', [klien, JSON.stringify(rows), 'x.csv', 'abc']))[0].h)
const nilai = async (kode, hari) => (await q(`select selesai from order_klien where kode_mtr = $1 and tanggal = ${D(hari)}`, [kode]))[0]?.selesai

before(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create schema auth;
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    grant usage on schema public, auth to anon, authenticated;
    grant execute on function auth.jwt() to anon, authenticated;`)
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
  await db.exec('grant select, insert, update, delete on all tables in schema public to authenticated')
  await db.exec(`
    insert into klien (id, nama, target_ketepatan) values ('${K1}', 'Klien Satu', 95), ('${K2}', 'Klien Dua', null);
    insert into ds (id, nama, kuota_pagi, kuota_siang, klien_id, kode_toko) values
      ('${DS_A}', 'DS A', 2, 2, '${K1}', 'T001'), ('${DS_B}', 'DS B', 1, 1, '${K1}', 'T002'),
      ('${DS_C}', 'DS C', 4, 4, '${K2}', 'T001'), ('${DS_X}', 'DS X', 1, 1, null, null);
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${id(1)}', null, 'Super', null, 'super_admin', '${S}', 'aktif'),
      ('${id(10)}', 'MTR-CA', 'Captain A', '${DS_A}', 'captain', '${CG}', 'aktif'),
      ('${id(30)}', null, 'Arcon A', null, 'arcon', '${AA}', 'aktif'),
      ('${id(40)}', 'MTR040', 'Rider Satu', '${DS_A}', 'rider', null, 'aktif');
    update ds set captain_id = '${id(10)}', arcon_id = '${id(30)}' where id = '${DS_A}';
    insert into riders (nama, email, peran, klien_id, status) values
      ('Tim Satu', '${KL1}', 'klien', '${K1}', 'aktif'), ('Tim Dua', '${KL2}', 'klien', '${K2}', 'aktif'), ('Tim Off', '${KOFF}', 'klien', '${K1}', 'nonaktif');
    insert into order_klien (tanggal, ds_id, kode_mtr, selesai, ontime, late, pod_sesuai, pod_tidak) values
      (${D(3)}, '${DS_A}', 'M1', 10, 9, 1, 8, 2), (${D(3)}, '${DS_A}', 'M2', 20, 20, 0, 19, 1),
      (${D(3)}, '${DS_B}', 'M3', 5, 4, 1, 5, 0), (${D(3)}, '${DS_C}', 'M9', 100, 50, 50, 50, 50);
    -- data internal supaya uji isolasi bermakna (klien tidak boleh melihat satu baris pun)
    insert into jadwal (tanggal, rider_id, shift, ds_id) values (${D(1)}, '${id(40)}', 'pagi', '${DS_A}');
    insert into kehadiran_bo (hub, ds_id, kode_mtr, tanggal, masuk_lokal, zona, masuk_wib) values
      ('hub-a', '${DS_A}', 'MTR040', ${D(1)}, '06:00', 'WIB', (${D(1)})::timestamp + time '06:00'),
      ('hub-b', '${DS_B}', 'MTR041', ${D(1)}, '15:30', 'WIB', (${D(1)})::timestamp + time '15:30'),
      ('hub-c', '${DS_C}', 'MTR042', ${D(1)}, '06:00', 'WIB', (${D(1)})::timestamp + time '06:00');`)
})
after(() => db.close())

test('akun klien = peran klien di riders: email unik dan dirapikan, CHECK menjaga bentuknya, hanya Super-admin yang menulis, dan tiap pihak hanya melihat barisnya', async () => {
  await q(`insert into riders (nama, email, peran, klien_id) values ('Tim Tiga', '  Klien3@Test.LOCAL ', 'klien', '${K1}')`)
  assert.equal((await q(`select email from riders where nama = 'Tim Tiga'`))[0].email, 'klien3@test.local')
  // email sudah unik di riders: tidak bisa kembar dengan klien lain maupun dengan Captain/Arcon/Super-admin
  await assert.rejects(q(`insert into riders (nama, email, peran, klien_id) values ('Kembar', 'klien3@test.local', 'klien', '${K2}')`), /duplicate|unique/i)
  await assert.rejects(q(`insert into riders (nama, email, peran, klien_id) values ('Kembar', '${CG}', 'klien', '${K1}')`), /duplicate|unique/i)
  // bentuk baris dijaga CHECK: klien wajib klien_id; tanpa DS, kode MTR, atau nomor HP; peran lain tidak boleh punya klien_id
  await assert.rejects(q(`insert into riders (nama, email, peran) values ('Tanpa Klien', 'tk@test.local', 'klien')`), /riders_klien_cek/)
  await assert.rejects(q(`insert into riders (nama, email, peran, klien_id, ds_id) values ('Punya DS', 'pd@test.local', 'klien', '${K1}', '${DS_A}')`), /riders_klien_cek/)
  await assert.rejects(q(`insert into riders (nama, email, peran, klien_id, kode_mtr) values ('Punya MTR', 'pm@test.local', 'klien', '${K1}', 'MTRX')`), /riders_klien_cek/)
  await assert.rejects(q(`insert into riders (nama, kode_mtr, peran, klien_id) values ('Rider Bermerek', 'MTRY', 'rider', '${K1}')`), /riders_klien_cek/)
  // tulis: hanya Super-admin. Klien, Arcon, dan Captain tidak bisa membuat akun klien maupun mengubahnya
  for (const e of [KL1, AA, CG]) {
    await assert.rejects(as(e, () => q(`insert into riders (nama, email, peran, klien_id) values ('Selundupan', 'x-${e}', 'klien', '${K1}')`)), /row-level security/)
  }
  await as(KL1, () => q(`update riders set peran = 'super_admin', klien_id = null, status = 'aktif' where email = '${KL1}'`)) // tidak ada kebijakan ubah untuk klien: tidak mengenai baris
  await as(AA, () => q(`update riders set status = 'nonaktif' where email = '${KL1}'`))
  await as(CG, () => q(`update riders set status = 'nonaktif' where email = '${KL1}'`))
  await as(KL1, () => q(`delete from riders where email = '${KL1}'`))
  assert.deepEqual((await q(`select peran, klien_id, status from riders where email = '${KL1}'`)).map((r) => ({ ...r })), [{ peran: 'klien', klien_id: K1, status: 'aktif' }])
  // baca: klien hanya barisnya sendiri; Captain dan Arcon tidak melihat baris klien; Super-admin melihat semuanya
  assert.deepEqual((await as(KL1, () => q('select email from riders'))).map((r) => r.email), [KL1])
  for (const e of [CG, AA]) assert.equal((await as(e, () => q(`select count(*)::int as n from riders where peran = 'klien'`)))[0].n, 0, e)
  assert.ok((await as(S, () => q(`select count(*)::int as n from riders where peran = 'klien'`)))[0].n >= 4)
  // klien bukan "orang ORCA": me(), my_peran(), is_super(), my_ds_ids() kosong. Inilah yang membuat semua kebijakan lama tidak mengenalnya.
  const ident = await as(KL1, async () => (await q('select me() as me, my_peran() as peran, is_super() as super, coalesce(array_length(my_ds_ids(), 1), 0) as ds'))[0])
  assert.deepEqual({ ...ident }, { me: null, peran: null, super: false, ds: 0 })
  // akun nonaktif tidak dikenali sama sekali, bahkan barisnya sendiri tidak terbaca
  assert.equal((await as(KOFF, () => q('select count(*)::int as n from riders')))[0].n, 0)
})

test('klien_saya: klien aktif mendapat kliennya; akun nonaktif, Captain, Super-admin, dan anon tidak', async () => {
  const saya = (e) => as(e, async () => (await q('select klien_saya() as k'))[0].k)
  assert.equal(await saya(KL1), K1)
  assert.equal(await saya(KL2), K2)
  for (const e of [KOFF, CG, AA, S]) assert.equal(await saya(e), null, e)
  await assert.rejects(as(null, () => q('select klien_saya()')), /permission denied/)
})

test('ISOLASI: klien tidak melihat satu baris pun di tabel mana pun selain datanya sendiri; tiap tabel berpengaman baris (RLS)', async () => {
  const tabel = (await q(`select c.relname as t, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1`))
  const tanpaRls = tabel.filter((x) => !x.rls).map((x) => x.t)
  assert.deepEqual(tanpaRls, [], `tabel tanpa RLS: ${tanpaRls.join(', ')}`)
  // yang diizinkan terbaca klien Satu dan jumlah barisnya: barisnya sendiri di riders, kliennya, order DS-nya (DS A dan B), unggahan miliknya
  const boleh = { riders: 1, klien: 1, order_klien: 3, unggahan_klien: 0 }
  const bocor = []
  for (const { t } of tabel) {
    const ada = (await q(`select count(*)::int as n from ${t}`))[0].n
    const lihat = (await as(KL1, () => q(`select count(*)::int as n from ${t}`)))[0].n
    const harus = t in boleh ? boleh[t] : 0
    if (lihat !== harus) bocor.push(`${t}: klien melihat ${lihat} dari ${ada}, seharusnya ${harus}`)
  }
  assert.deepEqual(bocor, [])
  // akun klien nonaktif tidak melihat apa pun, termasuk datanya sendiri
  for (const { t } of tabel) {
    const n = (await as(KOFF, () => q(`select count(*)::int as n from ${t}`)))[0].n
    assert.equal(n, 0, `${t} untuk akun nonaktif`)
  }
})

test('ISOLASI fungsi: fungsi definer yang hanya bisa dipanggil setelah login harus memeriksa identitas (langsung atau lewat fungsi pemeriksa)', async () => {
  const semua = await q(`select p.proname, p.prosrc, p.prorettype::regtype::text as ret,
                                has_function_privilege('authenticated', p.oid, 'execute') as login, has_function_privilege('anon', p.oid, 'execute') as anon
                         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef order by 1`)
  const periksa = /is_super|my_peran|\bme\(\)|is_admin|my_ds|klien_saya|ds_klien_saya|auth\.jwt|boleh_/i
  const langsung = new Set(semua.filter((x) => periksa.test(x.prosrc)).map((x) => x.proname)) // fungsi pemeriksa, termasuk yang dicabut dari pengguna login
  const lewatPemeriksa = (x) => [...langsung].some((n) => n !== x.proname && new RegExp(`\\b${n}\\s*\\(`).test(x.prosrc))
  // Dikecualikan dengan alasan: fungsi pemicu tidak bisa dipanggil lewat API; yang bisa dipanggil tanpa login (anon) memang publik untuk aplikasi rider
  // (kode MTR sebagai kunci), jadi klien tidak mendapat apa pun yang tidak dimiliki pengunjung biasa.
  const dikecualikan = { kpi_valid_sejak: 'hanya mengembalikan satu tanggal awal data peristiwa' }
  const terbuka = semua.filter((x) => x.login && !x.anon && x.ret !== 'trigger' && !periksa.test(x.prosrc) && !lewatPemeriksa(x) && !(x.proname in dikecualikan)).map((x) => x.proname)
  assert.deepEqual(terbuka, [], `fungsi definer tanpa pemeriksaan identitas: ${terbuka.join(', ')}`)
})

test('fungsi baca untuk klien: hanya kliennya, hanya tokonya; p_klien atau p_ds milik klien lain menghasilkan kosong', async () => {
  const harian = (e, k, ds = 'null') => panggil(e, 'dashboard_klien_harian', `'${k}', ${D(5)}, ${D(0)}, ${ds}`)
  const a = await harian(KL1, K1)
  assert.deepEqual([a.length, a[0].selesai, a[0].rider_hari], [1, 35, 3]) // DS A (M1+M2) dan DS B (M3)
  assert.deepEqual(await harian(KL1, K2), []) // klien lain
  assert.deepEqual(await harian(KL1, K1, `array['${DS_C}']::uuid[]`), []) // DS klien lain lewat p_ds
  assert.equal((await harian(KL1, K1, `array['${DS_B}']::uuid[]`))[0].selesai, 5)
  assert.equal((await harian(KL2, K2))[0].selesai, 100)
  assert.deepEqual(await harian(KOFF, K1), [])
  const toko = (e, k) => panggil(e, 'toko_klien', `'${k}'`)
  assert.deepEqual((await toko(KL1, K1)).map((t) => [t.nama, t.kode_toko]), [['DS A', 'T001'], ['DS B', 'T002']])
  assert.deepEqual(await toko(KL1, K2), [])
  assert.deepEqual(await toko(KOFF, K1), [])
  assert.deepEqual((await toko(AA, K1)).map((t) => t.nama), ['DS A']) // Arcon A hanya DS A
  assert.deepEqual(await toko(CG, K1), []) // Captain tidak
  const det = await panggil(KL1, 'dashboard_klien_detail_rider', `'${K1}', ${D(5)}, ${D(0)}, null, null, 50, 0`)
  assert.deepEqual([det.length, det[0].total], [3, 3])
  assert.deepEqual(await panggil(KL1, 'dashboard_klien_detail_rider', `'${K2}', ${D(5)}, ${D(0)}, null, null, 50, 0`), [])
  assert.deepEqual(await panggil(KL1, 'dashboard_klien_detail_hari', `'${K2}', ${D(5)}, ${D(0)}, null, 50, 0`), [])
  const r = await panggil(KL1, 'dashboard_klien_rentang', `'${K1}'`)
  assert.deepEqual([r.length, r[0].hari], [1, 1])
  assert.deepEqual(await panggil(KL1, 'dashboard_klien_rentang', `'${K2}'`), [])
  // klien tidak bisa membaca tabel ds langsung, dan tidak bisa memanggil aktual_bo yang mentah (Super-admin dan Arcon saja)
  assert.equal((await as(KL1, () => q('select count(*)::int as n from ds')))[0].n, 0)
  assert.deepEqual(await panggil(KL1, 'aktual_bo', `${D(1)}, ${D(1)}`), [])
})

test('Data Dash (clock-in BO) untuk klien: angka harian sama dengan aktual_bo, hanya untuk tokonya; klien lain, nonaktif, dan Captain kosong', async () => {
  const oracle = async (ids) => num(await as(S, () => q(`select sum(kebutuhan) as kebutuhan, sum(terpenuhi) as terpenuhi, sum(hadir) as hadir, sum(tepat) as tepat
    from aktual_bo(${D(1)}, ${D(1)}) where ds_id = any(array[${ids.map((i) => `'${i}'`).join(',')}]::uuid[])`)))[0]
  const bo = (e, k, ds = 'null') => panggil(e, 'dashboard_klien_bo', `'${k}', ${D(1)}, ${D(1)}, ${ds}`)
  const ambil = (r) => ({ kebutuhan: r.kebutuhan, terpenuhi: r.terpenuhi, hadir: r.hadir, tepat: r.tepat })
  const k1 = await bo(KL1, K1), k2 = await bo(KL2, K2)
  assert.equal(k1.length, 1)
  assert.deepEqual(ambil(k1[0]), await oracle([DS_A, DS_B])) // DS A dan DS B (toko klien Satu), tanpa DS C
  assert.deepEqual(ambil(k2[0]), await oracle([DS_C]))
  assert.ok(k1[0].hadir === 2 && k2[0].hadir === 1 && k1[0].kebutuhan !== k2[0].kebutuhan) // dua klien tidak bercampur
  assert.deepEqual(ambil((await bo(KL1, K1, `array['${DS_B}']::uuid[]`))[0]), await oracle([DS_B])) // penyaring toko
  assert.deepEqual(await bo(KL1, K2), []) // klien lain
  assert.deepEqual(await bo(KL1, K1, `array['${DS_C}']::uuid[]`), []) // toko klien lain lewat p_ds
  assert.deepEqual(await bo(KOFF, K1), []) // akun nonaktif
  assert.deepEqual(await bo(CG, K1), []) // Captain
  assert.deepEqual(ambil((await bo(AA, K1))[0]), await oracle([DS_A])) // Arcon A hanya DS A
  assert.deepEqual(await bo(AA, K2), [])
  // hanya empat kolom agregat: tidak ada kolom internal (captain, tanpa_orca, per rider)
  assert.deepEqual(Object.keys(k1[0]).sort(), ['hadir', 'kebutuhan', 'tanggal', 'tepat', 'terpenuhi'])
})

test('unggah mandiri: hanya untuk klien sendiri; akun nonaktif, Captain, Arcon, dan klien lain ditolak; kode toko dibaca dalam lingkup klien', async () => {
  await assert.rejects(simpan(KL1, K2, [await baris()]), /Hanya Super-admin atau akun klien/)
  await assert.rejects(simpan(KOFF, K1, [await baris()]), /Hanya Super-admin atau akun klien/)
  for (const e of [CG, AA]) await assert.rejects(simpan(e, K1, [await baris()]), /Hanya Super-admin atau akun klien/)
  await assert.rejects(simpan(null, K1, [await baris()]), /permission denied/)
  const h = await simpan(KL1, K1, [await baris({ kode_mtr: 'KB1', ...angka(7) }), await baris({ kode_toko: 'T999', kode_mtr: 'KB2' })])
  assert.deepEqual([h.baru, h.lewat, h.tolak], [2, 1, 0]) // T999 belum punya DS: tersimpan sebagai toko lain
  // akun klien membaca toko lain miliknya sendiri; klien lain tidak
  assert.equal((await as(KL1, () => q('select count(*)::int as n from order_klien_lain where kode_toko = \'T999\'')))[0].n, 1)
  assert.equal((await as(KL2, () => q('select count(*)::int as n from order_klien_lain')))[0].n, 0)
  // T001 milik klien Dua mengarah ke DS C, bukan DS A
  await simpan(KL2, K2, [await baris({ kode_mtr: 'KC1', ...angka(6) })])
  assert.equal((await q(`select ds_id from order_klien where kode_mtr = 'KC1'`))[0].ds_id, DS_C)
  assert.equal((await q(`select ds_id from order_klien where kode_mtr = 'KB1'`))[0].ds_id, DS_A)
  // klien melihat riwayat unggahannya sendiri saja
  const mine = await as(KL1, () => q('select klien_id from unggahan_klien'))
  assert.ok(mine.length >= 1 && mine.every((r) => r.klien_id === K1))
})

test('unggah ulang: data berbeda menggantikan tanpa penolakan, penahanan, atau persetujuan; simulasi (p_cek) hanya melapor; nilai lama masuk riwayat', async () => {
  const cek = (email, rows) => as(email, async () => (await q('select simpan_order_klien($1, $2::jsonb, $3, $4, true) as h', [K1, JSON.stringify(rows), 'x.csv', 'abc']))[0].h)
  const m2 = (n) => baris({ kode_mtr: 'M2', ...angka(n) })
  const unggahanAwal = (await q('select count(*)::int as n from unggahan_klien'))[0].n
  // M2 pada hari -3 bernilai 20. 20 -> 30 adalah perubahan besar (dulu ditahan). M1 sama persis. BARU1 belum ada.
  const c = await cek(KL1, [await m2(30), await baris({ kode_mtr: 'M1' }), await baris({ kode_mtr: 'BARU1', ...angka(4) })])
  assert.equal(c.cek, true)
  assert.deepEqual([c.ubah, c.sama, c.baru, c.tolak], [1, 1, 1, 0])
  assert.deepEqual(c.ganti, [{ tanggal: await tgl(3), kode_toko: 'T001', nama_toko: 'Toko A', kode_mtr: 'M2', lama: 20, baru: 30, lama_ontime: 20, baru_ontime: 30, lama_pod: 19, baru_pod: 30 }])
  // simulasi tidak menyimpan apa pun: data lama tetap, baris baru tidak ada, tidak ada catatan unggahan
  assert.equal(await nilai('M2', 3), 20)
  assert.equal(await nilai('BARU1', 3), undefined)
  assert.equal((await q('select count(*)::int as n from unggahan_klien'))[0].n, unggahanAwal)
  // simulasi memakai hak yang sama dengan unggah: Super-admin boleh; Captain, Arcon, klien lain, dan anon tidak
  assert.equal((await cek(S, [await m2(30)])).ubah, 1)
  for (const e of [CG, AA, KL2]) await assert.rejects(cek(e, [await m2(30)]), /Hanya Super-admin atau akun klien/)
  await assert.rejects(cek(null, [await m2(30)]), /permission denied/)

  // simpan sungguhan oleh klien: perubahan besar langsung diterima (tanpa penahanan atau persetujuan) dan nilai lama masuk riwayat
  const h = await simpan(KL1, K1, [await m2(30)])
  assert.deepEqual([h.ubah, h.baru, h.tolak, h.tahan], [1, 0, 0, undefined])
  assert.equal(await nilai('M2', 3), 30)
  assert.equal((await q(`select selesai_lama from order_klien_riwayat where kode_mtr = 'M2' order by id desc limit 1`))[0].selesai_lama, 20)
  // tanggal lama (70 hari lalu) juga bisa diganti: tidak ada kunci tanggal
  const lama = await baris({ tanggal: await tgl(70), kode_mtr: 'LAMA', ...angka(10) })
  assert.equal((await simpan(KL1, K1, [lama])).baru, 1)
  const u = await simpan(KL1, K1, [{ ...lama, ...angka(12) }])
  assert.deepEqual([u.ubah, u.tolak], [1, 0])
  assert.equal(await nilai('LAMA', 70), 12)
  // aturan penahanan dan persetujuan sudah tidak ada
  assert.equal((await q(`select count(*)::int as n from pg_proc where proname = 'putuskan_tahan'`))[0].n, 0)
  assert.equal((await q(`select count(*)::int as n from information_schema.tables where table_name = 'order_klien_tahan'`))[0].n, 0)
})

test('batas 30 unggahan per jam untuk klien; Super-admin tidak dibatasi', async () => {
  await q(`insert into unggahan_klien (klien_id, oleh) select '${K1}', 'x' from generate_series(1, 30)`)
  await assert.rejects(simpan(KL1, K1, [await baris({ kode_mtr: 'LIMIT', ...angka(3) })]), /Terlalu banyak unggahan/)
  assert.equal((await simpan(KL2, K2, [await baris({ kode_mtr: 'KC2', ...angka(3) })])).baru, 1) // klien lain tidak ikut terhitung
  assert.equal((await simpan(S, K1, [await baris({ kode_mtr: 'LIMIT', ...angka(3) })])).baru, 1)
})

test('logo klien (migrasi 0083): hanya Super-admin yang mengubah, format dan ukuran dijaga, dan tiap pihak hanya melihat logo yang menjadi haknya', async () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo='
  await as(S, () => q(`update klien set logo = $1 where id = '${K1}'`, [PNG]))
  assert.equal((await q(`select logo from klien where id = '${K1}'`))[0].logo, PNG)
  // bukan gambar, SVG (bisa memuat skrip), alamat luar, base64 rusak, atau terlalu besar: ditolak database
  for (const buruk of ['http://x.test/logo.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,<script>', 'logo.png', 'data:image/png;base64,' + 'A'.repeat(200000)]) {
    await assert.rejects(as(S, () => q(`update klien set logo = $1 where id = '${K1}'`, [buruk])), /check/i, buruk.slice(0, 40))
  }
  // klien tidak bisa mengganti logonya sendiri (tidak ada kebijakan tulis: update tidak mengenai baris)
  await as(KL1, () => q(`update klien set logo = $1 where id = '${K1}'`, ['data:image/png;base64,AAAA']))
  assert.equal((await q(`select logo from klien where id = '${K1}'`))[0].logo, PNG)
  // baca: klien melihat logonya sendiri saja, Arcon hanya klien di DS yang dipegang, Captain tidak melihat baris klien
  assert.equal((await as(KL1, () => q(`select logo from klien where id = '${K1}'`)))[0].logo, PNG)
  assert.equal((await as(KL2, () => q(`select logo from klien where id = '${K1}'`))).length, 0)
  assert.deepEqual((await as(AA, () => q('select id from klien'))).map((r) => r.id), [K1])
  assert.equal((await as(CG, () => q('select logo from klien'))).length, 0)
  await q(`update klien set logo = null where id = '${K1}'`)

  // Logo Alfagift dari migrasi: terpasang pada klien bernama Alfagift (huruf besar/spasi diabaikan), lolos CHECK, dan tidak menimpa logo yang sudah ada
  const sql = readFileSync('supabase/migrations/20261020000083_logo_klien.sql', 'utf8')
  const seed = sql.slice(sql.indexOf('update klien set logo'))
  await q(`insert into klien (id, nama) values ('${id(905)}', ' ALFAGIFT ')`)
  await db.exec(seed)
  const logo = (await q(`select logo from klien where id = '${id(905)}'`))[0].logo
  assert.match(logo, /^data:image\/png;base64,/)
  assert.ok(logo.length < 200000)
  await q(`update klien set logo = $1 where id = '${id(905)}'`, [PNG])
  await db.exec(seed)
  assert.equal((await q(`select logo from klien where id = '${id(905)}'`))[0].logo, PNG)
  assert.equal((await q(`select count(*)::int as n from klien where logo is not null and id <> '${id(905)}'`))[0].n, 0) // klien lain tidak tersentuh
  await q(`delete from klien where id = '${id(905)}'`)
})

test('contoh perubahan memuat selisih ontime dan POD (bukan hanya Pesanan Selesai); simulasi dibatasi 60 per jam untuk klien, Super-admin tidak', async () => {
  const cek = (email, klien, rows) => as(email, async () => (await q('select simpan_order_klien($1, $2::jsonb, $3, $4, true) as h', [klien, JSON.stringify(rows), 'x.csv', 'abc']))[0].h)
  // POD1: tersimpan 10 selesai, 10 ontime, 10 POD sesuai. File baru: selesai tetap 10, tetapi POD sesuai 7. Dulu tampil "10 -> 10"; kini selisih POD ikut terlihat.
  await simpan(S, K1, [await baris({ kode_mtr: 'POD1', ...angka(10) })])
  const c = await cek(KL1, K1, [await baris({ kode_mtr: 'POD1', selesai: '10', ontime: '10', late: '0', pod_sesuai: '7', pod_tidak: '3' })])
  assert.equal(c.ubah, 1)
  assert.deepEqual([c.ganti[0].lama, c.ganti[0].baru, c.ganti[0].lama_pod, c.ganti[0].baru_pod, c.ganti[0].lama_ontime, c.ganti[0].baru_ontime], [10, 10, 10, 7, 10, 10])

  // pembatas: 60 simulasi per jam per klien; klien lain dan Super-admin tidak terpengaruh; baris tidak terbaca lewat API
  await q('delete from cek_unggah_klien')
  await q(`insert into cek_unggah_klien (klien_id) select '${K1}' from generate_series(1, 60)`)
  await assert.rejects(cek(KL1, K1, [await baris({ kode_mtr: 'POD1', ...angka(10) })]), /Terlalu banyak pemeriksaan unggahan/)
  assert.equal((await cek(KL2, K2, [await baris({ kode_mtr: 'KC9', ...angka(2) })])).cek, true)
  assert.equal((await cek(S, K1, [await baris({ kode_mtr: 'POD1', ...angka(10) })])).cek, true)
  assert.equal((await q(`select count(*)::int as n from cek_unggah_klien where klien_id = '${K1}'`))[0].n, 60) // simulasi yang ditolak dan simulasi Super-admin tidak menambah hitungan
  assert.equal((await as(KL1, () => q('select count(*)::int as n from cek_unggah_klien')))[0].n, 0) // klien tidak membaca tabel pembatas
  // setelah lewat satu jam, simulasi boleh lagi
  await q(`update cek_unggah_klien set waktu = now() - interval '2 hours'`)
  assert.equal((await cek(KL1, K1, [await baris({ kode_mtr: 'POD1', ...angka(10) })])).cek, true)
})
