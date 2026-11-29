// Uji peran Arcon: atasan Captain yang memegang beberapa DS (RLS + RPC), di Postgres (PGlite).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const S = 'super@test.local', CG = 'cap-galaxy@test.local', AA = 'arcon-a@test.local', AB = 'arcon-b@test.local'
const GALAXY = id(101), ALSUT = id(102), GOWA = id(103)
const [R_CG, R_CA, R_CW, R_AA, R_AB, R_G, R_A, R_W] = [id(10), id(11), id(12), id(30), id(31), id(21), id(22), id(23)]

const q = async (sql, p) => (await db.query(sql, p)).rows
async function as(email, fn) {
  const claims = JSON.stringify(email ? { email } : {})
  await db.exec(`reset role; select set_config('request.jwt.claims', '${claims}', false); set role ${email ? 'authenticated' : 'anon'}`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`)
  }
}
const nama = async () => (await q('select nama from riders order by nama')).map((r) => r.nama)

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
    insert into ds (id, nama, kuota_pagi, kuota_siang) values ('${GALAXY}', 'Galaxy', 1, 1), ('${ALSUT}', 'Alam Sutera', 1, 1), ('${GOWA}', 'Gowa', 1, 1);
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${id(1)}', null, 'Super', null, 'super_admin', '${S}', 'aktif'),
      ('${R_CG}', 'MTR-CG', 'Captain Galaxy', '${GALAXY}', 'captain', '${CG}', 'aktif'),
      ('${R_CA}', 'MTR-CA', 'Captain Alsut', '${ALSUT}', 'captain', 'cap-alsut@test.local', 'aktif'),
      ('${R_CW}', 'MTR-CW', 'Captain Gowa', '${GOWA}', 'captain', 'cap-gowa@test.local', 'aktif'),
      ('${R_AA}', null, 'Arcon A', null, 'arcon', '${AA}', 'aktif'),
      ('${R_AB}', null, 'Arcon B', null, 'arcon', '${AB}', 'aktif'),
      ('${R_G}', 'MTR021', 'Rider Galaxy', '${GALAXY}', 'rider', null, 'aktif'),
      ('${R_A}', 'MTR022', 'Rider Alsut', '${ALSUT}', 'rider', null, 'aktif'),
      ('${R_W}', 'MTR023', 'Rider Gowa', '${GOWA}', 'rider', null, 'aktif'),
      ('${id(24)}', 'MTR024', 'Rider Bebas', null, 'rider', null, 'aktif');
    update ds set captain_id = '${R_CG}', arcon_id = '${R_AA}' where id = '${GALAXY}';
    update ds set captain_id = '${R_CA}', arcon_id = '${R_AA}' where id = '${ALSUT}';
    update ds set captain_id = '${R_CW}', arcon_id = '${R_AB}' where id = '${GOWA}';
    insert into jadwal (tanggal, rider_id, shift, ds_id) values
      (today_wib(), '${R_G}', 'pagi', '${GALAXY}'), (today_wib(), '${R_A}', 'pagi', '${ALSUT}'), (today_wib(), '${R_W}', 'pagi', '${GOWA}');
    insert into actual_harian (tanggal, rider_id, ds_id, status) values
      (today_wib(), '${R_G}', '${GALAXY}', 'hadir'), (today_wib(), '${R_A}', '${ALSUT}', 'hadir'), (today_wib(), '${R_W}', '${GOWA}', 'hadir');`)
})
after(() => db.close())

test('Arcon A memegang 2 DS: melihat Galaxy + Alam Sutera, TIDAK melihat Gowa', async () => {
  await as(AA, async () => {
    assert.deepEqual(await nama(), ['Arcon A', 'Captain Alsut', 'Captain Galaxy', 'Rider Alsut', 'Rider Galaxy'])
    assert.equal((await q('select * from jadwal')).length, 2)
    assert.equal((await q('select * from actual_harian')).length, 2)
    assert.equal((await q('select * from jadwal where ds_id = $1', [GOWA])).length, 0)
    const lap = await q('select ds_nama from laporan_ds(today_wib(), today_wib())')
    assert.deepEqual(lap.map((x) => x.ds_nama), ['Alam Sutera', 'Galaxy'])
    assert.equal((await q('select * from laporan_rider(today_wib(), today_wib())')).length, 2)
  })
})

test('Arcon B memegang 1 DS: hanya Gowa. Captain tetap hanya DS-nya sendiri', async () => {
  await as(AB, async () => {
    assert.deepEqual(await nama(), ['Arcon B', 'Captain Gowa', 'Rider Gowa'])
    assert.deepEqual((await q('select ds_nama from laporan_ds(today_wib(), today_wib())')).map((x) => x.ds_nama), ['Gowa'])
  })
  await as(CG, async () => {
    assert.deepEqual(await nama(), ['Captain Galaxy', 'Rider Galaxy']) // tidak ikut melihat Alsut walau satu Arcon
  })
})

test('Status Arcon dan Captain hanya bisa diubah Super-admin; Captain tetap bisa mengubah status rider DS-nya', async () => {
  const ubah = (rid, st) => q('update riders set status = $2 where id = $1 returning id', [rid, st])
  await as(CG, async () => {
    await assert.rejects(ubah(R_CG, 'nonaktif'), /Hanya Super-admin yang boleh mengubah status Arcon dan Captain/) // dirinya sendiri
    assert.equal((await ubah(R_G, 'nonaktif')).length, 1) // rider DS-nya: boleh
    assert.equal((await ubah(R_G, 'aktif')).length, 1)
    assert.equal((await ubah(R_CA, 'nonaktif')).length, 0) // Captain DS lain: tak terlihat, tak terubah
  })
  await as(AA, async () => {
    await assert.rejects(ubah(R_CG, 'nonaktif'), /Hanya Super-admin yang boleh mengubah status Arcon dan Captain/) // Captain di DS yang dipegang: tetap hanya Super-admin
    assert.equal((await ubah(R_G, 'nonaktif')).length, 1) // rider di DS yang dipegang: boleh dinonaktifkan Arcon (mis. sudah tidak jalan)
    assert.equal((await ubah(R_G, 'aktif')).length, 1) // dan diaktifkan lagi
    assert.equal((await ubah(R_W, 'nonaktif')).length, 0) // rider di DS yang tidak dipegang: tak terlihat, tak terubah
    await assert.rejects(q("update riders set nama = 'x' where id = $1", [R_G]), /hanya boleh mengubah status rider/) // data lain tetap tidak boleh
  })
  await as(S, async () => {
    assert.equal((await ubah(R_CG, 'nonaktif')).length, 1)
    assert.equal((await ubah(R_CG, 'aktif')).length, 1)
    assert.equal((await ubah(R_AB, 'nonaktif')).length, 1)
    assert.equal((await ubah(R_AB, 'aktif')).length, 1)
  })
  assert.equal((await q("select count(*)::int n from riders where status = 'nonaktif'"))[0].n, 0)
})

