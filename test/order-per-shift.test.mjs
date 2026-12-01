// Uji migrasi 0094: clock-in BO kurang dari 3 jam tidak dihitung masuk, dan order klien (total per rider per hari) dibagi ke shift dari clock-in BO
// (satu shift = persis, dua shift = estimasi berbobot, tanpa clock-in sah = tanpa shift), hanya untuk Super-admin. Database PGlite.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const [SUPER, CAP, ARC] = [id(1), id(2), id(3)]
const [K1, K2] = [id(901), id(902)]
const DSA = id(101), DSB = id(102)
const HUB = 'Dark Store Alfagift - Alfa - Bandung'
const D1 = '2026-11-20', D2 = '2026-11-21', D3 = '2026-11-22'
const kode = (n) => 'MTR000000' + n
const q = async (sql, p) => (await db.query(sql, p)).rows

const sebagai = async (email, fn) => {
  await db.exec(`reset role; select set_config('request.jwt.claims', '{"email":"${email}"}', false); set role authenticated`)
  try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
const sebagaiSuper = (fn) => sebagai('super@test.local', fn)
// clock-in di hub pada tanggal t, jam masuk dan (opsional) jam keluar "HH:MM"
const masuk = (kodeMtr, jam, t, keluar = null) =>
  q(`insert into kehadiran_bo (hub, ds_id, kode_mtr, tanggal, masuk_lokal, zona, masuk_wib, keluar_wib, sumber)
     values ($1, $2, $3, $4::date, $5::time, 'WIB', ($4::date + $5::time)::timestamptz, case when $6::time is null then null else ($4::date + $6::time)::timestamptz end, 'api')`, [HUB, DSA, kodeMtr, t, jam, keluar])
const order = (kodeMtr, selesai, t) =>
  q(`insert into order_klien (tanggal, ds_id, kode_mtr, selesai, ontime, late, pod_sesuai, pod_tidak) values ($1, $2, $3, $4, $4, 0, $4, 0)`, [t, DSA, kodeMtr, selesai])
const aktual = (t) => sebagaiSuper(() => q('select * from aktual_bo($1, $1)', [t])).then((r) => r.find((x) => x.ds_id === DSA))
const perShift = (dari, sampai = dari) => sebagaiSuper(() => q('select * from order_per_shift_rider($1, $2)', [dari, sampai]))
const baris = (rows, kodeMtr) => rows.filter((r) => r.kode_mtr === kodeMtr)
const per = (rows, kodeMtr) => Object.fromEntries(baris(rows, kodeMtr).map((r) => [r.shift ?? 'tanpa', r.selesai]))
const tglStr = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d))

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
    insert into ds (id, nama, hub_bo, kuota_pagi, kuota_tengah, kuota_siang) values ('${DSA}', '${HUB}', '${HUB}', 5, 0, 5);
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${SUPER}', null, 'Super', null, 'super_admin', 'super@test.local', 'aktif'),
      ('${CAP}', null, 'Cap', '${DSA}', 'captain', 'cap@test.local', 'aktif'),
      ('${ARC}', null, 'Arcon', null, 'arcon', 'arcon@test.local', 'aktif');
    insert into klien (id, nama) values ('${K1}', 'Klien Satu'), ('${K2}', 'Klien Dua');
    insert into ds (id, nama, kuota_pagi, kuota_tengah, kuota_siang, klien_id) values ('${DSB}', 'DS Lain', 1, 0, 1, '${K2}');
    update ds set klien_id = '${K1}', arcon_id = '${ARC}' where id = '${DSA}';
    insert into riders (nama, email, peran, klien_id, status) values ('Tim Satu', 'klien1@test.local', 'klien', '${K1}', 'aktif'), ('Tim Dua', 'klien2@test.local', 'klien', '${K2}', 'aktif');`)
  for (let n = 1; n <= 7; n++) await q(`insert into riders (id, kode_mtr, nama, ds_id, peran, status) values ($1, $2, $3, $4, 'rider', 'aktif')`, [id(200 + n), kode(n), 'Rider ' + n, DSA])

  // D1: pagi tunggal R1 (10 order) dan R2 (20), siang tunggal R3 (30) dan R4 (30), R5 jalan dua shift dengan 100 order.
  // R6 clock-in 1,5 jam (tidak dihitung) dengan 12 order, dan kode yang tidak ada di BO sama sekali dengan 8 order.
  for (const [k, jam, klr] of [[1, '06:00', '14:00'], [2, '06:00', '14:00'], [3, '14:00', '22:00'], [4, '14:00', '22:00']]) await masuk(kode(k), jam, D1, klr)
  await masuk(kode(5), '06:00', D1, '11:00')
  await masuk(kode(5), '14:00', D1, '20:00')
  await masuk(kode(6), '06:00', D1, '07:30')
  for (const [k, n] of [[1, 10], [2, 20], [3, 30], [4, 30], [5, 100], [6, 12]]) await order(kode(k), n, D1)
  await order('MTR0000999', 8, D1)

  // D2: hanya R5 dua shift, tanpa pembanding rider satu shift, 91 order: dibagi sama rata, sisa pembulatan ke pagi (urutan shift)
  await masuk(kode(5), '06:00', D2, '11:00')
  await masuk(kode(5), '14:00', D2, '20:00')
  await order(kode(5), 91, D2)

  // D3: aturan 3 jam pada hitungan hadir. R1 2,5 jam: tidak dihitung. R2 tepat 3 jam: dihitung. R3 tanpa jam keluar: dihitung.
  // R4 clock-in keliru 20 menit lalu clock-in sebenarnya 06:30 (telat): hanya yang sebenarnya dihitung. R5 siang 1 jam: tidak dihitung.
  await masuk(kode(1), '06:00', D3, '08:30')
  await masuk(kode(2), '06:00', D3, '09:00')
  await masuk(kode(3), '06:00', D3)
  await masuk(kode(4), '05:50', D3, '06:10')
  await masuk(kode(4), '06:30', D3, '15:00')
  await masuk(kode(5), '14:00', D3, '15:00')
})
after(() => db.close())

test('aturan 3 jam: kurang dari 3 jam tidak dihitung masuk, tepat 3 jam dan tanpa jam keluar dihitung, clock-in keliru tidak menutupi yang sebenarnya', async () => {
  const a = await aktual(D3)
  assert.deepEqual({ pagi: [a.h_pagi, a.t_pagi], siang: [a.h_siang, a.t_siang], hadir: a.hadir }, { pagi: [3, 2], siang: [0, 0], hadir: 3 })
})

test('rider satu shift: seluruh order hari itu jadi order shift-nya (persis)', async () => {
  const r = await perShift(D1)
  assert.deepEqual(per(r, kode(1)), { pagi: 10 })
  assert.deepEqual(per(r, kode(3)), { siang: 30 })
  assert.equal(baris(r, kode(1))[0].dasar, 'persis')
})

test('rider dua shift: total dibagi berbobot rata-rata rider satu shift di DS dan hari yang sama (15 vs 30), jumlah tetap 100, sisa ke pecahan terbesar', async () => {
  const r = await perShift(D1)
  const e = baris(r, kode(5))
  assert.deepEqual(per(r, kode(5)), { pagi: 33, siang: 67 })
  assert.equal(e.reduce((s, x) => s + x.selesai, 0), 100)
  assert.ok(e.every((x) => x.dasar === 'estimasi' && x.jml_shift === 2 && x.selesai_hari === 100))
})

test('tanpa pembanding rider satu shift: dibagi sama rata, sisa pembulatan ke shift pertama', async () => {
  const r = await perShift(D2)
  assert.deepEqual(per(r, kode(5)), { pagi: 46, siang: 45 })
})

test('rider tanpa clock-in sah (kurang dari 3 jam, atau tidak ada di BO): order tetap tampil tanpa shift', async () => {
  const r = await perShift(D1)
  assert.deepEqual(per(r, kode(6)), { tanpa: 12 })
  assert.equal(baris(r, kode(6))[0].dasar, 'tanpa_shift')
  assert.deepEqual(per(r, 'MTR0000999'), { tanpa: 8 })
})

test('angka sebuah hari tidak berubah bila rentang tampilan diperlebar', async () => {
  const ambil = (rows) => rows.filter((x) => x.kode_mtr === kode(5) && tglStr(x.tanggal) === D1).map((x) => [x.shift, x.selesai])
  assert.deepEqual(ambil(await perShift(D1, D3)), ambil(await perShift(D1)))
})

test('akses: hanya Super-admin; captain tidak melihat apa pun, anon ditolak', async () => {
  assert.ok((await perShift(D1)).length > 0)
  assert.equal((await sebagai('cap@test.local', () => q('select * from order_per_shift_rider($1, $1)', [D1]))).length, 0)
  await db.exec('reset role; set role anon')
  try { await assert.rejects(q('select * from order_per_shift_rider($1, $1)', [D1]), /permission denied/) } finally { await db.exec('reset role') }
})

const harianShift = (email, klien, dari, sampai, ds = 'null') =>
  sebagai(email, () => q(`select * from dashboard_klien_shift_harian('${klien}', $1, $2, ${ds})`, [dari, sampai])).then((r) => r.map((x) => ({ t: tglStr(x.tanggal), pagi: Number(x.pagi), tengah: Number(x.tengah), siang: Number(x.siang) })))

test('tren harian klien per shift: jumlah per shift sama dengan rincian rider, order tanpa shift tidak ikut', async () => {
  // D1: pagi 10 + 20 + 33 (estimasi R5) = 63, siang 30 + 30 + 67 = 127; 12 + 8 order tanpa shift tidak masuk
  assert.deepEqual(await harianShift('super@test.local', K1, D1, D1), [{ t: D1, pagi: 63, tengah: 0, siang: 127 }])
  assert.deepEqual((await harianShift('super@test.local', K1, D1, D3)).map((x) => [x.t, x.pagi, x.siang]), [[D1, 63, 127], [D2, 46, 45]])
})

test('tren harian klien per shift: akun klien itu dan Arcon pemegang toko melihatnya; klien lain, captain, toko klien lain dan anon tidak', async () => {
  const benar = [{ t: D1, pagi: 63, tengah: 0, siang: 127 }]
  assert.deepEqual(await harianShift('klien1@test.local', K1, D1, D1), benar)
  assert.deepEqual(await harianShift('arcon@test.local', K1, D1, D1), benar)
  assert.deepEqual(await harianShift('klien2@test.local', K1, D1, D1), [])
  assert.deepEqual(await harianShift('cap@test.local', K1, D1, D1), [])
  assert.deepEqual(await harianShift('super@test.local', K1, D1, D1, `array['${DSB}']::uuid[]`), []) // DS klien lain tidak bisa diselipkan lewat p_ds
  assert.deepEqual(await harianShift('super@test.local', K2, D1, D1), [])
  await db.exec('reset role; set role anon')
  try { await assert.rejects(q(`select * from dashboard_klien_shift_harian('${K1}', $1, $1)`, [D1]), /permission denied/) } finally { await db.exec('reset role') }
})

test('fungsi internal pembagian order tidak bisa dipanggil langsung oleh pengguna', async () => {
  await assert.rejects(sebagaiSuper(() => q('select * from order_per_shift_hitung($1, $1, null, true)', [D1])), /permission denied/)
})
