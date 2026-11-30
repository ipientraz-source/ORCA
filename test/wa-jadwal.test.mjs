// Kirim manual tidak boleh membatalkan pesan otomatis: catatan terkirim sebelum jam jadwal tidak dihitung sebagai "sudah terkirim", dan pengiriman
// terjadwal menggantikannya tanpa melanggar kunci unik log_wa. Helper sejakJadwal diuji langsung; pola kueri yang sama dengan fungsi kirim-laporan
// (kirimPesan dan kirimBaris) dijalankan di PGlite terhadap skema asli.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const q = async (sql, p) => (await db.query(sql, p)).rows
const DS = '00000000-0000-0000-0000-0000000000d1'
const TGL = '2026-11-30'

before(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin; create schema auth;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    grant execute on function auth.jwt() to anon, authenticated;`)
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
  await db.exec(`insert into ds (id, nama, kuota_pagi, kuota_siang, group_wa_id) values ('${DS}', 'Galaxy', 2, 1, '120363000@g.us')`)
})
after(() => db.close())

test('sejakJadwal: tanggal dan jam jadi waktu WIB; masukan tak valid = tanpa batas', async () => {
  const { sejakJadwal } = await import('../supabase/functions/kirim-laporan/jadwal.ts')
  assert.equal(sejakJadwal('2026-11-30', '18:00'), '2026-11-30T18:00:00+07:00')
  assert.equal(sejakJadwal('2026-11-30', '04:30:00'), '2026-11-30T04:30:00+07:00') // kolom time dari database
  assert.equal(sejakJadwal('2026-11-30', null), undefined)
  assert.equal(sejakJadwal('30-11-2026', '18:00'), undefined)
})

test('kirim manual 15:36 tidak membatalkan jadwal 18:00; jadwal menggantikan catatan manual, tick berikutnya dilewati', async () => {
  const { sejakJadwal } = await import('../supabase/functions/kirim-laporan/jadwal.ts')
  const [{ id }] = await q("insert into pesan_wa (nama, jenis, jam, hari, cakupan, sumber) values ('Last Update', 'fulfillment_hari', '18:00', '{1,2,3,4,5,6,7}', 'semua', 'bo') returning id")
  const sejak = sejakJadwal(TGL, '18:00')
  // kirim manual ("Kirim sekarang") pukul 15:36 WIB
  await q(`insert into log_wa (tanggal, ds_id, sesi, pesan_id, status, waktu) values ($1, $2, 'laporan_hari', $3, 'terkirim', '${TGL}T15:36:52+07:00')`, [TGL, DS, id])

  // pengecekan di kirimPesan: hanya catatan sejak jam jadwal yang dihitung
  const sudah = async () => (await q("select count(*)::int n from log_wa where pesan_id = $1 and tanggal = $2 and status = 'terkirim' and waktu >= $3", [id, TGL, sejak]))[0].n
  assert.equal(await sudah(), 0) // sebelum perbaikan: 1 (catatan manual ikut dihitung) sehingga jadwal 18:00 dilewati

  // pengiriman terjadwal berhasil: catatan yang lebih awal diganti (kunci unik satu terkirim per DS per pesan per hari), lalu dicatat
  await q("delete from log_wa where tanggal = $1 and status = 'terkirim' and ds_id = $2 and pesan_id = $3 and waktu < $4", [TGL, DS, id, sejak])
  await q(`insert into log_wa (tanggal, ds_id, sesi, pesan_id, status, waktu) values ($1, $2, 'laporan_hari', $3, 'terkirim', '${TGL}T18:00:05+07:00')`, [TGL, DS, id])
  assert.equal((await q('select count(*)::int n from log_wa where pesan_id = $1', [id]))[0].n, 1)

  // tick 5 menit berikutnya: sudah terkirim sejak jam jadwal, dilewati (tidak terkirim dua kali)
  assert.equal(await sudah(), 1)
})

test('kunci unik menolak sisipan terkirim kedua (alasan catatan manual lama harus diganti sebelum mencatat yang terjadwal)', async () => {
  const [{ id }] = await q("insert into pesan_wa (nama, jenis, jam, hari, cakupan, sumber) values ('Dua', 'fulfillment_hari', '18:00', '{1}', 'semua', 'bo') returning id")
  await q(`insert into log_wa (tanggal, ds_id, sesi, pesan_id, status, waktu) values ($1, $2, 'laporan_hari', $3, 'terkirim', '${TGL}T15:36:52+07:00')`, [TGL, DS, id])
  await assert.rejects(q(`insert into log_wa (tanggal, ds_id, sesi, pesan_id, status, waktu) values ($1, $2, 'laporan_hari', $3, 'terkirim', '${TGL}T18:00:05+07:00')`, [TGL, DS, id]), /unique|duplicate/i)
})