test('Daftar jadwal semua DS: Super-admin melihat semua, Arcon hanya DS yang dipegang, Captain/rider/anon ditolak', async () => {
  const daftar = () => q("select ds_nama, rider, shift, libur_kunci from ringkasan_jadwal(today_wib() - 7, today_wib() + 7) order by ds_nama")
  await as(S, async () => {
    const r = await daftar()
    assert.deepEqual(r.map((x) => x.ds_nama), ['Alam Sutera', 'Galaxy', 'Gowa'])
    assert.deepEqual(r.map((x) => [x.rider, x.shift, x.libur_kunci]), [[1, 1, 0], [1, 1, 0], [1, 1, 0]])
  })
  await as(AA, async () => assert.deepEqual((await daftar()).map((x) => x.ds_nama), ['Alam Sutera', 'Galaxy'])) // Gowa bukan miliknya
  await as(AB, async () => assert.deepEqual((await daftar()).map((x) => x.ds_nama), ['Gowa']))
  await as(CG, async () => {
    await assert.rejects(daftar(), /Hanya Super-admin dan Arcon/)
    const j = await q('select distinct ds_id from jadwal') // Captain hanya membaca jadwal DS yang dia pegang
    assert.deepEqual(j.map((x) => x.ds_id), [GALAXY])
  })
  await as(null, async () => await assert.rejects(daftar(), /permission denied|Hanya Super-admin dan Arcon/))
  await as(S, async () => await assert.rejects(q('select * from ringkasan_jadwal(today_wib(), today_wib() - 1)'), /Rentang tanggal tidak valid/))
})

test('Arcon tidak bisa menyusun jadwal DS lain, tarik rider, atau menulis langsung ke tabel (absensi harian lewat RPC boleh, lihat tes 0053)', async () => {
  await as(AA, async () => {
    await assert.rejects(q('select simpan_jadwal($1::uuid, today_wib(), today_wib(), $2::jsonb)', [GOWA, '[]']), /Arcon yang memegangnya/) // DS yang tidak dipegang
    await assert.rejects(q('select tarik_rider($1::uuid)', [id(24)]), /Hanya Captain/)
    await assert.rejects(q("insert into actual_harian (tanggal, rider_id, ds_id, status) values (today_wib(), $1, $2, 'alpha')", [R_G, GALAXY]), /row-level security/)
    await assert.rejects(q("update riders set ds_id = null where id = $1", [R_G]), /hanya boleh mengubah status rider/) // memindahkan rider tetap bukan hak Arcon
    await assert.rejects(q("update ds set nama = 'X' where id = $1", [GALAXY]), /hanya boleh mengubah kebutuhan rider/) // nama DS tetap bukan hak Arcon
    await assert.rejects(q("select pilih_arcon($1::uuid, $2::uuid)", [GOWA, R_AA]), /Hanya Super-admin/)
    await assert.rejects(q('select lepas_arcon($1::uuid)', [GALAXY]), /Hanya Super-admin/)
  })
})

test('Arcon bisa mengunci absensi mingguan DS yang dipegang, bukan DS lain', async () => {
  const d = (await q(`select (date_trunc('week', today_wib()) - interval '7 days')::date::text w`))[0]
  await as(CG, () => q("select catat_actual($1::date, $2::uuid, 'hadir')", [d.w, R_G])) // Captain mengisi minggu lalu
  await as(AA, async () => {
    await assert.rejects(q('select kunci_periode($1::uuid, $2::date)', [GOWA, d.w]), /Tidak berwenang/)
    await q('select kunci_periode($1::uuid, $2::date)', [GALAXY, d.w])
    await q('select kunci_periode($1::uuid, $2::date)', [ALSUT, d.w]) // DS kedua milik Arcon yang sama
  })
  await as(CG, async () => {
    await assert.rejects(q("select catat_actual($1::date, $2::uuid, 'alpha', null, null, true, 0, true)", [d.w, R_G]), /sudah dikunci/)
  })
})

test('Super-admin bisa menyusun jadwal DS mana pun (tercatat di log); Arcon hanya DS yang dipegang; Captain DS lain tetap tidak bisa', async () => {
  const tgl = (await q('select today_wib()::text t'))[0].t
  const baris = JSON.stringify([{ tanggal: tgl, rider_id: R_G, shift: 'siang' }])
  await as(S, async () => {
    const n = await q('select simpan_jadwal($1::uuid, today_wib(), today_wib(), $2::jsonb) n', [GALAXY, baris])
    assert.equal(n[0].n, 1)
    assert.equal((await q('select shift from jadwal where rider_id = $1 and tanggal = $2', [R_G, tgl]))[0].shift, 'siang')
    // DS lain juga boleh, dan jejaknya atas nama Super-admin
    await q('select simpan_jadwal($1::uuid, today_wib(), today_wib(), $2::jsonb)', [GOWA, JSON.stringify([{ tanggal: tgl, rider_id: R_W, shift: 'siang' }])])
    const log = await q("select captain_id, detail from log_aktivitas where aksi = 'ubah jadwal' and captain_id = $1", [id(1)])
    assert.equal(log.length, 2)
    assert.match(log[0].detail, /Galaxy|Gowa/)
    // validasi tetap berlaku: rider DS lain ditolak
    await assert.rejects(q('select simpan_jadwal($1::uuid, today_wib(), today_wib(), $2::jsonb)', [GALAXY, JSON.stringify([{ tanggal: tgl, rider_id: R_W, shift: 'pagi' }])]), /bukan anggota DS/)
  })
  await as(AA, async () => {
    assert.equal((await q('select simpan_jadwal($1::uuid, today_wib(), today_wib(), $2::jsonb) n', [GALAXY, baris]))[0].n, 1) // Arcon boleh menyusun jadwal DS yang dipegang
    await assert.rejects(q('select simpan_jadwal($1::uuid, today_wib(), today_wib(), $2::jsonb)', [GOWA, JSON.stringify([{ tanggal: tgl, rider_id: R_W, shift: 'pagi' }])]), /Arcon yang memegangnya/) // bukan DS lain
  })
  await as(AB, async () => {
    await assert.rejects(q('select simpan_jadwal($1::uuid, today_wib(), today_wib(), $2::jsonb)', [GALAXY, baris]), /Arcon yang memegangnya/) // Arcon DS lain
  })
  await as(CG, async () => {
    await assert.rejects(q('select simpan_jadwal($1::uuid, today_wib(), today_wib(), $2::jsonb)', [GOWA, JSON.stringify([{ tanggal: tgl, rider_id: R_W, shift: 'pagi' }])]), /Arcon yang memegangnya/)
    await q('select simpan_jadwal($1::uuid, today_wib(), today_wib(), $2::jsonb)', [GALAXY, baris]) // DS sendiri tetap boleh
  })
})

