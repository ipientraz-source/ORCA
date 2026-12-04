// Menu Dash Attendance di akun klien: kehadiran rider di toko milik klien itu, lengkap seperti Dash Attendance di Dash: ringkasan rider masuk dibanding
// kebutuhan (budget) per toko per hari dan per shift, serta daftar clock-in per rider. Hanya membaca. Yang tampil hanya KODE MITRA rider (nama tidak dibuka).
// Datanya dari fungsi database kehadiran_klien_ringkasan dan kehadiran_klien_daftar (migrasi 0097); pembatasan ke toko klien dijaga di sana, bukan di sini.
import { useEffect, useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { sb, today, addDays, tanggal, useRows, usePage, Pagination, Select, Field, Err, Kosong, toCsv, download, toast } from './lib'
import { persenBo, teksPersen } from './aktual-bo'
import { SelShift } from './aktual-bo-ui'

type Toko = { id: string; nama: string; kode_toko: string | null }
type Ringkas = {
  tanggal: string; ds_id: string; ds_nama: string; kebutuhan: number; terpenuhi: number; hadir: number; tepat: number
  b_pagi: number; h_pagi: number; t_pagi: number; b_tengah: number; h_tengah: number; t_tengah: number; b_siang: number; h_siang: number; t_siang: number
}
type Shift = 'pagi' | 'tengah' | 'siang'
type Clock = { total: number; tanggal: string; ds_id: string; ds_nama: string; kode_mtr: string; masuk_lokal: string; zona: string; keluar_lokal: string | null; shift: Shift; tepat: boolean; singkat: boolean }

const MAKS_HARI = 92
const MAKS_UNDUH = 10000
const NAMA_SHIFT: Record<Shift, string> = { pagi: 'Pagi', tengah: 'Middle', siang: 'Siang' }
const RENTANG = [
  { value: '1', label: 'Hari ini' }, { value: '7', label: '7 hari terakhir' }, { value: '30', label: '30 hari terakhir' },
  { value: '90', label: '3 bulan terakhir' }, { value: 'bebas', label: 'Pilih tanggal sendiri' },
]
const kosong = Promise.resolve({ data: [], error: null })
const jam = (t: string) => t.slice(0, 5)
const keluarTeks = (k: string, tglMasuk: string) => (k.slice(0, 10) === tglMasuk ? k.slice(11, 16) : `${tanggal(k.slice(0, 10))} ${k.slice(11, 16)}`)

export function AttendanceKlien({ klienId }: { klienId: string }) {
  const hariIni = today()
  const [rentang, setRentang] = useState('7')
  const [kDari, setKDari] = useState(addDays(hariIni, -6))
  const [kSampai, setKSampai] = useState(hariIni)
  const [toko, setToko] = useState<string[]>([])
  const [fShift, setFShift] = useState('')
  const [fStatus, setFStatus] = useState('')
  const [cari, setCari] = useState('')
  const [cariPakai, setCariPakai] = useState('')
  const [ukuran, setUkuran] = useState(50)
  const [mengunduh, setMengunduh] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setCariPakai(cari.trim()), 350)
    return () => clearTimeout(t)
  }, [cari])

  const bebas = rentang === 'bebas'
  const [dari, sampai] = bebas ? [kDari, kSampai] : [addDays(hariIni, 1 - Number(rentang)), hariIni]
  const salah = bebas && (!dari || !sampai || dari > sampai || (Date.parse(sampai) - Date.parse(dari)) / 864e5 >= MAKS_HARI)
  const ds = toko.length ? toko : null

  const tokoKlien = useRows<Toko>(() => sb.rpc('toko_klien', { p_klien: klienId }), [klienId]) // lewat fungsi: akun klien tidak membaca tabel ds
  const ring = useRows<Ringkas>(() => (salah ? kosong : sb.rpc('kehadiran_klien_ringkasan', { p_klien: klienId, p_dari: dari, p_sampai: sampai, p_ds: ds })), [klienId, dari, sampai, toko, salah])
  const pgRing = usePage(ring.rows, [klienId, dari, sampai, toko])

  // Ganti penyaring = kembali ke halaman 1; halaman tersimpan bersama kunci penyaringnya
  const kunci = [klienId, dari, sampai, toko.join(','), fShift, fStatus, cariPakai, ukuran].join('|')
  const [h, setH] = useState({ kunci, hal: 0 })
  const hal = h.kunci === kunci ? h.hal : 0
  const panggil = (limit: number, offset: number) => sb.rpc('kehadiran_klien_daftar', {
    p_klien: klienId, p_dari: dari, p_sampai: sampai, p_ds: ds, p_shift: fShift || null, p_status: fStatus || null, p_cari: cariPakai || null, p_limit: limit, p_offset: offset,
  })
  const daftar = useRows<Clock>(() => (salah ? kosong : panggil(ukuran, hal * ukuran)), [kunci, hal, salah])
  const total = Number(daftar.rows[0]?.total ?? 0)
  const halaman = Math.max(1, Math.ceil(total / ukuran))

  const sum = useMemo(() => ring.rows.reduce((a, r) => ({ b: a.b + r.kebutuhan, t: a.t + r.terpenuhi, h: a.h + r.hadir, p: a.p + r.tepat }), { b: 0, t: 0, h: 0, p: 0 }), [ring.rows])

  async function unduh() {
    setMengunduh(true)
    try {
      const semua: Clock[] = []
      for (let off = 0; off < Math.min(total, MAKS_UNDUH); off += 1000) {
        const { data, error } = await panggil(1000, off)
        if (error) return toast(error.message)
        semua.push(...((data ?? []) as Clock[]))
      }
      download(`attendance-${dari}-${sampai}.csv`, toCsv(semua.map((r) => ({
        Tanggal: r.tanggal, Toko: r.ds_nama, 'Kode mitra': r.kode_mtr, 'Clock-in': jam(r.masuk_lokal), Zona: r.zona, 'Clock-out': r.keluar_lokal ? keluarTeks(r.keluar_lokal, r.tanggal) : '',
        Shift: NAMA_SHIFT[r.shift], Status: r.singkat ? 'Tidak dihitung (kurang dari 3 jam)' : r.tepat ? 'Ontime' : 'Late',
      }))))
      if (total > MAKS_UNDUH) toast(`Unduhan dibatasi ${MAKS_UNDUH.toLocaleString('id-ID')} baris pertama dari ${total.toLocaleString('id-ID')}. Persempit rentang atau toko untuk sisanya.`)
    } finally {
      setMengunduh(false)
    }
  }

  const galat = tokoKlien.err || ring.err
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Kehadiran rider di toko Anda, dicatat Dash. Hanya kode mitra rider yang ditampilkan.</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Rentang"><Select className="w-52 max-w-full" value={rentang} onChange={setRentang} opsi={RENTANG} /></Field>
        {bebas && (
          <>
            <Field label="Dari"><input type="date" className="inp" value={kDari} max={hariIni} onChange={(e) => setKDari(e.target.value)} /></Field>
            <Field label="Sampai"><input type="date" className="inp" value={kSampai} max={hariIni} onChange={(e) => setKSampai(e.target.value)} /></Field>
          </>
        )}
        <Field label="Toko">
          <Select className="w-64 max-w-full" multi value={toko} onChange={setToko} placeholder={`Semua toko (${tokoKlien.rows.length})`} opsi={tokoKlien.rows.map((d) => ({ value: d.id, label: d.kode_toko ? `${d.nama} · ${d.kode_toko}` : d.nama }))} />
        </Field>
      </div>
      {salah && <p className="text-sm text-danger">Rentang tanggal tidak valid. Tanggal awal tidak boleh setelah tanggal akhir, dan paling lama {MAKS_HARI} hari.</p>}
      <Err msg={galat} />

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card !py-3"><div className="text-sm text-muted-foreground">Fulfillment rider</div><div className="text-2xl font-bold leading-tight">{teksPersen(persenBo(sum.t, sum.b))}</div>
          <div className="text-xs text-muted-foreground">{sum.t.toLocaleString('id-ID')} dari {sum.b.toLocaleString('id-ID')} rider yang dibutuhkan (budget)</div></div>
        <div className="card !py-3"><div className="text-sm text-muted-foreground">Rider hadir</div><div className="text-2xl font-bold leading-tight">{sum.h.toLocaleString('id-ID')}</div>
          <div className="text-xs text-muted-foreground">clock-in sah per shift di rentang ini</div></div>
        <div className="card !py-3"><div className="text-sm text-muted-foreground">Ontime masuk</div><div className="text-2xl font-bold leading-tight">{teksPersen(persenBo(sum.p, sum.h))}</div>
          <div className="text-xs text-muted-foreground">{sum.p.toLocaleString('id-ID')} dari {sum.h.toLocaleString('id-ID')} rider yang hadir</div></div>
      </div>

      <div className="card space-y-3">
        <b>Rider masuk per toko per shift</b>
        {!ring.rows.length ? <Kosong teks="Belum ada data kehadiran di rentang ini" hint="Pilih rentang atau toko lain." /> : (
          <>
            <div className="overflow-x-auto">
              <table className="tbl w-full text-sm">
                <thead><tr><th>Tanggal</th><th>Toko</th><th className="text-center">Pagi</th><th className="text-center">Middle</th><th className="text-center">Siang</th><th>Fulfillment</th><th>Ontime</th></tr></thead>
                <tbody>
                  {pgRing.rows.map((r) => (
                    <tr key={r.tanggal + r.ds_id}>
                      <td className="whitespace-nowrap">{tanggal(r.tanggal)}</td>
                      <td>{r.ds_nama}</td>
                      <SelShift b={r.b_pagi} h={r.h_pagi} t={r.t_pagi} label="ontime" />
                      <SelShift b={r.b_tengah} h={r.h_tengah} t={r.t_tengah} label="ontime" />
                      <SelShift b={r.b_siang} h={r.h_siang} t={r.t_siang} label="ontime" />
                      <td>{teksPersen(persenBo(r.terpenuhi, r.kebutuhan))}</td>
                      <td>{teksPersen(persenBo(r.tepat, r.hadir))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination {...pgRing} />
            <p className="text-[11px] text-muted-foreground">Tiap shift: rider masuk / rider yang dibutuhkan (budget), dan yang ontime. Hijau bila kebutuhan terpenuhi, kuning bila kurang. Fulfillment dibatasi sebesar kebutuhan per shift. Hari yang belum berjalan tidak dihitung.</p>
          </>
        )}
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <b className="flex-1">Daftar clock-in per rider</b>
          <Field label="Cari kode mitra"><input className="inp w-44" value={cari} onChange={(e) => setCari(e.target.value)} placeholder="mis. MTR9000" /></Field>
          <Field label="Shift"><Select className="w-36" value={fShift} onChange={setFShift} opsi={[{ value: '', label: 'Semua shift' }, ...(['pagi', 'tengah', 'siang'] as Shift[]).map((s) => ({ value: s, label: NAMA_SHIFT[s] }))]} /></Field>
          <Field label="Status"><Select className="w-40" value={fStatus} onChange={setFStatus} opsi={[{ value: '', label: 'Semua status' }, { value: 'tepat', label: 'Ontime' }, { value: 'telat', label: 'Late' }]} /></Field>
          <button className="btn2 inline-flex items-center gap-2" disabled={!total || mengunduh} onClick={unduh}><Download size={14} />{mengunduh ? 'Menyiapkan…' : 'Unduh CSV'}</button>
        </div>
        {daftar.err ? <Err msg={daftar.err} /> : !daftar.rows.length ? <Kosong teks="Tidak ada clock-in yang cocok" hint="Ubah rentang, toko, atau penyaring di atas." /> : (
          <div className="overflow-x-auto">
            <table className="tbl w-full text-sm">
              <thead><tr><th>Tanggal</th><th>Toko</th><th>Kode mitra</th><th>Clock-in</th><th>Clock-out</th><th>Shift</th><th>Status</th></tr></thead>
              <tbody>
                {daftar.rows.map((r) => (
                  <tr key={`${r.tanggal}|${r.ds_id}|${r.kode_mtr}|${r.masuk_lokal}`}>
                    <td className="whitespace-nowrap">{tanggal(r.tanggal)}</td>
                    <td>{r.ds_nama}</td>
                    <td className="font-mono text-xs">{r.kode_mtr}</td>
                    <td className="whitespace-nowrap">{jam(r.masuk_lokal)} <span className="text-xs text-muted-foreground">{r.zona}</span></td>
                    <td className="whitespace-nowrap">{r.keluar_lokal ? keluarTeks(r.keluar_lokal, r.tanggal) : <span className="text-muted-foreground">–</span>}</td>
                    <td>{NAMA_SHIFT[r.shift]}</td>
                    <td className={r.singkat ? 'text-muted-foreground' : r.tepat ? 'text-success' : 'text-danger'} title={r.singkat ? 'Bekerja kurang dari 3 jam: tidak dihitung masuk' : undefined}>{r.singkat ? 'Tidak dihitung (< 3 jam)' : r.tepat ? 'Ontime' : 'Late'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">{total ? `${(hal * ukuran + 1).toLocaleString('id-ID')}–${Math.min((hal + 1) * ukuran, total).toLocaleString('id-ID')} dari ${total.toLocaleString('id-ID')} clock-in` : 'Tidak ada clock-in'}</span>
          <div className="flex flex-wrap items-center gap-2">
            <Select className="w-28" lebarMin={120} value={String(ukuran)} onChange={(v) => setUkuran(Number(v))} opsi={[25, 50, 100, 200].map((n) => ({ value: String(n), label: `${n} baris` }))} />
            <button className="btn2" disabled={hal === 0} onClick={() => setH({ kunci, hal: hal - 1 })}>Sebelumnya</button>
            <span className="text-muted-foreground">Hal {(hal + 1).toLocaleString('id-ID')} / {halaman.toLocaleString('id-ID')}</span>
            <button className="btn2" disabled={hal + 1 >= halaman} onClick={() => setH({ kunci, hal: hal + 1 })}>Berikutnya</button>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">Shift dan status dibaca dari jam masuk. Clock-in yang bekerja kurang dari 3 jam tidak dihitung masuk. Urutan: tanggal terbaru lebih dulu.</p>
      </div>
    </div>
  )
}
