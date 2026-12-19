// Uji System Health (migrasi 0100): riwayat tarikan BO (sinkron_riwayat), rpc kesehatan_sistem, dan penilaian status di src/kesehatan.ts. Database PGlite.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { nilaiKesehatan, umurMenit } from '../src/kesehatan.ts'

const db = new PGlite()
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const [SUPER, ARC] = [id(1), id(3)]
const [DS_AKTIF, DS_SEPI, DS_MATI, DS_TANPA_BO] = [id(101), id(102), id(103), id(104)]
const q = async (sql, p) => (await db.query(sql, p)).rows

const sebagai = async (email, fn) => {
  await db.exec(`reset role; select set_config('request.jwt.claims', '{"email":"${email}"}', false); set role authenticated`)
  try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
const kesehatan = async () => (await sebagai('super@test.local', () => q(`select kesehatan_sistem() as d`)))[0].d
const riwayat = (sumber, status, baris, pesan, menitLalu = 0) =>
  q(`insert into sinkron_riwayat (waktu, sumber, status, baris, pesan) values (now() - make_interval(mins => $5), $1, $2, $3, $4)`, [sumber, status, baris, pesan, menitLalu])
const clockin = (hub, dsId, kodeMtr, hariLalu) =>
  q(`insert into kehadiran_bo (hub, ds_id, kode_mtr, tanggal, masuk_lokal, zona, masuk_wib, sumber)
     values ($1, $2, $3, today_wib() - $4::int, '07:00'::time, 'WIB', (today_wib() - $4::int + '07:00'::time)::timestamptz, 'api')`, [hub, dsId, kodeMtr, hariLalu])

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
    insert into ds (id, nama, hub_bo, kuota_pagi, kuota_tengah, kuota_siang) values
      ('${DS_AKTIF}', 'DS Aktif', 'HUB AKTIF', 3, 0, 0),
      ('${DS_SEPI}', 'DS Sepi', 'HUB SEPI', 3, 0, 0),
      ('${DS_MATI}', 'DS Mati', 'HUB MATI', 3, 0, 0),
      ('${DS_TANPA_BO}', 'DS Tanpa BO', null, 3, 0, 0);
    update ds set aktif = false where id = '${DS_MATI}';
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${SUPER}', null, 'Super', null, 'super_admin', 'super@test.local', 'aktif'),
      ('${ARC}', null, 'Arcon', null, 'arcon', 'arc@test.local', 'aktif');`)
})
after(() => db.close())

test('hanya Super-admin yang boleh memanggil kesehatan_sistem', async () => {
  await assert.rejects(sebagai('arc@test.local', () => q(`select kesehatan_sistem()`)), /permission denied/i)
  await assert.rejects(sebagai('tidak-ada@test.local', () => q(`select kesehatan_sistem()`)), /permission denied/i)
  assert.ok(await kesehatan())
})

test('sinkron_riwayat tidak bisa dibaca atau ditulis langsung oleh pengguna biasa (RLS tanpa policy)', async () => {
  await riwayat('cron', 'berhasil', 10, 'ok')
  const baca = await sebagai('super@test.local', () => q(`select count(*)::int as n from sinkron_riwayat`))
  assert.equal(baca[0].n, 0) // Super-admin pun tidak membacanya langsung: lewat kesehatan_sistem()
  // ditolak sebelum menyentuh data: di Supabase oleh RLS, di PGlite uji oleh izin sequence (tabel ini tidak diberi policy apa pun)
  await assert.rejects(sebagai('super@test.local', () => q(`insert into sinkron_riwayat (sumber, status) values ('cron', 'berhasil')`)), /row-level security|permission denied/i)
  await q(`delete from sinkron_riwayat`)
})

test('tarikan: riwayat kosong, lalu hitungan 24 jam, tarikan terakhir, dan galat terbaru', async () => {
  let d = await kesehatan()
  assert.equal(d.tarikan.terakhir_berhasil, null)
  assert.equal(d.tarikan.terakhir, null)
  assert.deepEqual([d.tarikan.berhasil_24j, d.tarikan.gagal_24j, d.tarikan.galat_terbaru.length], [0, 0, 0])

  await riwayat('cron', 'berhasil', 120, 'lama', 30 * 60) // 30 jam lalu: di luar jendela 24 jam
  await riwayat('cron', 'berhasil', 100, 'a', 30)
  await riwayat('cron', 'gagal', null, 'BO tidak merespons', 20)
  await riwayat('manual', 'berhasil', 101, 'b', 10)
  await riwayat('cron', 'gagal', null, 'Token kedaluwarsa', 5)
  d = await kesehatan()
  assert.deepEqual([d.tarikan.berhasil_24j, d.tarikan.gagal_24j], [2, 2])
  assert.equal(d.tarikan.terakhir.status, 'gagal')
  assert.equal(d.tarikan.terakhir.pesan, 'Token kedaluwarsa')
  assert.equal(d.tarikan.terakhir.sumber, 'cron')
  assert.equal(umurMenit(d.sekarang, d.tarikan.terakhir_berhasil), 10) // berhasil terakhir = yang manual 10 menit lalu
  assert.deepEqual(d.tarikan.galat_terbaru.map((g) => g.pesan), ['Token kedaluwarsa', 'BO tidak merespons']) // terbaru dulu
})

test('galat terbaru dibatasi lima', async () => {
  for (let i = 0; i < 7; i++) await riwayat('cron', 'gagal', null, `galat ${i}`, 100 + i)
  assert.equal((await kesehatan()).tarikan.galat_terbaru.length, 5)
})

test('riwayat lebih dari 14 hari dipangkas otomatis saat ada tarikan baru', async () => {
  await q(`delete from sinkron_riwayat`)
  await riwayat('cron', 'berhasil', 1, 'sudah lewat', 15 * 24 * 60) // 15 hari: terpangkas oleh insert-nya sendiri
  await riwayat('cron', 'berhasil', 1, 'masih disimpan', 13 * 24 * 60)
  assert.deepEqual((await q(`select pesan from sinkron_riwayat order by pesan`)).map((r) => r.pesan), ['masih disimpan'])
  await riwayat('cron', 'berhasil', 1, 'baru')
  assert.equal((await q(`select count(*)::int as n from sinkron_riwayat`))[0].n, 2)
  await q(`delete from sinkron_riwayat`)
})

test('DS tanpa clock-in: hanya DS aktif terhubung BO yang tidak clock-in 3 hari; DS nonaktif dan tanpa hub BO tidak ikut', async () => {
  await clockin('HUB AKTIF', DS_AKTIF, 'MTR0000001', 0)
  await clockin('HUB SEPI', DS_SEPI, 'MTR0000002', 5) // clock-in terakhir 5 hari lalu
  await clockin('HUB MATI', DS_MATI, 'MTR0000003', 9)
  const d = await kesehatan()
  assert.deepEqual(d.ds_sepi.map((x) => x.nama), ['DS Sepi'])
  await clockin('HUB SEPI', DS_SEPI, 'MTR0000002', 1) // masuk lagi kemarin: tidak sepi lagi
  assert.deepEqual((await kesehatan()).ds_sepi, [])
})

test('WhatsApp: hitungan 24 jam, terakhir terkirim, dan gagal terbaru memuat nama DS', async () => {
  let d = await kesehatan()
  assert.deepEqual([d.wa.terkirim_24j, d.wa.gagal_24j, d.wa.terakhir_terkirim, d.wa.gagal_terbaru.length], [0, 0, null, 0])
  await q(`insert into log_wa (waktu, tanggal, ds_id, sesi, status, respons) values
    (now() - interval '2 hours', today_wib(), $1, 'pagi', 'terkirim', 'ok'),
    (now() - interval '30 hours', today_wib() - 1, $1, 'pagi', 'terkirim', 'ok'),
    (now() - interval '1 hour', today_wib(), $1, 'siang', 'gagal', $2)`, [DS_AKTIF, 'x'.repeat(300)])
  d = await kesehatan()
  assert.deepEqual([d.wa.terkirim_24j, d.wa.gagal_24j], [1, 1])
  assert.equal(umurMenit(d.sekarang, d.wa.terakhir_terkirim), 120)
  assert.equal(d.wa.gagal_terbaru[0].ds_nama, 'DS Aktif')
  assert.equal(d.wa.gagal_terbaru[0].sesi, 'siang')
  assert.equal(d.wa.gagal_terbaru[0].respons.length, 200) // respons panjang dipotong
})

// ── penilaian status (murni) ──
const dasar = (o = {}) => ({
  sekarang: '2026-12-09T05:00:00Z',
  tarikan: { terakhir_berhasil: '2026-12-09T04:55:00Z', terakhir: { waktu: '2026-12-09T04:55:00Z', sumber: 'cron', status: 'berhasil', baris: 10, pesan: null }, berhasil_24j: 100, gagal_24j: 0, galat_terbaru: [] },
  ds_sepi: [],
  wa: { terkirim_24j: 10, gagal_24j: 0, terakhir_terkirim: '2026-12-09T04:00:00Z', gagal_terbaru: [] },
  ...o,
})
const menitLalu = (m) => new Date(Date.parse('2026-12-09T05:00:00Z') - m * 60000).toISOString()
const dgnTarikan = (m, status = 'berhasil') => dasar({ tarikan: { ...dasar().tarikan, terakhir_berhasil: menitLalu(m), terakhir: { waktu: menitLalu(m), sumber: 'cron', status, baris: 1, pesan: 'x' } } })

test('status: sehat bila tarikan baru, tidak ada DS sepi, dan WA tanpa gagal', () => {
  assert.deepEqual(nilaiKesehatan(dasar()), { status: 'sehat', alasan: [] })
})

test('status: batas 20 menit (perlu perhatian) dan 45 menit (bermasalah) untuk tarikan berhasil terakhir', () => {
  assert.equal(nilaiKesehatan(dgnTarikan(20)).status, 'sehat') // tepat 20 menit masih wajar: jadwal terjarang tiap 15 menit
  assert.equal(nilaiKesehatan(dgnTarikan(21)).status, 'perhatian')
  assert.equal(nilaiKesehatan(dgnTarikan(45)).status, 'perhatian')
  assert.equal(nilaiKesehatan(dgnTarikan(46)).status, 'masalah')
})

test('status: tarikan terakhir gagal = bermasalah walau yang berhasil masih baru', () => {
  const n = nilaiKesehatan(dgnTarikan(5, 'gagal'))
  assert.equal(n.status, 'masalah')
  assert.match(n.alasan[0], /gagal/)
})

test('status: tanpa riwayat = perlu perhatian; DS sepi dan WA gagal menaikkan ke perlu perhatian, bukan bermasalah', () => {
  assert.equal(nilaiKesehatan(dasar({ tarikan: { ...dasar().tarikan, terakhir_berhasil: null, terakhir: null } })).status, 'perhatian')
  assert.equal(nilaiKesehatan(dasar({ ds_sepi: [{ id: 'x', nama: 'DS X' }] })).status, 'perhatian')
  assert.equal(nilaiKesehatan(dasar({ wa: { ...dasar().wa, gagal_24j: 2 } })).status, 'perhatian')
  assert.equal(nilaiKesehatan({ ...dgnTarikan(60), ds_sepi: [{ id: 'x', nama: 'DS X' }] }).status, 'masalah') // masalah menang atas perhatian
})
