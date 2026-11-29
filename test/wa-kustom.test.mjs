// Uji pesan WhatsApp kustom (migrasi 0091): batasan tabel, variabel {tanggal} dan {hari}, jadwal jatuh tempo, dan fungsi tertutup dari API. Database PGlite.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const q = async (sql, p) => (await db.query(sql, p)).rows
const GRUP = '120363111111111111@g.us'
const TEKS = '*Reminder – Rider Shift Readiness | Shift 2* 🚀\n[ {tanggal} ]\n\nHi Team Arcon!\nHari ini {hari}.'
const sisip = (o = {}) => {
  const v = { nama: 'Reminder Shift 2', jenis: 'kustom', jam: '12:00', hari: '{7}', grup: `{${GRUP}}`, teks: TEKS, aktif: true, ...o }
  return q('insert into pesan_wa (nama, jenis, jam, hari, grup, teks, aktif) values ($1, $2, $3, $4::int[], $5::text[], $6, $7) returning id', [v.nama, v.jenis, v.jam, v.hari, v.grup, v.teks, v.aktif])
}

before(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin; create schema auth;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    grant execute on function auth.jwt() to anon, authenticated;`)
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
})
after(() => db.close())

test('pesan kustom wajib punya teks dan grup; teks hanya untuk pesan kustom', async () => {
  await sisip() // sah
  await assert.rejects(sisip({ teks: '   ' }), /check constraint/i) // teks kosong
  await assert.rejects(sisip({ grup: '{}' }), /check constraint/i) // tanpa grup tujuan
  await assert.rejects(sisip({ teks: 'x'.repeat(2001) }), /check constraint/i) // lebih dari 2.000 karakter
  await assert.rejects(q("insert into pesan_wa (nama, jenis, shift, jam, teks) values ('Lain', 'fulfillment_shift', 'pagi', '09:00', 'teks nyasar')"), /check constraint/i)
  await assert.rejects(q("insert into pesan_wa (nama, jenis, jam, teks, grup) values ('Lain', 'kustom', '09:00', 'x', '{}')"), /check constraint/i)
  // jenis bawaan tetap sah tanpa teks
  await q("insert into pesan_wa (nama, jenis, shift, jam) values ('Biasa', 'fulfillment_shift', 'pagi', '09:00')")
})

test('variabel {tanggal} dan {hari} diganti; teks lain apa adanya; keluarannya satu baris tanpa DS', async () => {
  const [{ id }] = await sisip({ nama: 'Uji variabel' })
  const [r] = await q("select * from laporan_kustom_wa($1, '2026-11-29')", [id])
  assert.equal(r.group_wa_id, GRUP)
  assert.deepEqual(r.ds_ids, [])
  assert.deepEqual(r.ds_namas, ['Pesan kustom'])
  assert.ok(r.pesan.includes('[ 29 November 2026 ]'))
  assert.ok(r.pesan.includes('Hari ini Minggu.'))
  assert.ok(r.pesan.startsWith('*Reminder – Rider Shift Readiness | Shift 2* 🚀'))
  const [s] = await q("select pesan from laporan_kustom_wa($1, '2026-01-05')", [id])
  assert.ok(s.pesan.includes('[ 5 Januari 2026 ]') && s.pesan.includes('Hari ini Senin.'))
  const [b] = await q("select id from pesan_wa where nama = 'Biasa'")
  await assert.rejects(q("select * from laporan_kustom_wa($1, '2026-11-29')", [b.id]), /Pesan kustom tidak ditemukan/) // bukan pesan kustom
})

test('pesan kustom jatuh tempo pada hari dan jam yang diatur, sesuai saklar utama dan hidup/mati', async () => {
  const [{ id }] = await sisip({ nama: 'Uji jadwal', jam: '12:00', hari: '{7}' }) // Minggu jam 12:00
  const jatuh = async (waktu) => (await q('select id from pesan_wa_jatuh_tempo($1::timestamptz)', [waktu])).map((r) => r.id)
  assert.ok((await jatuh('2026-11-29 12:03:00+07')).includes(id)) // Minggu 12:03 WIB: dalam jendela
  assert.ok(!(await jatuh('2026-11-29 11:50:00+07')).includes(id)) // belum waktunya
  assert.ok(!(await jatuh('2026-11-29 12:40:00+07')).includes(id)) // jendela sudah lewat
  assert.ok(!(await jatuh('2026-11-30 12:03:00+07')).includes(id)) // Senin: bukan hari kirim
  await db.exec(`update pesan_wa set aktif = false where id = '${id}'`)
  assert.ok(!(await jatuh('2026-11-29 12:03:00+07')).includes(id)) // dimatikan
  await db.exec(`update pesan_wa set aktif = true where id = '${id}'; update pengaturan_wa set aktif = false where id = 1`)
  assert.ok(!(await jatuh('2026-11-29 12:03:00+07')).includes(id)) // saklar utama mati
  await db.exec('update pengaturan_wa set aktif = true where id = 1')
})

test('laporan_kustom_wa tidak terbuka untuk pengguna login maupun anon', async () => {
  const [{ id }] = await sisip({ nama: 'Uji akses' })
  for (const peran of ['authenticated', 'anon']) {
    await db.exec(`reset role; set role ${peran}`)
    await assert.rejects(q("select * from laporan_kustom_wa($1, '2026-11-29')", [id]), /permission denied/i)
  }
  await db.exec('reset role')
  await db.exec('set role service_role')
  assert.equal((await q("select * from laporan_kustom_wa($1, '2026-11-29')", [id])).length, 1) // jalur kirim-laporan
  await db.exec('reset role')
})
