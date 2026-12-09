// Uji zona waktu per DS (migrasi 0099): ds.zona mengikuti clock-in BO, jam mulai shift dan penutupan hari memakai jam setempat,
// sedangkan "hari" tetap WIB. Database PGlite. Tes yang bergantung pada jam saat ini dilewati pukul 23.00-24.00 WIB, saat tanggal WITA sudah berganti.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const [SUPER, ARC] = [id(1), id(3)]
const [DS_W, DS_T, DS_S] = [id(101), id(102), id(103)] // WIB, WITA, belum punya data clock-in
const [R_W, R_T] = [id(201), id(202)]
const q = async (sql, p) => (await db.query(sql, p)).rows

const sebagai = async (email, fn) => {
  await db.exec(`reset role; select set_config('request.jwt.claims', '{"email":"${email}"}', false); set role authenticated`)
  try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
const clockin = (hub, dsId, kodeMtr, t, zona) =>
  q(`insert into kehadiran_bo (hub, ds_id, kode_mtr, tanggal, masuk_lokal, zona, masuk_wib, sumber)
     values ($1, $2, $3, $4::date, '07:00'::time, $5, ($4::date + '07:00'::time)::timestamptz, 'api')`, [hub, dsId, kodeMtr, t, zona])
const zonaDs = async (dsId) => (await q(`select zona from ds where id = $1`, [dsId]))[0].zona
const tgl = async (offset) => (await q(`select (today_wib() + $1::int)::text as t`, [offset]))[0].t
// menit sejak tengah malam WIB; dipakai untuk melewati tes yang jam saat ini membuat tanggal WITA berbeda
const wibMenit = async () => (await q(`select (extract(hour from (now() at time zone 'Asia/Jakarta')) * 60 + extract(minute from (now() at time zone 'Asia/Jakarta')))::int as m`))[0].m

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
      ('${DS_W}', 'DS Jawa', 'HUB JAWA', 3, 0, 0),
      ('${DS_T}', 'DS Makassar', 'HUB MAKASSAR', 3, 0, 0),
      ('${DS_S}', 'DS Baru', 'HUB BARU', 3, 0, 0);
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${SUPER}', null, 'Super', null, 'super_admin', 'super@test.local', 'aktif'),
      ('${ARC}', null, 'Arcon', null, 'arcon', 'arc@test.local', 'aktif');
    insert into riders (id, kode_mtr, nama, ds_id, peran, status) values
      ('${R_W}', 'MTR0000001', 'Rider Jawa', '${DS_W}', 'rider', 'aktif'),
      ('${R_T}', 'MTR0000002', 'Rider Makassar', '${DS_T}', 'rider', 'aktif');
    update ds set arcon_id = '${ARC}' where id in ('${DS_W}', '${DS_T}');`)
})
after(() => db.close())

test('zona: bawaan WIB, dan jam setempat WITA lebih awal satu jam dari WIB, WIT dua jam', async () => {
  assert.equal(await zonaDs(DS_S), 'WIB')
  const r = (await q(`select extract(epoch from sekarang_zona('WITA') - sekarang_zona('WIB'))::int as wita,
                             extract(epoch from sekarang_zona('WIT') - sekarang_zona('WIB'))::int as wit,
                             extract(epoch from sekarang_zona('tidak dikenal') - sekarang_zona('WIB'))::int as lain`))[0]
  assert.deepEqual(r, { wita: 3600, wit: 7200, lain: 0 }) // zona asing jatuh ke WIB, bukan error
  await assert.rejects(q(`update ds set zona = 'PST' where id = $1`, [DS_S]), /check/i)
})

test('zona: DS mengikuti zona clock-in BO terbaru; tarikan data lama tidak membalik zona', async () => {
  const hariIni = await tgl(0)
  await clockin('HUB MAKASSAR', DS_T, 'MTR0000002', hariIni, 'WITA')
  assert.equal(await zonaDs(DS_T), 'WITA')
  await clockin('HUB JAWA', DS_W, 'MTR0000001', hariIni, 'WIB')
  assert.equal(await zonaDs(DS_W), 'WIB')
  // baris berumur sepuluh hari dengan zona lain (tarikan ulang) tidak mengubah apa pun
  await clockin('HUB MAKASSAR', DS_T, 'MTR0000099', await tgl(-10), 'WIT')
  assert.equal(await zonaDs(DS_T), 'WITA')
  // data baru dari zona lain diikuti
  await clockin('HUB BARU', DS_S, 'MTR0000003', hariIni, 'WIT')
  assert.equal(await zonaDs(DS_S), 'WIT')
  await q(`update ds set zona = 'WIB' where id = $1`, [DS_S]) // kembalikan untuk tes lain
})

test('zona: Arcon tidak boleh mengubah zona DS yang dipegangnya, Super-admin boleh', async () => {
  await sebagai('arc@test.local', () => assert.rejects(q(`update ds set zona = 'WIT' where id = $1`, [DS_W]), /hanya boleh mengubah kebutuhan rider/i))
  await sebagai('arc@test.local', () => q(`update ds set kuota_pagi = 4 where id = $1`, [DS_W])) // kuota tetap boleh
  await sebagai('super@test.local', () => q(`update ds set zona = 'WIB' where id = $1`, [DS_W]))
  assert.equal(await zonaDs(DS_W), 'WIB')
  await q(`update ds set kuota_pagi = 3 where id = $1`, [DS_W])
})

test('budget: shift yang sudah mulai menurut jam setempat dihitung untuk DS WITA walau di WIB belum mulai', async (t) => {
  if ((await wibMenit()) >= 23 * 60) return t.skip('pukul 23.00-24.00 WIB: tanggal WITA sudah berganti')
  const [hariIni, kemarin] = [await tgl(0), await tgl(-1)]
  await db.exec(`
    insert into jadwal (tanggal, rider_id, shift, ds_id) values
      ('${hariIni}', '${R_W}', 'pagi', '${DS_W}'), ('${hariIni}', '${R_T}', 'pagi', '${DS_T}'),
      ('${kemarin}', '${R_W}', 'pagi', '${DS_W}'), ('${kemarin}', '${R_T}', 'pagi', '${DS_T}')`)
  const lama = (await q(`select mulai_pagi, mulai_tengah, mulai_siang from pengaturan_kehadiran where id = 1`))[0]
  try {
    // Shift pagi mulai 30 menit dari sekarang menurut WIB: belum mulai di WIB, sudah mulai di WITA (jam setempat 60 menit lebih maju).
    const m = await wibMenit()
    const mulai = String(Math.floor((m + 30) / 60)).padStart(2, '0') + ':' + String((m + 30) % 60).padStart(2, '0')
    await q(`update pengaturan_kehadiran set mulai_pagi = $1, mulai_tengah = '23:58', mulai_siang = '23:59' where id = 1`, [mulai])
    const a = await q(`select tanggal::text as tanggal, ds_id, b_pagi from aktual_bo_semua($1::date, $2::date)`, [kemarin, hariIni])
    const b = (hari, dsId) => a.find((x) => x.tanggal === hari && x.ds_id === dsId).b_pagi
    assert.equal(b(hariIni, DS_W), 0, 'WIB: shift pagi belum mulai')
    assert.equal(b(hariIni, DS_T), 3, 'WITA: shift pagi sudah mulai menurut jam setempat')
    assert.equal(b(kemarin, DS_W), 3, 'hari kemarin selalu dihitung penuh')
    assert.equal(b(kemarin, DS_T), 3)
  } finally {
    await q(`update pengaturan_kehadiran set mulai_pagi = $1, mulai_tengah = $2, mulai_siang = $3 where id = 1`, [lama.mulai_pagi, lama.mulai_tengah, lama.mulai_siang])
  }
})

test('penutupan hari: pukul 22.00 menurut jam setempat tiap DS (siang_jatuh_tempo hari ini)', async (t) => {
  if ((await wibMenit()) >= 23 * 60) return t.skip('pukul 23.00-24.00 WIB: tanggal WITA sudah berganti')
  const hariIni = await tgl(0)
  const f = await sebagai('super@test.local', () => q(`select ds_id, siang_jatuh_tempo from laporan_fulfillment($1::date, $1::date)`, [hariIni]))
  for (const [dsId, zona] of [[DS_W, 'WIB'], [DS_T, 'WITA']]) {
    const harapan = (await q(`select (sekarang_zona($1)::time >= time '22:00') as x`, [zona]))[0].x
    assert.equal(f.find((x) => x.ds_id === dsId).siang_jatuh_tempo, harapan, zona)
  }
})
