// Uji migrasi 0097: menu Attendance di akun klien. Ringkasan per toko per shift sama dengan aktual_bo, daftar clock-in per rider hanya kode mitra,
// dan isolasi (klien lain, akun nonaktif, Captain, anon tidak melihat apa pun; Arcon hanya DS yang dipegang). Data sintetis di PGlite.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const S = 'super@test.local', CG = 'cap-a@test.local', AA = 'arcon-a@test.local'
const KL1 = 'klien1@test.local', KL2 = 'klien2@test.local', KOFF = 'off@test.local'
const K1 = id(901), K2 = id(902)
const DS_A = id(101), DS_B = id(102), DS_C = id(103)
const q = async (sql, p) => (await db.query(sql, p)).rows
async function as(email, fn) {
  const claims = JSON.stringify(email ? { email } : {})
  await db.exec(`reset role; select set_config('request.jwt.claims', '${claims}', false); set role ${email ? 'authenticated' : 'anon'}`)
  try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
const num = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v instanceof Date ? v.toISOString().slice(0, 10) : v])))
const D = (n) => `(today_wib() - ${n})`
const panggil = (email, fn, args) => as(email, async () => num(await q(`select * from ${fn}(${args})`)))
const daftar = (email, klien, { ds = 'null', shift = 'null', status = 'null', cari = 'null', limit = 50, offset = 0 } = {}) =>
  panggil(email, 'kehadiran_klien_daftar', `'${klien}', ${D(1)}, ${D(1)}, ${ds}, ${shift}, ${status}, ${cari}, ${limit}, ${offset}`)