test('Super-admin akses penuh absensi: isi, koreksi, hapus di DS mana pun; kunci tetap menolak sampai dibuka Super-admin', async () => {
  const w = (await q(`select (date_trunc('week', today_wib()) - interval '7 days')::date::text w`))[0].w
  await as(S, async () => {
    await q("select catat_actual($1::date, $2::uuid, 'alpha', null, 'dadakan', true, 0, true)", [w, R_W]) // rider Gowa, tanpa jadi Captain Gowa
    const a = (await q('select ds_id, diinput_oleh, status from actual_harian where rider_id = $1 and tanggal = $2', [R_W, w]))[0]
    assert.deepEqual([a.ds_id, a.diinput_oleh, a.status], [GOWA, id(1), 'alpha']) // DS diturunkan dari rider; jejak atas nama Super-admin
    await q("select catat_actual($1::date, $2::uuid, 'hadir')", [w, R_W]) // koreksi
    assert.equal((await q('select status from actual_harian where rider_id = $1 and tanggal = $2', [R_W, w]))[0].status, 'hadir')
    await assert.rejects(q("select catat_actual(today_wib(), $1::uuid, 'hadir')", [id(24)]), /belum punya DS/) // rider tanpa DS: pesan jelas
    // kunci periode tetap berlaku untuk siapa pun, termasuk Super-admin
    await q('select kunci_periode($1::uuid, $2::date)', [GOWA, w])
    await assert.rejects(q("select catat_actual($1::date, $2::uuid, 'alpha', null, null, true, 0, true)", [w, R_W]), /sudah dikunci/)
    // Super-admin membuka kunci → koreksi boleh lagi, dan pembukaan tercatat
    await q('select buka_kunci($1::uuid, $2::date)', [GOWA, w])
    await assert.rejects(q('select buka_kunci($1::uuid, $2::date)', [GOWA, w]), /tidak sedang dikunci/)
    await q("select catat_actual($1::date, $2::uuid, 'izin', null, 'ke dokter', false, 0, true)", [w, R_W])
    const b = (await q('select status, periode_terkunci from actual_harian where rider_id = $1 and tanggal = $2', [R_W, w]))[0]
    assert.deepEqual([b.status, b.periode_terkunci], ['izin', false])
    await q('select hapus_actual($1::date, $2::uuid)', [w, R_W])
    assert.equal((await q('select * from actual_harian where rider_id = $1 and tanggal = $2', [R_W, w])).length, 0)
    assert.equal((await q("select * from log_aktivitas where aksi = 'buka kunci' and captain_id = $1", [id(1)])).length, 1)
  })
  await as(AA, async () => {
    await assert.rejects(q('select buka_kunci($1::uuid, $2::date)', [GALAXY, w]), /Hanya Super-admin/) // Arcon boleh mengunci, bukan membuka
    await assert.rejects(q("select catat_actual($1::date, $2::uuid, 'hadir')", [w, R_W]), /bukan anggota DS yang Anda pegang/) // DS yang tidak dipegang
    await assert.rejects(q('select hapus_actual($1::date, $2::uuid)', [w, R_W]), /bukan anggota DS yang Anda pegang/)
  })
  await as(CG, async () => {
    await assert.rejects(q('select buka_kunci($1::uuid, $2::date)', [GALAXY, w]), /Hanya Super-admin/)
    await assert.rejects(q("select catat_actual($1::date, $2::uuid, 'hadir')", [w, R_W]), /bukan anggota DS Anda/) // rider DS lain
  })
})

test('Kuota per hari mengikuti permintaan client: Captain DS-nya, Arcon yang memegang, dan Super-admin boleh mengatur', async () => {
  const d = (await q(`select (date_trunc('week', today_wib()) + interval '7 days')::date::text sen, (date_trunc('week', today_wib()) + interval '12 days')::date::text sab`))[0]
  const rows = JSON.stringify([
    { tanggal: d.sen, pagi: 1, siang: 1, cadangan: 0 }, // sama dengan bawaan Galaxy (1+1): tidak disimpan
    { tanggal: d.sab, pagi: 5, siang: 3, cadangan: 1 }, // Sabtu ramai: kebutuhan client lebih besar + 1 cadangan
  ])
  const atur = (ds, r = rows) => q('select simpan_kuota($1::uuid, $2::date, $3::date, $4::jsonb) n', [ds, d.sen, d.sab, r])
  await as(CG, async () => {
    assert.equal((await atur(GALAXY))[0].n, 1) // hanya yang berbeda dari bawaan
    const t = await q('select tanggal::text, kuota_pagi, kuota_siang, cadangan from kuota_harian')
    assert.deepEqual(t.map((x) => [x.tanggal, x.kuota_pagi, x.kuota_siang, x.cadangan]), [[d.sab, 5, 3, 1]])
    // simpan ulang menimpa rentang itu
    assert.equal((await atur(GALAXY, JSON.stringify([{ tanggal: d.sab, pagi: 6, siang: 2, cadangan: 0 }])))[0].n, 1)
    assert.equal((await q('select kuota_pagi from kuota_harian'))[0].kuota_pagi, 6)
    await assert.rejects(atur(GOWA), /Arcon yang memegangnya/) // DS lain
    await assert.rejects(atur(GALAXY, JSON.stringify([{ tanggal: d.sab, pagi: -1, siang: 1 }])), /tidak valid/)
    await assert.rejects(atur(GALAXY, JSON.stringify([{ tanggal: '2000-01-01', pagi: 2, siang: 1 }])), /tidak valid/)
    await assert.rejects(atur(GALAXY, JSON.stringify([{ tanggal: d.sab, pagi: 2, siang: 1, cadangan: -2 }])), /tidak valid/)
    await assert.rejects(atur(GALAXY, JSON.stringify([{ tanggal: d.sab, pagi: 9999, siang: 1 }])), /check constraint|kuota_pagi/) // batas wajar di database
    assert.equal((await q('select * from kuota_harian where ds_id = $1', [GOWA])).length, 0) // CG tak melihat DS lain
    await assert.rejects(q('insert into kuota_harian (ds_id, tanggal, kuota_pagi, kuota_siang) values ($1, $2, 1, 1)', [GALAXY, d.sen]), /row-level security/) // tulis langsung ditutup
  })
  await as(AA, async () => {
    assert.equal((await q('select * from kuota_harian')).length, 1) // Arcon melihat kuota DS yang dipegang
    assert.equal((await atur(GALAXY, JSON.stringify([{ tanggal: d.sab, pagi: 5, siang: 3, cadangan: 1 }])))[0].n, 1) // dan boleh mengatur kebutuhan harian DS yang dipegang
  })
  await as(AB, async () => {
    assert.equal((await q('select * from kuota_harian')).length, 0) // Arcon Gowa tak melihat kuota Galaxy
    await assert.rejects(atur(GALAXY), /Arcon yang memegangnya/) // dan tak bisa mengubahnya
  })
  await as(S, async () => {
    await atur(GOWA, JSON.stringify([{ tanggal: d.sab, pagi: 4, siang: 2, cadangan: 0 }]))
    assert.equal((await q('select * from kuota_harian')).length, 2) // Super-admin: semua DS
    assert.ok((await q("select * from log_aktivitas where aksi = 'ubah kuota' and captain_id = $1", [id(1)])).length >= 1)
  })
  await as(null, async () => {
    await assert.rejects(q('select * from kuota_harian'), /permission denied/)
    await assert.rejects(atur(GALAXY), /permission denied/)
  })
})

test('Shift tengah (opsional): kebutuhan tengah per DS dan per hari, jadwal boleh berisi shift tengah; DS tanpa tengah tidak berubah', async () => {
  const tgl = (await q('select (today_wib() + 20)::text t'))[0].t
  const atur = (ds, r) => q('select simpan_kuota($1::uuid, $2::date, $2::date, $3::jsonb) n', [ds, tgl, JSON.stringify(r)])
  const baris = () => q('select kuota_pagi, kuota_siang, kuota_tengah, cadangan from kuota_harian where ds_id = $1 and tanggal = $2::date', [GALAXY, tgl])
  assert.equal((await q('select kuota_tengah from ds where id = $1', [GALAXY]))[0].kuota_tengah, 0) // bawaan: tidak dipakai
  await as(CG, async () => {
    assert.equal((await atur(GALAXY, [{ tanggal: tgl, pagi: 1, siang: 1 }]))[0].n, 0) // sama dengan bawaan dan tanpa tengah: tidak disimpan (perilaku lama)
    assert.equal((await atur(GALAXY, [{ tanggal: tgl, pagi: 1, siang: 1, tengah: 2 }]))[0].n, 1) // ada tengah: disimpan walau pagi dan siang sama dengan bawaan
    assert.deepEqual({ ...(await baris())[0] }, { kuota_pagi: 1, kuota_siang: 1, kuota_tengah: 2, cadangan: 0 })
    await assert.rejects(atur(GALAXY, [{ tanggal: tgl, pagi: 1, siang: 1, tengah: -1 }]), /tidak valid/)
    await assert.rejects(atur(GALAXY, [{ tanggal: tgl, pagi: 1, siang: 1, tengah: 9999 }]), /check constraint|kuota_tengah/) // batas wajar di database
    // jadwal boleh berisi shift tengah
    assert.equal((await q('select simpan_jadwal($1::uuid, $2::date, $2::date, $3::jsonb) n', [GALAXY, tgl, JSON.stringify([{ tanggal: tgl, rider_id: R_G, shift: 'tengah' }])]))[0].n, 1)
    assert.equal((await q('select shift::text s from jadwal where rider_id = $1 and tanggal = $2::date', [R_G, tgl]))[0].s, 'tengah')
  })
  await as(AA, async () => {
    await q('update ds set kuota_tengah = 2 where id = $1', [GALAXY]) // Arcon yang memegang boleh mengubah bawaan tengah DS-nya
    assert.equal((await q('select kuota_tengah from ds where id = $1', [GALAXY]))[0].kuota_tengah, 2)
  })
  await as(AB, async () => {
    assert.equal((await q('update ds set kuota_tengah = 5 where id = $1 returning id', [GALAXY])).length, 0) // bukan DS-nya: tidak ada baris yang berubah
  })
  assert.equal((await q('select kuota_tengah from ds where id = $1', [GALAXY]))[0].kuota_tengah, 2)
  await as(CG, async () => {
    assert.equal((await atur(GALAXY, [{ tanggal: tgl, pagi: 1, siang: 1, tengah: 2 }]))[0].n, 0) // kini sama dengan bawaan DS: tidak perlu disimpan
    assert.equal((await baris()).length, 0)
  })
  await db.exec(`update ds set kuota_tengah = 0 where id = '${GALAXY}'; delete from jadwal where rider_id = '${R_G}' and tanggal = '${tgl}'; delete from kuota_harian where tanggal = '${tgl}'`)
})

