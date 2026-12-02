// Menu Clock-in BO: sinkron clock-in rider dari API backoffice Dash (otomatis berkala; tombol "Sinkron sekarang" untuk menarik manual bila sinkron terputus),
// pasangkan hub baru ke DS (atau buat DS baru), lihat ringkasan, dan atur jam shift untuk menilai tepat waktu. BO adalah sumber daftar DS.
// Yang disimpan hanya kode mitra, hub, jam masuk dan keluar (NIK, nama, selfie, dan GPS tidak dibawa). Penilaian shift dan tepat waktu dilakukan Orca, bukan BO.
import { useEffect, useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { sb, today, addDays, hari, tanggal, useRows, ok, toast, Err, Field, InputJam, Kosong, Select, usePage, Pagination, toCsv, download } from './lib'
import { persenBo, teksPersen, type AktualBo } from './aktual-bo'
import { SelShift } from './aktual-bo-ui'
import { DaftarClockin } from './kehadiran-bo-daftar'
import { RiwayatKoreksiClockin } from './kehadiran-bo-koreksi'

const BARU = '__baru__'
const RENTANG_UNDUH = [
  { value: 'tgl', label: 'Tanggal yang dipilih' },
  { value: '7', label: '7 hari terakhir' },
  { value: '30', label: '30 hari terakhir' },
  { value: '90', label: '3 bulan terakhir' },
  { value: 'bebas', label: 'Pilih tanggal sendiri' },
]

type Ds = { id: string; nama: string; hub_bo: string | null }
type Atur = { mulai_pagi: string; mulai_tengah: string; mulai_siang: string; toleransi_menit: number; batas_pagi: string; batas_tengah: string }
type Sinkron = { sinkron_terakhir: string | null; sinkron_status: 'berhasil' | 'gagal' | null; sinkron_pesan: string | null }
type Hasil = { rentang?: { dari: string; sampai: string }; ditarik: number; baris_baru: number; baris_diperbarui: number; ds_dibuat: number; ds_dipasang: number; rider_baru?: number }
type Perlu = { hub: string; baris: number }
type HasilHp = { butuh: number; dibaca: number; ditemukan: number; terisi: number }

const waktuWib = (iso: string) => new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const kunci = (s: string) => new Set((s.toLowerCase().replace(/dark store|toko sapa|alfagift|^ds /g, ' ').match(/[a-z]+/g) ?? []).filter((x) => !['ds', 'kso', 'store'].includes(x)))
const mirip = (a: string, b: string) => {
  const x = kunci(a), y = kunci(b)
  const irisan = [...x].filter((k) => y.has(k)).length
  return irisan / ([...new Set([...x, ...y])].length || 1)
}

// Unduh actual vs budget per tanggal, per DS, dan per shift untuk satu rentang (semua DS, bukan hanya halaman yang tampil). Rentang dibatasi 92 hari oleh aktual_bo.
async function unduhRingkasan(dari: string, sampai: string) {
  const { data, error } = await sb.rpc('aktual_bo', { p_dari: dari, p_sampai: sampai })
  if (error) return toast(error.message)
  const baris = ((data ?? []) as AktualBo[]).sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.ds_nama.localeCompare(b.ds_nama))
  if (!baris.length) return toast('Tidak ada data kehadiran BO pada rentang ini')
  download(`actual-vs-budget_${dari}_${sampai}.csv`, toCsv(baris.map((r) => ({
    tanggal: r.tanggal, ds: r.ds_nama,
    budget_total: r.kebutuhan, actual_total: r.hadir, selisih_total: r.hadir - r.kebutuhan, tepat_total: r.tepat, tepat_persen: teksPersen(persenBo(r.tepat, r.hadir)),
    budget_pagi: r.b_pagi, actual_pagi: r.h_pagi, selisih_pagi: r.h_pagi - r.b_pagi, tepat_pagi: r.t_pagi,
    budget_middle: r.b_tengah, actual_middle: r.h_tengah, selisih_middle: r.h_tengah - r.b_tengah, tepat_middle: r.t_tengah,
    budget_siang: r.b_siang, actual_siang: r.h_siang, selisih_siang: r.h_siang - r.b_siang, tepat_siang: r.t_siang,
    belum_ada_di_orca: r.tanpa_orca,
  }))))
}

