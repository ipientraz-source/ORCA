// Uji migrasi 0096: sinkron BO menimpa data lama. Clock-in yang jam masuknya dikoreksi di BO tidak menumpuk, dan pangkas_kehadiran_bo punya pengaman
// (hanya sumber api, tanggal pertama tidak disentuh, kunci kosong, terlalu banyak, hanya Super-admin). Database PGlite.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const q = async (sql, p) => (await db.query(sql, p)).rows
const HUB = 'Dark Store Alfagift - Hayam Wuruk - Denpasar'
const D0 = '2026-12-01', D1 = '2026-12-02', D2 = '2026-12-03'
const sebagai = async (email, fn) => {
  await db.exec(`reset role; select set_config('request.jwt.claims', '{"email":"${email}"}', false); set role authenticated`)
  try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
const sebagaiSuper = (fn) => sebagai('super@test.local', fn)
// jam WIB hh:mm pada tanggal t sebagai instan UTC
const w = (t, hh, mm = 0) => new Date(Date.parse(t + 'T00:00:00Z') + ((hh - 7) * 60 + mm) * 60000).toISOString()
const baris = (kode, t, hh, mm = 0, sumber = 'api') => ({ hub: HUB, kode_mtr: kode, tanggal: t, masuk_lokal: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, zona: 'WIB', masuk_wib: w(t, hh, mm), keluar_wib: null, sumber })
const impor = (b) => sebagaiSuper(() => q(`select impor_kehadiran_bo($1::jsonb, '{}'::jsonb) as r`, [JSON.stringify(b)]))
const pangkas = (dari, sampai, kunci) => sebagaiSuper(() => q(`select pangkas_kehadiran_bo($1, $2, $3::jsonb) as r`, [dari, sampai, JSON.stringify(kunci)])).then((x) => x[0].r)
const kunci = (rows) => rows.map((r) => ({ hub: r.hub, kode_mtr: r.kode_mtr, masuk_wib: r.masuk_wib }))
const jam = async (t, kodeMtr) => (await q(`select to_char(masuk_lokal, 'HH24:MI') as j from kehadiran_bo where tanggal = $1 and kode_mtr = $2 order by masuk_lokal`, [t, kodeMtr])).map((r) => r.j)
const kosongkan = () => db.exec('truncate kehadiran_bo')
const jumlah = async () => (await q('select count(*)::int as n from kehadiran_bo'))[0].n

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
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${id(1)}', null, 'Super', null, 'super_admin', 'super@test.local', 'aktif'),
      ('${id(2)}', null, 'Cap', null, 'captain', 'cap@test.local', 'aktif')`)
})
after(() => db.close())

test('BO mengoreksi jam masuk ke lebih awal (06:10 menjadi 06:00): baris lama dipangkas, hanya versi terbaru yang tinggal', async () => {
  await kosongkan()
  await impor([baris('MTR1', D1, 6, 10)])
  const baru = [baris('MTR1', D1, 6, 0)]
  await impor(baru) // impor saja: kini dobel
  assert.deepEqual(await jam(D1, 'MTR1'), ['06:00', '06:10'])
  assert.equal((await pangkas(D0, D2, kunci(baru))).dihapus, 1)
  assert.deepEqual(await jam(D1, 'MTR1'), ['06:00'])
  // koreksi tercatat di riwayat: jam lama, jam baru dari BO, dan kapan ditimpa
  const k = await sebagaiSuper(() => q(`select to_char(masuk_lokal_lama, 'HH24:MI') as lama, to_char(masuk_lokal_baru, 'HH24:MI') as baru, ditimpa_pada is not null as waktu from kehadiran_bo_koreksi where kode_mtr = 'MTR1'`))
  assert.deepEqual(k, [{ lama: '06:10', baru: '06:00', waktu: true }])
})

const pagi = (t) => sebagaiSuper(() => q('select * from aktual_bo($1, $1)', [t])).then((r) => r.reduce((s, x) => ({ hadir: s.hadir + x.h_pagi, tepat: s.tepat + x.t_pagi }), { hadir: 0, tepat: 0 }))

test('BO mengoreksi ke jam yang lebih lambat (05:50 menjadi 06:20): baris lama yang lebih awal tidak boleh menang', async () => {
  await kosongkan()
  await impor([baris('MTR2', D1, 5, 50)])
  const baru = [baris('MTR2', D1, 6, 20)]
  await impor(baru)
  assert.deepEqual(await pagi(D1), { hadir: 1, tepat: 1 }) // sebelum ditimpa: baris lama 05:50 menang, rider terbaca tepat waktu (salah)
  await pangkas(D0, D2, kunci(baru))
  assert.deepEqual(await jam(D1, 'MTR2'), ['06:20'])
  assert.deepEqual(await pagi(D1), { hadir: 1, tepat: 0 }) // tepat waktu mengikuti data terbaru BO: 06:20 = telat
})

test('riwayat koreksi: dapat dibaca Super-admin, tertutup untuk captain, dan tidak bisa ditulis atau diubah pengguna', async () => {
  assert.ok((await sebagaiSuper(() => q('select id from kehadiran_bo_koreksi'))).length >= 2)
  assert.equal((await sebagai('cap@test.local', () => q('select id from kehadiran_bo_koreksi'))).length, 0)
  await assert.rejects(sebagaiSuper(() => q(`insert into kehadiran_bo_koreksi (hub, kode_mtr, tanggal, zona, masuk_lokal_lama, masuk_wib_lama) values ('x', 'y', $1, 'WIB', '06:00', now())`, [D1])), /permission denied|row-level security/)
  // tanpa kebijakan tulis, ubah dan hapus tidak mengenai satu baris pun (hak tabel di PGlite diberi serentak oleh tes, jadi yang menjaga adalah kebijakan baris)
  assert.equal((await sebagaiSuper(() => q('update kehadiran_bo_koreksi set kode_mtr = kode_mtr returning id'))).length, 0)
  assert.equal((await sebagaiSuper(() => q('delete from kehadiran_bo_koreksi returning id'))).length, 0)
})

test('baris yang masih dikirim BO tidak disentuh, dan menjalankan pangkas dua kali hasilnya sama', async () => {
  await kosongkan()
  const bo = [baris('MTR3', D1, 6, 0), baris('MTR3', D1, 14, 0), baris('MTR4', D2, 6, 0)]
  await impor(bo)
  assert.equal((await pangkas(D0, D2, kunci(bo))).dihapus, 0)
  assert.equal((await pangkas(D0, D2, kunci(bo))).dihapus, 0)
  assert.equal(await jumlah(), 3)
})

test('pengaman: unggahan CSV dan tanggal pertama rentang tidak disentuh', async () => {
  await kosongkan()
  await impor([baris('MTR5', D1, 6, 5, 'csv'), baris('MTR6', D0, 6, 5), baris('MTR7', D1, 6, 5)])
  const hasil = await pangkas(D0, D2, kunci([baris('MTR8', D1, 6, 0)])) // BO tidak mengirim ketiganya
  assert.equal(hasil.dihapus, 1) // hanya MTR7 (api, bukan tanggal pertama)
  assert.deepEqual(await jam(D1, 'MTR5'), ['06:05']) // csv utuh
  assert.deepEqual(await jam(D0, 'MTR6'), ['06:05']) // tanggal pertama utuh
  assert.deepEqual(await jam(D1, 'MTR7'), [])
})

test('pengaman: tarikan kosong tidak menghapus apa pun', async () => {
  await kosongkan()
  await impor([baris('MTR9', D1, 6, 0)])
  assert.deepEqual(await pangkas(D0, D2, []), { dihapus: 0, dilewati: 'kosong' })
  assert.equal(await jumlah(), 1)
})

test('pengaman: bila yang akan dihapus lebih dari 25% (dan lebih dari 20 baris), tidak ada yang dihapus', async () => {
  await kosongkan()
  const semua = Array.from({ length: 60 }, (_, i) => baris('MTRB' + String(i).padStart(2, '0'), D1, 6, 0))
  await impor(semua)
  const hasil = await pangkas(D0, D2, kunci(semua.slice(0, 20))) // tarikan "lengkap" yang hanya membawa 20 dari 60 baris
  assert.deepEqual(hasil, { dihapus: 0, dilewati: 'terlalu_banyak', basi: 40, total: 60 })
  assert.equal(await jumlah(), 60)
  // di bawah batas (10 baris basi dari 60) tetap dihapus
  assert.equal((await pangkas(D0, D2, kunci(semua.slice(0, 50)))).dihapus, 10)
})

test('hak akses: hanya Super-admin atau service_role; captain ditolak, anon tidak bisa memanggil', async () => {
  await assert.rejects(sebagai('cap@test.local', () => q(`select pangkas_kehadiran_bo($1, $2, '[]'::jsonb)`, [D0, D2])), /Hanya Super-admin/)
  await db.exec('reset role; set role anon')
  try { await assert.rejects(q(`select pangkas_kehadiran_bo($1, $2, '[]'::jsonb)`, [D0, D2]), /permission denied/) } finally { await db.exec('reset role') }
})