test('Arcon mengatur kebutuhan rider (kuota) dan menunjuk Captain hanya di DS yang dipegang, dari rider DS itu sendiri', async () => {
  await as(AA, async () => {
    // kuota DS yang dipegang: boleh; nama, Captain, Arcon, grup WA: tidak
    assert.equal((await q('update ds set kuota_pagi = 4, kuota_siang = 3 where id = $1 returning id', [GALAXY])).length, 1)
    await assert.rejects(q("update ds set nama = 'Baru' where id = $1", [GALAXY]), /hanya boleh mengubah kebutuhan rider/)
    await assert.rejects(q('update ds set captain_id = $2 where id = $1', [GALAXY, R_A]), /hanya boleh mengubah kebutuhan rider/)
    // DS yang tidak dipegang: tak terlihat dan tak terubah
    assert.equal((await q('update ds set kuota_pagi = 7 where id = $1 returning id', [GOWA])).length, 0)
    // tunjuk Captain di DS yang dipegang, dari rider DS itu: Captain lama kembali jadi rider
    await q('select tunjuk_captain($1::uuid, $2::uuid, $3)', [ALSUT, R_A, 'captain-baru@test.local'])
    assert.equal((await q('select captain_id from ds where id = $1', [ALSUT]))[0].captain_id, R_A)
    assert.deepEqual((await q('select id, peran from riders where id in ($1, $2) order by id', [R_CA, R_A])).map((r) => r.peran), ['rider', 'captain'])
    // rider dari DS lain tidak bisa dipakai; DS yang tidak dipegang ditolak
    await assert.rejects(q('select tunjuk_captain($1::uuid, $2::uuid, $3)', [GALAXY, R_W, 'x@test.local']), /dari rider aktif di DS itu atau rider yang belum punya DS/)
    await assert.rejects(q('select tunjuk_captain($1::uuid, $2::uuid, $3)', [GOWA, R_W, 'x@test.local']), /Arcon yang memegang DS ini/)
    // rider aktif yang belum punya DS boleh dijadikan Captain (ia otomatis masuk DS itu)
    await q('select tunjuk_captain($1::uuid, $2::uuid, $3)', [GALAXY, id(24), 'bebas@test.local'])
    assert.deepEqual((await q('select ds_id, peran from riders where id = $1', [id(24)])).map((r) => [r.ds_id, r.peran]), [[GALAXY, 'captain']])
  })
  await as(CG, () => assert.rejects(q('select tunjuk_captain($1::uuid, $2::uuid, $3)', [GALAXY, R_G, 'x@test.local']), /Hanya Super-admin/)) // Captain tetap tidak bisa
  // kembalikan keadaan awal untuk tes berikutnya
  await as(S, async () => {
    await q('select tunjuk_captain($1::uuid, $2::uuid, $3)', [ALSUT, R_CA, 'cap-alsut@test.local'])
    await q('select tunjuk_captain($1::uuid, $2::uuid, $3)', [GALAXY, R_CG, 'cap-galaxy@test.local'])
    await q('update riders set ds_id = null where id = $1', [id(24)]) // rider bebas kembali belum punya DS
    await q('update ds set kuota_pagi = 1, kuota_siang = 1 where id = $1', [GALAXY])
  })
  assert.equal((await q('select captain_id from ds where id = $1', [ALSUT]))[0].captain_id, R_CA)
})

test('Arcon menambah rider baru hanya ke DS yang dipegang, hanya sebagai rider biasa tanpa email login', async () => {
  const tambah = (ds, extra = '') => q(`insert into riders (kode_mtr, nama, ds_id${extra ? ', ' + extra.split('=')[0] : ''}) values ('mtr-baru', 'Rider Baru', $1${extra ? ", '" + extra.split('=')[1] + "'" : ''})`, [ds])
  await as(AA, async () => {
    await tambah(GALAXY) // DS yang dipegang: boleh; kode dirapikan jadi huruf besar oleh trigger
    assert.equal((await q("select kode_mtr, peran, status from riders where nama = 'Rider Baru'")).map((r) => [r.kode_mtr, r.peran, r.status]).join('|'), 'MTR-BARU,rider,aktif')
    await assert.rejects(tambah(GOWA), /row-level security/) // DS yang tidak dipegang
    await assert.rejects(q("insert into riders (kode_mtr, nama) values ('MTR-TANPA-DS', 'Tanpa DS')"), /row-level security/) // DS wajib
    await assert.rejects(tambah(GALAXY, 'peran=captain'), /row-level security/) // bukan Captain/Arcon/Super-admin
    await assert.rejects(tambah(GALAXY, 'email=login@test.local'), /row-level security|Rider masuk dengan Kode MTR/) // tanpa email login (ditolak penjaga peran-email atau RLS)
  })
  await as(AB, async () => {
    await assert.rejects(tambah(GALAXY), /row-level security/) // Arcon DS lain
  })
  await as(CG, async () => {
    await assert.rejects(tambah(GALAXY), /row-level security/) // Captain tetap tidak bisa
  })
  await as(S, async () => {
    await assert.rejects(tambah(GALAXY), /duplicate key|sudah ada|unique/i) // Kode MTR tidak boleh kembar
    await q("delete from riders where nama = 'Rider Baru'") // bersihkan agar tidak memengaruhi tes lain
  })
})

