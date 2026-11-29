// Uji migrasi 0086 (akun klien pindah dari tabel akun_klien ke peran klien di riders) pada database yang SUDAH berisi akun lama,
// seperti produksi bila ada akun dibuat sebelum migrasi dijalankan. Data sintetis di PGlite.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const KA = id(901), KB = id(902)

async function siapkan(sampai) {
  const db = new PGlite()
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create schema auth;
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    grant usage on schema public, auth to anon, authenticated;
    grant execute on function auth.jwt() to anon, authenticated;`)
  for (const f of readdirSync('supabase/migrations').sort().filter((x) => x <= sampai)) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
  return db
}

test('akun klien lama dipindah ke riders (status dan nama terbawa), akun nonaktif tetap nonaktif, tabel lama hilang, dan hak tetap terbatas', async () => {
  const db = await siapkan('20261020000085_klien_enum.sql') // sebelum 0086
  const q = async (sql, p) => (await db.query(sql, p)).rows
  await db.exec(`
    insert into klien (id, nama) values ('${KA}', 'Klien A'), ('${KB}', 'Klien B');
    insert into akun_klien (email, klien_id, nama, aktif) values
      ('a@x.test', '${KA}', 'Tim A', true), ('b@x.test', '${KB}', null, false), ('c@x.test', '${KA}', '  Tim C ', true);
    insert into riders (nama, email, peran) values ('Super', 'super@x.test', 'super_admin');`)

  await db.exec(readFileSync('supabase/migrations/20261020000086_klien_di_riders.sql', 'utf8'))

  const baris = (await q(`select email, nama, peran, klien_id, status, ds_id, kode_mtr from riders where peran = 'klien' order by email`)).map((r) => ({ ...r }))
  assert.deepEqual(baris, [
    { email: 'a@x.test', nama: 'Tim A', peran: 'klien', klien_id: KA, status: 'aktif', ds_id: null, kode_mtr: null },
    { email: 'b@x.test', nama: 'b@x.test', peran: 'klien', klien_id: KB, status: 'nonaktif', ds_id: null, kode_mtr: null }, // tanpa nama: memakai email
    { email: 'c@x.test', nama: 'Tim C', peran: 'klien', klien_id: KA, status: 'aktif', ds_id: null, kode_mtr: null }, // spasi di tepi nama dirapikan
  ])
  assert.equal((await q(`select count(*)::int as n from riders where peran = 'super_admin'`))[0].n, 1) // orang lain tidak tersentuh
  assert.equal((await q(`select to_regclass('public.akun_klien') as t`))[0].t, null)
  assert.equal((await q(`select count(*)::int as n from pg_proc where proname in ('akun_klien_jaga', 'riders_tolak_email_klien')`))[0].n, 0)
  assert.equal((await q(`select count(*)::int as n from pg_trigger where tgname in ('akun_klien_jaga_t', 'riders_tolak_email_klien_t')`))[0].n, 0)

  // akun yang dipindah langsung berfungsi: klien aktif mengenali kliennya, yang nonaktif tidak, dan keduanya bukan "orang ORCA"
  await db.exec('grant select, insert, update, delete on all tables in schema public to authenticated')
  const sebagai = async (email, sql) => {
    await db.exec(`reset role; select set_config('request.jwt.claims', '${JSON.stringify({ email })}', false); set role authenticated`)
    try { return (await db.query(sql)).rows[0] } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
  }
  assert.equal((await sebagai('a@x.test', 'select klien_saya() as k')).k, KA)
  assert.equal((await sebagai('b@x.test', 'select klien_saya() as k')).k, null)
  const ident = await sebagai('a@x.test', 'select me() as me, my_peran() as peran, is_super() as super')
  assert.deepEqual({ ...ident }, { me: null, peran: null, super: false })
  await db.close()
})