const ring = (email, klien, ds = 'null') => panggil(email, 'kehadiran_klien_ringkasan', `'${klien}', ${D(1)}, ${D(1)}, ${ds}`)
const kodeSemua = (rows) => rows.map((r) => r.kode_mtr).sort()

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
      ('${DS_A}', 'DS A', 2, 2, '${K1}', 'T001'), ('${DS_B}', 'DS B', 1, 1, '${K1}', 'T002'), ('${DS_C}', 'DS C', 4, 4, '${K2}', 'T001');
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${id(1)}', null, 'Super', null, 'super_admin', '${S}', 'aktif'),
      ('${id(10)}', 'MTR-CA', 'Captain A', '${DS_A}', 'captain', '${CG}', 'aktif'),
      ('${id(30)}', null, 'Arcon A', null, 'arcon', '${AA}', 'aktif'),
      ('${id(40)}', 'M1', 'Rider Satu Rahasia', '${DS_A}', 'rider', null, 'aktif');
    update ds set captain_id = '${id(10)}', arcon_id = '${id(30)}' where id = '${DS_A}';
    insert into riders (nama, email, peran, klien_id, status) values
      ('Tim Satu', '${KL1}', 'klien', '${K1}', 'aktif'), ('Tim Dua', '${KL2}', 'klien', '${K2}', 'aktif'), ('Tim Off', '${KOFF}', 'klien', '${K1}', 'nonaktif');
    -- DS A: M1 06:01 tepat (pagi), M2 06:30 telat (pagi), M3 15:00 telat (siang), M4 06:00 hanya 1 jam (singkat). DS B: M5 14:00 tepat (siang). DS C milik klien lain.
    insert into kehadiran_bo (hub, ds_id, kode_mtr, tanggal, masuk_lokal, zona, masuk_wib, keluar_wib) values
      ('hub-a', '${DS_A}', 'M1', ${D(1)}, '06:01', 'WIB', (${D(1)})::timestamp + time '06:01', (${D(1)})::timestamp + time '14:00'),
      ('hub-a', '${DS_A}', 'M2', ${D(1)}, '06:30', 'WIB', (${D(1)})::timestamp + time '06:30', (${D(1)})::timestamp + time '14:30'),
      ('hub-a', '${DS_A}', 'M3', ${D(1)}, '15:00', 'WIB', (${D(1)})::timestamp + time '15:00', (${D(1)})::timestamp + time '21:00'),
      ('hub-a', '${DS_A}', 'M4', ${D(1)}, '06:00', 'WIB', (${D(1)})::timestamp + time '06:00', (${D(1)})::timestamp + time '07:00'),
      ('hub-b', '${DS_B}', 'M5', ${D(1)}, '14:00', 'WIB', (${D(1)})::timestamp + time '14:00', null),
      ('hub-c', '${DS_C}', 'M9', ${D(1)}, '06:00', 'WIB', (${D(1)})::timestamp + time '06:00', null);`)
})
after(() => db.close())

test('daftar clock-in klien: hanya toko miliknya, kode mitra saja (tanpa nama), shift dari jam masuk, tepat waktu dan penanda kurang dari 3 jam', async () => {
  const r = await daftar(KL1, K1)
  assert.deepEqual(kodeSemua(r), ['M1', 'M2', 'M3', 'M4', 'M5']) // M9 milik klien lain tidak ikut
  assert.ok(r.every((x) => x.total === 5))
  assert.deepEqual(Object.keys(r[0]).sort(), ['ds_id', 'ds_nama', 'keluar_lokal', 'kode_mtr', 'masuk_lokal', 'shift', 'singkat', 'tanggal', 'tepat', 'total', 'zona'])
  assert.ok(!JSON.stringify(r).includes('Rahasia')) // nama rider tidak bocor
  const per = Object.fromEntries(r.map((x) => [x.kode_mtr, x]))
  assert.deepEqual([per.M1.shift, per.M1.tepat, per.M1.singkat], ['pagi', true, false])
  assert.deepEqual([per.M2.shift, per.M2.tepat], ['pagi', false])
  assert.deepEqual([per.M3.shift, per.M3.tepat], ['siang', false])
  assert.equal(per.M4.singkat, true)
  assert.deepEqual([per.M5.shift, per.M5.tepat, per.M5.keluar_lokal], ['siang', true, null])
})

test('daftar clock-in: penyaring shift, status, kode mitra, toko, dan halaman (total = jumlah yang lolos saring)', async () => {
  assert.deepEqual(kodeSemua(await daftar(KL1, K1, { shift: `'pagi'` })), ['M1', 'M2', 'M4'])
  assert.deepEqual(kodeSemua(await daftar(KL1, K1, { status: `'tepat'` })), ['M1', 'M4', 'M5'])
  assert.deepEqual(kodeSemua(await daftar(KL1, K1, { status: `'telat'` })), ['M2', 'M3'])
  assert.deepEqual(kodeSemua(await daftar(KL1, K1, { cari: `'m2'` })), ['M2'])
  assert.deepEqual(await daftar(KL1, K1, { cari: `'%'` }), []) // % dibaca apa adanya, bukan semua
  assert.deepEqual(kodeSemua(await daftar(KL1, K1, { ds: `array['${DS_B}']::uuid[]` })), ['M5'])
  const h1 = await daftar(KL1, K1, { limit: 2, offset: 0 }), h2 = await daftar(KL1, K1, { limit: 2, offset: 2 }), h3 = await daftar(KL1, K1, { limit: 2, offset: 4 })
  assert.deepEqual([h1.length, h2.length, h3.length, h1[0].total], [2, 2, 1, 5])
  assert.equal(new Set([...h1, ...h2, ...h3].map((x) => x.kode_mtr)).size, 5) // halaman tidak tumpang tindih
})

test('ringkasan klien: angka budget per toko per shift sama dengan aktual_bo, tanpa kolom internal', async () => {
  const r = await ring(KL1, K1)
  const oracle = num(await as(S, () => q(`select tanggal, ds_id, kebutuhan, terpenuhi, hadir, tepat, b_pagi, h_pagi, t_pagi, b_tengah, h_tengah, t_tengah, b_siang, h_siang, t_siang
    from aktual_bo(${D(1)}, ${D(1)}) where ds_id = any(array['${DS_A}', '${DS_B}']::uuid[]) order by ds_nama`)))
  assert.deepEqual(r.map(({ ds_nama, ...x }) => x).sort((a, b) => a.ds_id.localeCompare(b.ds_id)), oracle.sort((a, b) => a.ds_id.localeCompare(b.ds_id)))
  assert.deepEqual(r.map((x) => x.ds_nama).sort(), ['DS A', 'DS B'])
  assert.deepEqual(Object.keys(r[0]).sort(), ['b_pagi', 'b_siang', 'b_tengah', 'ds_id', 'ds_nama', 'h_pagi', 'h_siang', 'h_tengah', 'hadir', 'kebutuhan', 't_pagi', 't_siang', 't_tengah', 'tanggal', 'tepat', 'terpenuhi'])
  const a = r.find((x) => x.ds_nama === 'DS A')
  assert.deepEqual([a.b_pagi, a.h_pagi, a.t_pagi, a.b_siang, a.h_siang, a.t_siang], [2, 2, 1, 2, 1, 0]) // M4 (1 jam) tidak dihitung masuk
  assert.deepEqual((await ring(KL1, K1, `array['${DS_B}']::uuid[]`)).map((x) => x.ds_nama), ['DS B'])
})

test('isolasi: klien lain, akun nonaktif, Captain, dan anon kosong atau ditolak; Arcon hanya DS yang dipegang', async () => {
  for (const [e, k] of [[KL2, K1], [KL1, K2], [KOFF, K1], [CG, K1]]) {
    assert.deepEqual(await daftar(e, k), [], `${e} -> ${k} daftar`)
    assert.deepEqual(await ring(e, k), [], `${e} -> ${k} ringkasan`)
  }
  assert.deepEqual(await daftar(KL1, K1, { ds: `array['${DS_C}']::uuid[]` }), []) // toko klien lain lewat p_ds
  assert.deepEqual(await ring(KL1, K1, `array['${DS_C}']::uuid[]`), [])
  assert.deepEqual(kodeSemua(await daftar(KL2, K2)), ['M9'])
  assert.deepEqual(kodeSemua(await daftar(AA, K1)), ['M1', 'M2', 'M3', 'M4']) // Arcon A hanya DS A
  assert.deepEqual((await ring(AA, K1)).map((x) => x.ds_nama), ['DS A'])
  await assert.rejects(panggil(null, 'kehadiran_klien_daftar', `'${K1}', ${D(1)}, ${D(1)}`), /permission denied/)
  await assert.rejects(panggil(null, 'kehadiran_klien_ringkasan', `'${K1}', ${D(1)}, ${D(1)}`), /permission denied/)
  assert.equal((await as(KL1, () => q('select count(*)::int as n from kehadiran_bo')))[0].n, 0) // tabelnya tetap tertutup
})