test('Super-admin memilih Arcon di DS: Arcon bukan rider (tim khusus), satu Arcon banyak DS, Arcon lama tetap Arcon', async () => {
  await as(S, async () => {
    // hanya orang berperan Arcon yang bisa dipilih: rider, Captain, dan Super-admin ditolak
    await assert.rejects(q('select pilih_arcon($1::uuid, $2::uuid)', [GALAXY, R_CG]), /Arcon tidak ditemukan/)
    await assert.rejects(q('select pilih_arcon($1::uuid, $2::uuid)', [GALAXY, R_G]), /Arcon tidak ditemukan/)
    await assert.rejects(q('select pilih_arcon($1::uuid, $2::uuid)', [GALAXY, id(1)]), /Arcon tidak ditemukan/)
    await assert.rejects(q("select tunjuk_captain($1::uuid, $2::uuid, 'x@y.z')", [ALSUT, R_AA]), /Rider tidak ditemukan/) // Arcon tak bisa jadi Captain
    // Arcon baru dibuat langsung sebagai pengguna Arcon (bukan dari rider), lalu dipilih
    const baru = (await q("insert into riders (nama, email, peran) values ('Arcon Baru', ' Arcon-C@Test.Local ', 'arcon') returning id, email, kode_mtr"))[0]
    assert.equal(baru.email, 'arcon-c@test.local')
    assert.equal(baru.kode_mtr, null) // tanpa Kode MTR: bukan rider
    await q('select pilih_arcon($1::uuid, $2::uuid)', [GALAXY, baru.id])
    // Gowa dipindah ke Arcon A (kini memegang 3 DS) → Arcon B kehilangan DS terakhirnya tapi tetap Arcon
    await q('select pilih_arcon($1::uuid, $2::uuid)', [GOWA, R_AA])
    assert.equal((await q('select count(*)::int n from ds where arcon_id = $1', [R_AA]))[0].n, 2)
    assert.equal((await q('select peran from riders where id = $1', [R_AB]))[0].peran, 'arcon')
    await q('select pilih_arcon($1::uuid, $2::uuid)', [GALAXY, R_AA]) // kembalikan Galaxy ke Arcon A
    assert.equal((await q('select count(*)::int n from ds where arcon_id = $1', [R_AA]))[0].n, 3)
    // Arcon nonaktif tidak bisa dipilih
    await q("update riders set status = 'nonaktif' where id = $1", [baru.id])
    await assert.rejects(q('select pilih_arcon($1::uuid, $2::uuid)', [ALSUT, baru.id]), /Arcon tidak ditemukan atau nonaktif/)
  })
  await as(AA, async () => {
    assert.ok((await nama()).includes('Rider Gowa')) // sekarang ikut memantau Gowa
  })
  await as(AB, async () => {
    assert.deepEqual(await nama(), ['Arcon B']) // tak memegang DS: tidak melihat rider/Captain, hanya dirinya
    assert.equal((await q('select * from jadwal')).length, 0)
  })
})

test('Super-admin menaikkan Captain jadi Arcon: email dan riwayat tetap, DS dilepas, kursi Captain kosong; hanya Captain yang bisa dinaikkan', async () => {
  const [DU, CU, RU] = [id(150), id(151), id(152)]
  await db.exec(`
    insert into ds (id, nama, kuota_pagi, kuota_siang) values ('${DU}', 'DS Uji Naik', 1, 1);
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${CU}', 'MTR-CU', 'Captain Uji', '${DU}', 'captain', 'cap-uji@test.local', 'aktif'),
      ('${RU}', 'MTR-RU', 'Rider Uji', '${DU}', 'rider', null, 'aktif');
    update ds set captain_id = '${CU}' where id = '${DU}';`)
  await as(AA, async () => await assert.rejects(q('select jadikan_arcon($1)', [CU]), /Hanya Super-admin/))
  await as('cap-uji@test.local', async () => await assert.rejects(q('select jadikan_arcon($1)', [CU]), /Hanya Super-admin/))
  await as(S, async () => {
    await assert.rejects(q('select jadikan_arcon($1)', [RU]), /belum punya email/) // rider tanpa email login tidak bisa
    await assert.rejects(q('select jadikan_arcon($1)', [R_AA]), /Hanya Captain atau rider/) // yang sudah Arcon tidak
    assert.equal((await q('select jadikan_arcon($1) n', [CU]))[0].n, 1)
  })
  const [r] = await q('select peran, ds_id, email, status from riders where id = $1', [CU])
  assert.deepEqual({ ...r }, { peran: 'arcon', ds_id: null, email: 'cap-uji@test.local', status: 'aktif' })
  assert.equal((await q('select captain_id from ds where id = $1', [DU]))[0].captain_id, null)
  await as(S, async () => await q('select pilih_arcon($1, $2)', [DU, CU])) // langsung bisa dipilih sebagai Arcon DS
  await as('cap-uji@test.local', async () => assert.deepEqual(await nama(), ['Captain Uji', 'Rider Uji'])) // kini melihat DS-nya sebagai Arcon
})

test('Super-admin menurunkan Captain jadi rider tanpa pengganti: email dikosongkan, DS tanpa Captain, orang dan riwayatnya tetap; selain Super-admin dan selain Captain ditolak', async () => {
  const [DT, CT, RT] = [id(170), id(171), id(172)]
  await db.exec(`
    insert into ds (id, nama, kuota_pagi, kuota_siang) values ('${DT}', 'DS Uji Turun', 1, 1);
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${CT}', 'MTR-CT', 'Captain Turun', '${DT}', 'captain', 'cap-turun@test.local', 'aktif'),
      ('${RT}', 'MTR-RTU', 'Rider Biasa', '${DT}', 'rider', null, 'aktif');
    update ds set captain_id = '${CT}' where id = '${DT}';
    insert into jadwal (tanggal, rider_id, shift, ds_id) values (today_wib() + 1, '${CT}', 'pagi', '${DT}');`)
  await as(AA, async () => await assert.rejects(q('select turunkan_captain($1)', [CT]), /Hanya Super-admin/))
  await as('cap-turun@test.local', async () => await assert.rejects(q('select turunkan_captain($1)', [CT]), /Hanya Super-admin/))
  await as(S, async () => {
    await assert.rejects(q('select turunkan_captain($1)', [RT]), /Hanya Captain/) // rider biasa bukan Captain
    await assert.rejects(q('select turunkan_captain($1)', [R_AA]), /Hanya Captain/) // Arcon juga tidak
    assert.equal((await q('select turunkan_captain($1) n', [CT]))[0].n, 1)
  })
  const [r] = await q('select peran, ds_id, email, status, nama, kode_mtr from riders where id = $1', [CT])
  assert.deepEqual({ ...r }, { peran: 'rider', ds_id: DT, email: null, status: 'aktif', nama: 'Captain Turun', kode_mtr: 'MTR-CT' })
  assert.equal((await q('select captain_id from ds where id = $1', [DT]))[0].captain_id, null)
  assert.equal((await q('select count(*)::int n from jadwal where rider_id = $1', [CT]))[0].n, 1) // jadwalnya tetap
  assert.equal((await q("select count(*)::int n from log_aktivitas where aksi = 'captain jadi rider'"))[0].n >= 1, true)
  await as('cap-turun@test.local', async () => assert.equal((await q('select my_peran() p'))[0].p, null)) // email lamanya tidak lagi dikenali
})