// bacaSaja = tampilan Arcon: hanya melihat clock-in DS yang dipegangnya (datanya sudah dibatasi database); sinkron manual dan ubah jam shift hanya Super-admin
export function KehadiranBo({ bacaSaja = false }: { bacaSaja?: boolean }) {
  const dsl = useRows<Ds>(() => sb.from('ds').select('id,nama,hub_bo').order('nama'), [])
  const st = useRows<Sinkron>(() => sb.from('pengaturan_kehadiran').select('sinkron_terakhir,sinkron_status,sinkron_pesan').eq('id', 1), [])
  const status = st.rows[0]
  const [sibuk, setSibuk] = useState(false)
  const [perlu, setPerlu] = useState<Perlu[] | null>(null)
  const [peta, setPeta] = useState<Record<string, string>>({})
  const [hasil, setHasil] = useState<Hasil | null>(null)
  const [sibukHp, setSibukHp] = useState(false)
  const [hasilHp, setHasilHp] = useState<HasilHp | null>(null)

  // Hub baru dari BO: usulan DS yang namanya mirip dan belum terhubung
  const hubs = useMemo(() => (perlu ?? []).map((h) => {
    const kandidat = dsl.rows.filter((d) => !d.hub_bo).map((d) => ({ d, skor: mirip(h.hub, d.nama) })).sort((a, b) => b.skor - a.skor)[0]
    return { ...h, usulan: kandidat && kandidat.skor >= 0.5 ? kandidat.d : undefined }
  }), [perlu, dsl.rows])
  useEffect(() => { setPeta(Object.fromEntries(hubs.map((h) => [h.hub, h.usulan?.id ?? BARU]))) }, [hubs])
  const dipilih = Object.values(peta).filter((v) => v !== BARU)
  const ganda = dipilih.length !== new Set(dipilih).size

  // Ringkasan per DS dan per shift untuk satu hari (14 hari terakhir), dinilai Orca dari clock-in BO (aktual_bo, migrasi 0065)
  const hariIni = today()
  const [tgl, setTgl] = useState(hariIni)
  const tglOpsi = Array.from({ length: 14 }, (_, i) => addDays(hariIni, -i))
  const ring = useRows<AktualBo>(() => sb.rpc('aktual_bo', { p_dari: tgl, p_sampai: tgl }), [tgl])
  const barisTgl = ring.rows
  // Periode unduhan sendiri (tidak ikut tanggal tabel): tanggal tabel, 7/30/90 hari terakhir, atau rentang bebas
  const [rUnduh, setRUnduh] = useState('tgl')
  const [uDari, setUDari] = useState(addDays(hariIni, -6))
  const [uSampai, setUSampai] = useState(hariIni)
  const [mengunduh, setMengunduh] = useState(false)
  const [u1, u2] = rUnduh === 'tgl' ? [tgl, tgl] : rUnduh === 'bebas' ? [uDari, uSampai] : [addDays(hariIni, 1 - Number(rUnduh)), hariIni]
  const salahUnduh = !u1 || !u2 || u1 > u2 || (new Date(u2).getTime() - new Date(u1).getTime()) / 864e5 > 92
  const unduh = async () => { setMengunduh(true); try { await unduhRingkasan(u1, u2) } finally { setMengunduh(false) } }
  const pg = usePage(barisTgl, [tgl])

  // Tanpa pasangan: hub baru ditanyakan dulu. Dengan pasangan (peta): hub dipasangkan atau dibuatkan DS baru, lalu data disimpan.
  const sinkron = async (pasang?: Record<string, string>) => {
    setSibuk(true)
    setHasil(null)
    const { data, error } = await sb.functions.invoke('tarik-kehadiran-bo', { body: pasang ? { peta: pasang } : {} })
    setSibuk(false)
    st.reload()
    if (error || data?.error) return toast(data?.error ?? 'Sinkron belum bisa dijalankan. Coba lagi.')
    if (data.perlu_pasangan) return setPerlu(data.perlu_pasangan as Perlu[])
    setPerlu(null)
    setHasil(data as Hasil)
    toast.ok('Dash Attendance tersinkron')
    dsl.reload()
    ring.reload()
  }
  // Isi nomor HP rider aktif yang masih kosong dari daftar mitra BO (hanya mengisi yang kosong, tidak menimpa)
  const isiHp = async () => {
    setSibukHp(true)
    setHasilHp(null)
    const { data, error } = await sb.functions.invoke('tarik-hp-bo', { body: {} })
    setSibukHp(false)
    if (error || data?.error) return toast(data?.error ?? 'Nomor HP belum bisa diisi. Coba lagi.')
    setHasilHp(data as HasilHp)
    toast.ok(`${(data as HasilHp).terisi} nomor HP terisi`)
  }
  const lanjut = () => sinkron(Object.fromEntries(Object.entries(peta).filter(([, v]) => v !== BARU)))

  return (
    <div className="w-full space-y-4">
      <Err msg={dsl.err || ring.err || st.err} />
      <div className="card !mb-0 space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1">
            <b className="block">Sinkron clock-in dari BO</b>
            <p className="text-xs text-muted-foreground">
              {status?.sinkron_terakhir
                ? <>Sinkron terakhir {waktuWib(status.sinkron_terakhir)}: <span className={status.sinkron_status === 'gagal' ? 'text-danger' : 'text-success'}>{status.sinkron_status === 'gagal' ? 'gagal' : 'berhasil'}</span>{status.sinkron_pesan ? ` · ${status.sinkron_pesan}` : ''}</>
                : 'Belum pernah sinkron.'}
              {!bacaSaja && ' Data ditarik otomatis; tarik manual bila terputus (aman diulang).'}
            </p>
            {bacaSaja && <p className="text-xs text-muted-foreground">Dash Attendance untuk DS yang Anda pegang. Sinkron manual dilakukan Super-admin.</p>}
          </div>
          {!bacaSaja && (
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn" title="Tarik clock-in 3 hari terakhir dari BO. Rider baru ditambahkan otomatis sebagai rider aktif." disabled={sibuk || !!perlu} onClick={() => void sinkron()}>{sibuk ? 'Menarik data…' : 'Sinkron sekarang'}</button>
              <button className="btn2" title="Isi nomor HP rider aktif yang masih kosong dari daftar mitra BO (cocok lewat Kode MTR). Nomor yang sudah ada tidak ditimpa." disabled={sibukHp} onClick={() => void isiHp()}>{sibukHp ? 'Mencari nomor di BO…' : 'Isi nomor HP dari BO'}</button>
            </div>
          )}
        </div>
        {!bacaSaja && hasilHp && (
          <p className="rounded-md bg-success-soft p-3 text-sm text-success">
            <b>{hasilHp.terisi.toLocaleString('id-ID')} nomor HP terisi</b> dari {hasilHp.butuh.toLocaleString('id-ID')} rider aktif yang belum punya nomor. {hasilHp.ditemukan.toLocaleString('id-ID')} ada nomornya di BO; sisanya belum punya nomor di BO atau tidak ada di daftar mitra BO.
          </p>
        )}
        {perlu && (
          <div className="space-y-3">
            <p className="text-sm"><b>{perlu.length}</b> hub baru dari BO belum punya DS di Orca. Pasangkan ke DS yang sudah ada, atau buat DS baru, lalu lanjutkan.</p>
            <div className="overflow-x-auto">
              <table className="tbl w-full text-sm">
                <thead><tr><th>Hub di BO</th><th>Baris</th><th>Dipasangkan ke DS di Orca</th></tr></thead>
                <tbody>
                  {hubs.map((h) => (
                    <tr key={h.hub}>
                      <td>{h.hub}</td>
                      <td>{h.baris}</td>
                      <td>
                        <Select className="min-w-72" value={peta[h.hub] ?? BARU} onChange={(v) => setPeta({ ...peta, [h.hub]: v })}
                          opsi={[{ value: BARU, label: 'Buat DS baru (budget 0)' }, ...dsl.rows.filter((d) => !d.hub_bo).map((d) => ({ value: d.id, label: `${d.nama}${h.usulan?.id === d.id ? ' (usulan)' : ''}` }))]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {ganda && <p className="text-sm text-danger">Satu DS dipilih untuk lebih dari satu hub. Perbaiki dulu.</p>}
            <p className="text-xs text-muted-foreground">DS yang dipasangkan memakai nama hub BO (jadwal, captain, riwayat tetap). Hub tanpa DS dibuatkan DS baru dengan budget 0; isi di Hub Control.</p>
            <div className="flex gap-2">
              <button className="btn" disabled={sibuk || ganda} onClick={() => void lanjut()}>{sibuk ? 'Menyimpan…' : 'Lanjutkan sinkron'}</button>
              <button className="btn2" disabled={sibuk} onClick={() => setPerlu(null)}>Batal</button>
            </div>
          </div>
        )}
        {hasil && (
          <div className="space-y-1 rounded-md bg-success-soft p-3 text-sm text-success">
            <b className="block">Selesai{hasil.rentang ? ` · ${tanggal(hasil.rentang.dari)} s/d ${tanggal(hasil.rentang.sampai)}` : ''}</b>
            <p>
              {hasil.ditarik.toLocaleString('id-ID')} clock-in ditarik dari BO: <b>{hasil.baris_baru.toLocaleString('id-ID')} baru</b> disimpan, {hasil.baris_diperbarui.toLocaleString('id-ID')} diperbarui (jam clock-out terisi), {Math.max(0, hasil.ditarik - hasil.baris_baru - hasil.baris_diperbarui).toLocaleString('id-ID')} sudah ada dan tidak berubah.
            </p>
            {(hasil.rider_baru ?? 0) > 0 && <p><b>{hasil.rider_baru} rider baru</b> ditambahkan sebagai rider aktif. Captain: nonaktifkan yang sudah resign.</p>}
            <p>
              Hub BO: {hasil.ds_dipasang} dicocokkan ke DS lama, <b>{hasil.ds_dibuat} DS baru dibuat</b>.
              {hasil.ds_dibuat > 0 ? ' Budget DS baru masih 0: isi di Hub Control dan pastikan bukan DS lama dengan nama lain.' : ''}
            </p>
          </div>
        )}
      </div>

      <div className="card !mb-0">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <b className="flex-1">Ringkasan clock-in per shift</b>
          <Select className="w-56" value={tgl} onChange={setTgl} opsi={tglOpsi.map((t) => ({ value: t, label: t === hariIni ? `${hari(t)} (hari ini)` : hari(t) }))} />
        </div>
        <div className="mb-3 flex flex-wrap items-end gap-3 border-b border-border pb-3">
          <div><span className="mb-1 block text-xs text-muted-foreground">Periode unduhan</span><Select className="w-52" value={rUnduh} onChange={setRUnduh} opsi={RENTANG_UNDUH} /></div>
          {rUnduh === 'bebas' && (
            <>
              <div><span className="mb-1 block text-xs text-muted-foreground">Dari</span><input type="date" className="inp !w-40" value={uDari} max={hariIni} onChange={(e) => setUDari(e.target.value)} /></div>
              <div><span className="mb-1 block text-xs text-muted-foreground">Sampai</span><input type="date" className="inp !w-40" value={uSampai} max={hariIni} onChange={(e) => setUSampai(e.target.value)} /></div>
            </>
          )}
          <button className="btn2 inline-flex items-center gap-2" disabled={salahUnduh || mengunduh} onClick={unduh}><Download size={14} />{mengunduh ? 'Menyiapkan…' : 'Unduh CSV'}</button>
          <span className="pb-2 text-xs text-muted-foreground">{salahUnduh ? 'Periksa tanggal (maksimal 92 hari).' : `${tanggal(u1)} s/d ${tanggal(u2)}: budget, actual, selisih, dan tepat waktu per DS per shift`}</span>
        </div>
        {!barisTgl.length ? (
          <Kosong teks="Belum ada data kehadiran BO di tanggal ini" hint="Tekan Sinkron sekarang di atas, atau pilih tanggal lain (14 hari terakhir)." />
        ) : (
          <>
            <p className="mb-2 text-xs text-muted-foreground">
              {barisTgl.length} DS · {barisTgl.reduce((a, r) => a + r.hadir, 0)} rider clock-in · tepat waktu {teksPersen(persenBo(barisTgl.reduce((a, r) => a + r.tepat, 0), barisTgl.reduce((a, r) => a + r.hadir, 0)))}
            </p>
            <div className="overflow-x-auto">
              <table className="tbl w-full text-sm">
                <thead><tr><th>DS</th><th className="text-center">Pagi</th><th className="text-center">Middle</th><th className="text-center">Siang</th><th>Tepat waktu</th><th>Catatan</th></tr></thead>
                <tbody>
                  {pg.rows.map((r) => (
                    <tr key={r.ds_id}>
                      <td>{r.ds_nama}</td>
                      <SelShift b={r.b_pagi} h={r.h_pagi} t={r.t_pagi} />
                      <SelShift b={r.b_tengah} h={r.h_tengah} t={r.t_tengah} />
                      <SelShift b={r.b_siang} h={r.h_siang} t={r.t_siang} />
                      <td>{teksPersen(persenBo(r.tepat, r.hadir))}</td>
                      <td className="text-xs text-warning">
                        {r.kebutuhan === 0 && <span className="mr-2">budget belum diisi</span>}
                        {r.tanpa_orca > 0 && <span>{r.tanpa_orca} belum ada di Orca</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3"><Pagination {...pg} /></div>
            <p className="mt-2 text-xs text-muted-foreground">
              Tiap shift: clock-in / budget, dan yang tepat waktu. Shift dibaca dari laporan Captain, lalu jadwal, lalu jam masuk.
            </p>
          </>
        )}
      </div>

      <DaftarClockin ds={dsl.rows} />
      <RiwayatKoreksiClockin />

      <JamShift bacaSaja={bacaSaja} />
    </div>
  )
}

// Jam mulai tiap shift dan toleransi untuk menilai tepat waktu; batas jam untuk menentukan shift rider yang tidak terjadwal
function JamShift({ bacaSaja }: { bacaSaja: boolean }) {
  const p = useRows<Atur>(() => sb.from('pengaturan_kehadiran').select('mulai_pagi,mulai_tengah,mulai_siang,toleransi_menit,batas_pagi,batas_tengah').eq('id', 1), [])
  const simpanan = p.rows[0]
  const [f, setF] = useState<Atur | null>(null)
  const [sibuk, setSibuk] = useState(false)
  useEffect(() => { if (simpanan) setF(simpanan) }, [simpanan])
  if (!f || !simpanan) return null
  const jam = /^([01]\d|2[0-3]):[0-5]\d$/
  const salah = ![f.mulai_pagi, f.mulai_tengah, f.mulai_siang, f.batas_pagi, f.batas_tengah].every((x) => jam.test(x)) || !(f.toleransi_menit >= 0 && f.toleransi_menit <= 60)
  const berubah = JSON.stringify(f) !== JSON.stringify(simpanan)
  const simpan = async () => {
    setSibuk(true)
    const berhasil = await ok(sb.from('pengaturan_kehadiran').update({ ...f, diubah: new Date().toISOString() }).eq('id', 1))
    setSibuk(false)
    if (berhasil) { toast.ok('Jam shift tersimpan'); p.reload() }
  }
  const kolom = (label: string, k: keyof Atur, hint?: string) => (
    <Field label={label} hint={hint}><InputJam value={String(f[k])} disabled={bacaSaja} onChange={(v) => setF({ ...f, [k]: v })} /></Field>
  )
  return (
    <details className="card !mb-0 space-y-3">
      <summary className="cursor-pointer font-bold">Jam shift dan tepat waktu <span className="ml-1 text-xs font-normal text-muted-foreground">jam lokal hub; tepat bila clock-in paling lambat jam mulai + toleransi</span></summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        {kolom('Mulai pagi', 'mulai_pagi')}
        {kolom('Mulai Middle', 'mulai_tengah')}
        {kolom('Mulai siang', 'mulai_siang')}
        <Field label="Toleransi (menit)"><input type="number" min={0} max={60} className="inp !w-24" value={f.toleransi_menit} disabled={bacaSaja} onChange={(e) => setF({ ...f, toleransi_menit: Number(e.target.value) })} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {kolom('Pagi paling lambat clock-in', 'batas_pagi', 'Rider tidak terjadwal yang clock-in sampai jam ini dihitung shift pagi.')}
        {kolom('Middle paling lambat clock-in', 'batas_tengah', 'Setelah itu dihitung shift siang.')}
      </div>
      {salah && <p className="text-xs text-danger">Periksa jam (jam:menit) dan toleransi 0–60 menit.</p>}
      {bacaSaja ? <p className="text-xs text-muted-foreground">Hanya Super-admin yang bisa mengubah jam ini.</p> : <button className="btn" disabled={sibuk || salah || !berubah} onClick={simpan}>{sibuk ? 'Menyimpan…' : 'Simpan'}</button>}
    </details>
  )
}