test('Rider berakun email dinaikkan jadi Arcon: jadwal ke depan dihapus, yang lampau tetap, motor dilepas; tanpa email ditolak', async () => {
  const [DR, RE, RT, MR] = [id(160), id(161), id(162), id(163)]
  await db.exec(`
    insert into ds (id, nama, kuota_pagi, kuota_siang) values ('${DR}', 'DS Uji Rider Naik', 1, 1);
    alter table riders disable trigger riders_peran_email_t; -- meniru data lama: rider yang sudah beremail sebelum penjaga dipasang
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${RE}', 'MTR-RE', 'Rider Berakun', '${DR}', 'rider', 'rider-akun@test.local', 'aktif'),
      ('${RT}', 'MTR-RT', 'Rider Tanpa Akun', '${DR}', 'rider', null, 'aktif');
    alter table riders enable trigger riders_peran_email_t;
    insert into jadwal (tanggal, rider_id, shift, ds_id) values
      (today_wib() - 3, '${RE}', 'pagi', '${DR}'), (today_wib(), '${RE}', 'pagi', '${DR}'), (today_wib() + 2, '${RE}', 'siang', '${DR}');
    insert into actual_harian (tanggal, rider_id, ds_id, status) values (today_wib() - 3, '${RE}', '${DR}', 'hadir');
    insert into motor (id, kode_motor, ds_id, dipegang_oleh) values ('${MR}', 'EV-UJI-NAIK', '${DR}', '${RE}');`)
  await as(AA, async () => await assert.rejects(q('select jadikan_arcon($1)', [RE]), /Hanya Super-admin/))
  await as(S, async () => {
    await assert.rejects(q('select jadikan_arcon($1)', [RT]), /belum punya email/)
    await q('select jadikan_arcon($1)', [RE])
  })
  const [r] = await q('select peran, ds_id, email, status from riders where id = $1', [RE])
  assert.deepEqual({ ...r }, { peran: 'arcon', ds_id: null, email: 'rider-akun@test.local', status: 'aktif' })
  assert.equal((await q('select count(*)::int n from jadwal where rider_id = $1', [RE]))[0].n, 1) // hanya yang lampau
  assert.equal((await q('select count(*)::int n from actual_harian where rider_id = $1', [RE]))[0].n, 1) // absensi lampau tetap
  assert.equal((await q('select dipegang_oleh from motor where id = $1', [MR]))[0].dipegang_oleh, null)
  assert.equal((await q("select detail from log_aktivitas where aksi = 'rider jadi arcon'"))[0].detail, 'Rider Berakun, 2 jadwal ke depan dihapus, 1 motor dilepas')
  await as(S, async () => await q('select pilih_arcon($1, $2)', [DR, RE]))
  await as('rider-akun@test.local', async () => assert.deepEqual(await nama(), ['Rider Berakun', 'Rider Tanpa Akun'])) // kini melihat DS-nya sebagai Arcon
})

test('Akun beremail tidak boleh jadi Rider: rider baru beremail ditolak, diturunkan dari Captain/Arcon mengosongkan email, data lama dibereskan Super-admin', async () => {
  const [DK, CK, AK, LK] = [id(180), id(181), id(182), id(183)]
  await db.exec(`
    insert into ds (id, nama, kuota_pagi, kuota_siang) values ('${DK}', 'DS Uji Email', 1, 1);
    insert into riders (id, kode_mtr, nama, ds_id, peran, email) values
      ('${CK}', 'MTR-CK', 'Mantan Captain', '${DK}', 'captain', 'mantan-captain@test.local'),
      ('${AK}', 'MTR-AK', 'Mantan Arcon', null, 'arcon', 'mantan-arcon@test.local');`)
  // rider baru beremail, atau memasang email ke rider, ditolak
  await assert.rejects(q("insert into riders (nama, ds_id, peran, email) values ('Rider Beremail', $1, 'rider', 'x@test.local')", [DK]), /Rider masuk dengan Kode MTR/)
  await db.exec(`insert into riders (id, nama, ds_id, kode_mtr) values ('${LK}', 'Rider Biasa', '${DK}', 'MTR-LK')`)
  await assert.rejects(q("update riders set email = 'x@test.local' where id = $1", [LK]), /Rider masuk dengan Kode MTR/)
  // diturunkan jadi rider (jalur mana pun, mis. Captain diganti): email otomatis dikosongkan
  await db.exec(`update riders set peran = 'rider' where id in ('${CK}', '${AK}')`)
  assert.deepEqual((await q('select peran, email from riders where id in ($1, $2) order by nama', [CK, AK])).map((r) => [r.peran, r.email]), [['rider', null], ['rider', null]])
  // Arcon/Captain yang email-nya tetap, tidak terganggu
  await db.exec(`update riders set email = 'arcon-baru@test.local', peran = 'arcon' where id = '${LK}'`)
  assert.equal((await q('select email from riders where id = $1', [LK]))[0].email, 'arcon-baru@test.local')
  // data lama (rider beremail sebelum penjaga ada): masih bisa diubah statusnya, dan dibereskan Super-admin
  await db.exec(`alter table riders disable trigger riders_peran_email_t; update riders set peran = 'rider', email = 'lama@test.local' where id = '${AK}'; alter table riders enable trigger riders_peran_email_t;`)
  await db.exec(`update riders set status = 'nonaktif' where id = '${AK}'`) // tidak terblokir walau beremail
  await as(AA, async () => await assert.rejects(q('select hapus_email_rider($1)', [AK]), /Hanya Super-admin/))
  await as(S, async () => {
    await assert.rejects(q('select hapus_email_rider($1)', [LK]), /Hanya email rider/) // sudah Arcon
    await assert.rejects(q('select hapus_email_rider($1)', [CK]), /tidak punya email/) // sudah tanpa email
    await q('select hapus_email_rider($1)', [AK])
  })
  const [a] = await q('select peran, email, kode_mtr from riders where id = $1', [AK])
  assert.deepEqual({ ...a }, { peran: 'rider', email: null, kode_mtr: 'MTR-AK' }) // tetap rider, masuk dengan Kode MTR
  assert.equal((await q("select detail from log_aktivitas where aksi = 'hapus email rider'"))[0].detail, 'Mantan Arcon (lama@test.local)')
})

test('Hapus Arcon: hanya yang nonaktif dan tidak memegang DS, alasan wajib, tercatat, dan jejak lamanya tetap atas namanya', async () => {
  const [AX, DX] = [id(170), id(171)]
  await db.exec(`
    insert into ds (id, nama, kuota_pagi, kuota_siang) values ('${DX}', 'DS Uji Hapus Arcon', 1, 1);
    insert into riders (id, nama, peran, email, status) values ('${AX}', 'Arcon Mantan', 'arcon', 'arcon-mantan@test.local', 'aktif');
    update ds set arcon_id = '${AX}' where id = '${DX}';
    insert into log_aktivitas (captain_id, aksi, detail) values ('${AX}', 'ubah jadwal', 'aktivitas lama');`)
  await as(AA, async () => await assert.rejects(q("select hapus_arcon($1, 'x')", [AX]), /Hanya Super-admin/))
  await as(S, async () => {
    await assert.rejects(q("select hapus_arcon($1, 'x')", [AX]), /Nonaktifkan Arcon ini dulu/) // masih aktif
    await q("update riders set status = 'nonaktif' where id = $1", [AX])
    await assert.rejects(q("select hapus_arcon($1, 'x')", [AX]), /masih memegang DS/) // masih memegang DS
    await q('select lepas_arcon($1)', [DX])
    await assert.rejects(q("select hapus_arcon($1, '   ')", [AX]), /Alasan menghapus wajib/)
    await assert.rejects(q("select hapus_arcon($1, 'x')", [R_G]), /Hanya Arcon/) // bukan Arcon
    await q("select hapus_arcon($1, 'sudah pindah divisi')", [AX])
  })
  assert.equal((await q('select * from riders where id = $1', [AX])).length, 0)
  const [h] = await q("select detail, captain_id from log_aktivitas where aksi = 'hapus arcon'")
  assert.equal(h.detail, 'Arcon Mantan (arcon-mantan@test.local): sudah pindah divisi')
  assert.equal(h.captain_id, id(1))
  const [lama] = await q("select captain_id, pelaku_nama from log_aktivitas where detail = 'aktivitas lama'")
  assert.deepEqual([lama.captain_id, lama.pelaku_nama], [null, 'Arcon Mantan']) // nama pelaku tidak hilang walau orangnya dihapus
})

test('Melepas Arcon dari semua DS menutup aksesnya tapi orangnya tetap Arcon; anon tak bisa memanggil', async () => {
  await as(S, async () => {
    await q('select lepas_arcon($1::uuid)', [GOWA])
    await q('select lepas_arcon($1::uuid)', [GALAXY])
    await q('select lepas_arcon($1::uuid)', [ALSUT])
    assert.equal((await q('select peran from riders where id = $1', [R_AA]))[0].peran, 'arcon') // tidak diturunkan jadi rider
    assert.equal((await q('select count(*)::int n from ds where arcon_id = $1', [R_AA]))[0].n, 0)
  })
  await as(AA, async () => {
    assert.deepEqual(await nama(), ['Arcon A']) // tanpa DS: tak melihat apa pun selain dirinya
    assert.equal((await q('select * from jadwal')).length, 0)
  })
  await as(null, async () => {
    await assert.rejects(q('select pilih_arcon($1::uuid, $2::uuid)', [GOWA, R_AA]), /permission denied/)
  })
})

test('Arcon memindahkan rider antar DS yang dipegang: jadwal ke depan dihapus, motor dilepas, tercatat; DS di luar pegangan, Captain, dan non-rider ditolak', async () => {
  const [D1, D2, D3, AP, RP, CP, MP] = [id(190), id(191), id(192), id(193), id(194), id(195), id(196)]
  await db.exec(`
    insert into ds (id, nama, kuota_pagi, kuota_siang) values ('${D1}', 'DS Pindah 1', 1, 1), ('${D2}', 'DS Pindah 2', 1, 1), ('${D3}', 'DS Pindah 3', 1, 1);
    insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
      ('${AP}', null, 'Arcon Pindah', null, 'arcon', 'arcon-pindah@test.local', 'aktif'),
      ('${RP}', 'MTR-RP', 'Rider Pindah', '${D1}', 'rider', null, 'aktif'),
      ('${CP}', 'MTR-CP', 'Captain Pindah', '${D1}', 'captain', 'cap-pindah@test.local', 'aktif');
    update ds set arcon_id = '${AP}' where id in ('${D1}', '${D2}');
    update ds set captain_id = '${CP}' where id = '${D1}';
    insert into jadwal (tanggal, rider_id, shift, ds_id) values
      (today_wib() - 2, '${RP}', 'pagi', '${D1}'), (today_wib() + 1, '${RP}', 'pagi', '${D1}');
    insert into motor (id, kode_motor, ds_id, dipegang_oleh) values ('${MP}', 'EV-UJI-PINDAH', '${D1}', '${RP}');`)
  await as('cap-pindah@test.local', async () => await assert.rejects(q('select pindah_rider($1, $2)', [RP, D2]), /Arcon hanya bisa/)) // Captain tidak
  await as('arcon-pindah@test.local', async () => {
    await assert.rejects(q('select pindah_rider($1, $2)', [RP, D3]), /Arcon hanya bisa/) // DS tujuan tidak dipegang
    await assert.rejects(q('select pindah_rider($1, null)', [RP]), /Arcon hanya bisa/) // tanpa DS tujuan
    await assert.rejects(q('select pindah_rider($1, $2)', [CP, D2]), /Hanya rider/) // Captain bukan rider
    await assert.rejects(q('select pindah_rider($1, $2)', [RP, D1]), /sudah ada di DS itu/)
    await assert.rejects(q('update riders set ds_id = $2 where id = $1', [RP, D2]), /hanya boleh mengubah status/) // ubah langsung tetap dilarang
    await q('select pindah_rider($1, $2)', [RP, D2])
  })
  assert.equal((await q('select ds_id from riders where id = $1', [RP]))[0].ds_id, D2)
  assert.equal((await q('select count(*)::int n from jadwal where rider_id = $1', [RP]))[0].n, 1) // yang lampau tetap
  assert.equal((await q('select dipegang_oleh from motor where id = $1', [MP]))[0].dipegang_oleh, null)
  assert.equal((await q('select count(*)::int n from perpindahan_rider where rider_id = $1 and dari_ds = $2 and ke_ds = $3', [RP, D1, D2]))[0].n, 1)
  assert.equal((await q("select detail from log_aktivitas where aksi = 'pindah rider' and captain_id = $1", [AP]))[0].detail, 'Rider Pindah: DS Pindah 1 -> DS Pindah 2, 1 jadwal ke depan dihapus, 1 motor dilepas')
  assert.equal((await q('select count(*)::int n from notifikasi where penerima_id = $1', [CP]))[0].n, 1) // Captain lama diberi tahu
  await as('arcon-pindah@test.local', async () => await assert.rejects(q('select pindah_rider($1, $2)', [RP, D3]), /Arcon hanya bisa/))
  await as(S, async () => await q('select pindah_rider($1, $2)', [RP, D3])) // Super-admin: DS mana pun
  assert.equal((await q('select ds_id from riders where id = $1', [RP]))[0].ds_id, D3)
})

test('Pengajuan DS baru: hanya Arcon yang bisa mengajukan, tabel tidak bisa ditulis langsung, hanya Super-admin yang memutuskan; setuju = DS terbentuk dan pemohon jadi Arcon-nya', async () => {
  const [A1, A2] = [id(200), id(201)]
  const E1 = 'aju1@test.local', E2 = 'aju2@test.local'
  await db.exec(`insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values
    ('${A1}', null, 'Arcon Aju Satu', null, 'arcon', '${E1}', 'aktif'), ('${A2}', null, 'Arcon Aju Dua', null, 'arcon', '${E2}', 'aktif');`)
  let idDs, idTolak, idBatal
  await as(E1, async () => {
    await assert.rejects(q("select ajukan_ds_baru('galaxy', 1, 1, 'x')"), /sudah ada/) // nama dirapikan: Galaxy sudah ada
    await assert.rejects(q("select ajukan_ds_baru('   ', 1, 1, 'x')"), /Nama DS wajib/)
    await assert.rejects(q("select ajukan_ds_baru('DS Uji', -1, 1, 'x')"), /wajib diisi/)
    await assert.rejects(q("select ajukan_ds_baru('DS Uji', 1, 1, ' ')"), /Alasan pengajuan/)
    idDs = (await q("select ajukan_ds_baru('DS Baru  Uji', 2, 3, 'Area baru') id"))[0].id
    await assert.rejects(q("insert into pengajuan_arcon (jenis, pemohon_id, pemohon_nama, nama_ds, kuota_pagi, kuota_siang, alasan) values ('ds_baru', $1, 'x', 'DS Curang', 1, 1, 'x')", [A1]), /row-level security/)
    assert.equal((await q("update pengajuan_arcon set status = 'disetujui' returning id")).length, 0) // tidak bisa menyetujui sendiri
    await assert.rejects(q('select putuskan_pengajuan($1, true, null)', [idDs]), /Hanya Super-admin/)
    assert.equal((await q('select * from pengajuan_arcon')).length, 1)
  })
  await as(E2, async () => {
    await assert.rejects(q("select ajukan_ds_baru('ds baru uji', 1, 1, 'x')"), /menunggu persetujuan/) // nama sama sedang diajukan
    assert.equal((await q('select * from pengajuan_arcon')).length, 0) // pengajuan orang lain tak terlihat
  })
  await as(CG, async () => {
    await assert.rejects(q("select ajukan_ds_baru('DS Captain', 1, 1, 'x')"), /Hanya Arcon/)
    assert.equal((await q('select * from pengajuan_arcon')).length, 0)
  })
  await as(S, async () => {
    await assert.rejects(q("select ajukan_ds_baru('DS Super', 1, 1, 'x')"), /Hanya Arcon/) // Super-admin membuat DS langsung, bukan mengajukan
    assert.equal((await q('select * from pengajuan_arcon')).length, 1)
    await assert.rejects(q('select putuskan_pengajuan($1, false, null)', [idDs]), /Alasan penolakan/)
    await q('select putuskan_pengajuan($1, true, null)', [idDs])
    await assert.rejects(q('select putuskan_pengajuan($1, true, null)', [idDs]), /sudah diputuskan/)
  })
  const [ds] = await q("select id, kuota_pagi, kuota_siang, arcon_id, captain_id from ds where nama = 'DS Baru Uji'")
  assert.deepEqual({ p: ds.kuota_pagi, s: ds.kuota_siang, a: ds.arcon_id, c: ds.captain_id }, { p: 2, s: 3, a: A1, c: null })
  const [p] = await q('select status, diputuskan_nama, ds_id from pengajuan_arcon where id = $1', [idDs])
  assert.deepEqual({ ...p }, { status: 'disetujui', diputuskan_nama: 'Super', ds_id: ds.id })
  await as(E1, async () => assert.ok((await q('select my_ds_ids() ids'))[0].ids.includes(ds.id))) // kini memegang DS-nya
  assert.equal((await q("select count(*)::int n from log_aktivitas where aksi = 'setujui pengajuan'"))[0].n, 1)

  await as(E1, async () => {
    idTolak = (await q("select ajukan_ds_baru('DS Tolak Uji', 1, 1, 'Coba') id"))[0].id
    idBatal = (await q("select ajukan_ds_baru('DS Batal Uji', 1, 1, 'Coba') id"))[0].id
  })
  await as(E2, async () => await assert.rejects(q('select batalkan_pengajuan($1)', [idBatal]), /tidak ditemukan/)) // bukan miliknya
  await as(E1, async () => await q('select batalkan_pengajuan($1)', [idBatal]))
  await as(S, async () => {
    await assert.rejects(q('select putuskan_pengajuan($1, true, null)', [idBatal]), /sudah diputuskan/)
    await q("select putuskan_pengajuan($1, false, 'Belum perlu')", [idTolak])
  })
  assert.deepEqual((await q("select status, catatan from pengajuan_arcon where id = $1", [idTolak]))[0], { status: 'ditolak', catatan: 'Belum perlu' })
  assert.equal((await q("select count(*)::int n from ds where nama in ('DS Tolak Uji', 'DS Batal Uji')"))[0].n, 0) // ditolak/dibatalkan: DS tidak terbentuk
})

test('Pengajuan jadi Arcon di DS: butuh persetujuan; tidak bisa ke DS sendiri, DS tak ada, atau dobel; pemohon yang sudah nonaktif tidak bisa disetujui', async () => {
  const [A1, A2, A3, D] = [id(200), id(201), id(202), id(210)]
  const E2 = 'aju2@test.local', E3 = 'aju3@test.local'
  await db.exec(`insert into riders (id, kode_mtr, nama, ds_id, peran, email, status) values ('${A3}', null, 'Arcon Aju Tiga', null, 'arcon', '${E3}', 'aktif');
    insert into ds (id, nama, kuota_pagi, kuota_siang, arcon_id) values ('${D}', 'DS Rebutan', 1, 1, '${A1}');`)
  let idA
  await as('aju1@test.local', async () => await assert.rejects(q("select ajukan_jadi_arcon($1, 'x')", [D]), /sudah memegang/))
  await as(E2, async () => {
    await assert.rejects(q("select ajukan_jadi_arcon($1, 'x')", [id(999)]), /DS tidak ditemukan/)
    await assert.rejects(q("select ajukan_jadi_arcon($1, '')", [D]), /Alasan pengajuan/)
    idA = (await q("select ajukan_jadi_arcon($1, 'Menggantikan') id", [D]))[0].id
    await assert.rejects(q("select ajukan_jadi_arcon($1, 'lagi')", [D]), /masih menunggu/)
    assert.equal((await q('select arcon_id from ds where id = $1', [D]))[0].arcon_id, A1) // belum berubah sebelum disetujui
  })
  const idC = (await as(E3, async () => (await q("select ajukan_jadi_arcon($1, 'Saya juga') id", [D]))[0].id))
  await db.exec(`update riders set status = 'nonaktif' where id = '${A3}'`)
  await as(S, async () => {
    await assert.rejects(q('select putuskan_pengajuan($1, true, null)', [idC]), /bukan Arcon aktif/)
    await q("select putuskan_pengajuan($1, false, 'Pemohon nonaktif')", [idC])
    await q('select putuskan_pengajuan($1, true, null)', [idA])
  })
  assert.equal((await q('select arcon_id from ds where id = $1', [D]))[0].arcon_id, A2) // A2 kini Arcon DS itu
  assert.match((await q("select detail from log_aktivitas where aksi = 'setujui pengajuan' order by waktu desc limit 1"))[0].detail, /Arcon Aju Dua: jadi Arcon di DS Rebutan \(menggantikan Arcon sebelumnya\)/)
})

// Penjaga performa: fungsi peran ditulis telanjang di aturan RLS dievaluasi PER BARIS (tiap panggilan membaca tabel lain),
// sehingga tabel besar kena "statement timeout" (Daftar Jadwal Arcon, daftar rider). Aturan baca wajib membungkusnya (select ...).
test('Aturan baca RLS tidak memanggil fungsi peran per baris (bungkus dengan select)', async () => {
  const fn = '(is_super|my_peran|is_admin|my_ds_ids|my_ds|me)[(][)]'
  const bad = await q(`select tablename || '.' || policyname as p from pg_policies
    where schemaname = 'public' and cmd in ('SELECT', 'ALL')
      and regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''), 'SELECT ' || '${fn}', '', 'g') ~ '${fn}'
    order by 1`)
  assert.deepEqual(bad.map((r) => r.p), [])
})

test('Arcon membantu mengisi absensi harian di DS yang dipegang (0053), ditolak untuk DS lain, dan tercatat sebagai penginput', async () => {
  // tes sebelumnya mengubah tautan Arcon, jadi siapkan sendiri: A memegang Galaxy, B memegang Gowa
  await db.exec(`update ds set arcon_id = '${R_AA}' where id = '${GALAXY}'; update ds set arcon_id = '${R_AB}' where id = '${GOWA}'`)
  const catat = (rid, st = 'izin') => q(`select catat_actual(today_wib(), $1, '${st}', null, null, ${st === 'izin' ? 'false' : 'null'}, 0, ${st === 'izin' ? 'true' : 'false'})`, [rid])
  await as(AA, async () => {
    await catat(R_G) // Galaxy dipegang Arcon A
    const a = (await q('select status, diinput_oleh from actual_harian where rider_id = $1 and tanggal = today_wib()', [R_G]))[0]
    assert.deepEqual([a.status, a.diinput_oleh], ['izin', R_AA]) // tercatat siapa yang mengisi
    await q('select hapus_actual(today_wib(), $1)', [R_G])
    assert.equal((await q('select * from actual_harian where rider_id = $1 and tanggal = today_wib()', [R_G])).length, 0)
    await catat(R_G, 'hadir') // kembalikan seperti semula
    await assert.rejects(catat(R_W), /bukan anggota DS yang Anda pegang/) // Gowa bukan miliknya
    await assert.rejects(q('select hapus_actual(today_wib(), $1)', [R_W]), /bukan anggota DS yang Anda pegang/)
    await assert.rejects(q('select konfirmasi_tukar(today_wib(), $1)', [R_W]), /bukan anggota DS yang Anda pegang/)
    await assert.rejects(catat(id(24)), /belum punya DS/) // rider tanpa DS
  })
  await as(AB, async () => await assert.rejects(catat(R_G), /bukan anggota DS yang Anda pegang/)) // Arcon lain
  await as(CG, async () => await assert.rejects(catat(R_W), /bukan anggota DS Anda/)) // Captain tetap hanya DS-nya (aturan lama)
})
