// Order per shift (Super-admin, di Order Report: sumber "Order per shift (estimasi)"): order klien hanya berisi total per rider per hari, jadi di sini ditabrakkan dengan shift dari clock-in BO
// (RPC order_per_shift_rider, migrasi 0094). Rider satu shift = persis. Rider dua shift = ESTIMASI (total hari dibagi menurut rata-rata rider satu shift di DS
// dan hari yang sama, atau sama rata bila tidak ada pembanding). Clock-in kurang dari 3 jam tidak dihitung masuk, jadi ordernya tampil tanpa shift.
import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { sb, useRows, Err, Kosong, Field, Select, usePage, Pagination, toCsv, download, today, addDays, tanggal } from './lib'
import { InputTanggal } from './tanggal'
import { ambilSemua } from './laporan-order'

type Klien = { id: string; nama: string }
type Baris = { tanggal: string; ds_id: string; ds_nama: string; kode_mtr: string; rider_nama: string | null; shift: string | null; selesai: number; selesai_hari: number; jml_shift: number; dasar: 'persis' | 'estimasi' | 'tanpa_shift' }
type RiderHari = { key: string; tanggal: string; ds_id: string; ds_nama: string; kode_mtr: string; nama: string | null; pagi: number | null; tengah: number | null; siang: number | null; total: number; dasar: Baris['dasar'] }

const MAKS_HARI = 92 // batas order_per_shift_rider
const PRESET = [
  { k: '7', label: '7 hari terakhir', dari: () => addDays(today(), -6) },
  { k: '14', label: '14 hari terakhir', dari: () => addDays(today(), -13) },
  { k: '30', label: '30 hari terakhir', dari: () => addDays(today(), -29) },
  { k: 'bulan', label: 'Bulan ini', dari: () => today().slice(0, 8) + '01' },
] as const

export function OrderPerShift({ klien }: { klien: Klien }) {
  const hariIni = today()
  const [preset, setPreset] = useState<string>('14')
  const [d1, setD1] = useState(addDays(hariIni, -13))
  const [d2, setD2] = useState(hariIni)
  const [fDs, setFDs] = useState<string[]>([]) // kosong = semua toko klien
  const [kata, setKata] = useState('')
  const hariRentang = Math.round((Date.parse(d2) - Date.parse(d1)) / 86400000) + 1
  const salah = d1 > d2 ? 'Tanggal awal harus sebelum tanggal akhir.' : hariRentang > MAKS_HARI ? `Rentang maksimal ${MAKS_HARI} hari.` : ''
  const kosong = Promise.resolve({ data: [], error: null })
  const ds = useRows<{ id: string; nama: string }>(() => sb.from('ds').select('id,nama').eq('klien_id', klien.id).order('nama'), [klien.id])
  const data = useRows<Baris>(
    () => (salah ? kosong : ambilSemua<Baris>((a, b) => sb.rpc('order_per_shift_rider', { p_dari: d1, p_sampai: d2 })
      .order('tanggal', { ascending: false }).order('ds_nama').order('ds_id').order('kode_mtr').order('shift', { nullsFirst: true }).range(a, b))),
    [d1, d2, salah],
  )

  // satu baris per rider per hari (kolom pagi, middle, siang); hanya DS milik klien ini
  const baris = useMemo(() => {
    const milik = new Set(ds.rows.map((d) => d.id))
    const m = new Map<string, RiderHari>()
    for (const r of data.rows) {
      if (!milik.has(r.ds_id)) continue
      const key = `${r.tanggal}|${r.ds_id}|${r.kode_mtr}`
      const x = m.get(key) ?? { key, tanggal: r.tanggal, ds_id: r.ds_id, ds_nama: r.ds_nama, kode_mtr: r.kode_mtr, nama: r.rider_nama, pagi: null, tengah: null, siang: null, total: r.selesai_hari, dasar: r.dasar }
      if (r.shift === 'pagi') x.pagi = r.selesai
      else if (r.shift === 'tengah') x.tengah = r.selesai
      else if (r.shift === 'siang') x.siang = r.selesai
      m.set(key, x)
    }
    return [...m.values()]
  }, [data.rows, ds.rows])

  const q = kata.trim().toLowerCase()
  const tampil = baris.filter((x) => (!fDs.length || fDs.includes(x.ds_id)) && (!q || `${x.nama ?? ''} ${x.kode_mtr}`.toLowerCase().includes(q)))
  const pg = usePage(tampil, [d1, d2, fDs, q, klien.id])
  const duaShift = tampil.filter((x) => x.dasar === 'estimasi').length
  const tanpaShift = tampil.filter((x) => x.dasar === 'tanpa_shift').length
  const adaMiddle = tampil.some((x) => x.tengah !== null)
  const sel = (n: number | null, est: boolean) => (n === null ? <span className="text-muted-foreground">–</span> : <span>{est ? '≈ ' : ''}{n}</span>)

  const unduh = () => download(`order-per-shift_${klien.nama}_${d1}_${d2}.csv`, toCsv(tampil.map((x) => ({
    tanggal: x.tanggal, ds: x.ds_nama, rider: x.nama ?? '', kode_mitra: x.kode_mtr, pagi: x.pagi ?? '', middle: x.tengah ?? '', siang: x.siang ?? '',
    total_hari: x.total, keterangan: x.dasar === 'estimasi' ? 'estimasi (dua shift)' : x.dasar === 'tanpa_shift' ? 'tanpa shift BO' : 'persis',
  }))))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div><span className="mb-1 block text-xs text-muted-foreground">Periode</span>
          <Select className="w-48" value={preset} onChange={(k) => { setPreset(k); const p = PRESET.find((x) => x.k === k); if (p) { setD1(p.dari()); setD2(hariIni) } }}
            opsi={[...PRESET.map((p) => ({ value: p.k, label: p.label })), { value: 'bebas', label: 'Pilih tanggal sendiri' }]} />
        </div>
        {preset === 'bebas' && (
          <div><span className="mb-1 block text-xs text-muted-foreground">Tanggal</span>
            <div className="flex items-center gap-2">
              <InputTanggal className="inp" value={d1} max={d2} onChange={(e) => { if (e.target.value) setD1(e.target.value) }} />
              <span>–</span>
              <InputTanggal className="inp" value={d2} min={d1} max={hariIni} onChange={(e) => { if (e.target.value) setD2(e.target.value) }} />
            </div>
          </div>
        )}
        <div><span className="mb-1 block text-xs text-muted-foreground">Toko / DS</span>
          <Select className="w-72 max-w-full" multi cari value={fDs} onChange={setFDs} placeholder="Semua toko klien" opsi={ds.rows.map((d) => ({ value: d.id, label: d.nama }))} />
        </div>
        <div><span className="mb-1 block text-xs text-muted-foreground">Cari rider</span><input className="inp !w-56" placeholder="Nama atau kode mitra" value={kata} onChange={(e) => setKata(e.target.value)} /></div>
        <button className="btn2 ml-auto inline-flex items-center gap-2" onClick={unduh} disabled={!tampil.length}><Download size={14} />Unduh CSV</button>
      </div>
      <Err msg={salah || data.err || ds.err} />
      <div className="card text-xs text-muted-foreground">
        Data order dari klien hanya berisi total per rider per hari, jadi pembagian ke shift memakai clock-in BO. Rider satu shift: angkanya persis. Rider dua shift: <b>estimasi</b> (tanda ≈),
        total hari dibagi menurut rata-rata order rider satu shift di toko dan hari yang sama, atau sama rata bila tidak ada pembanding. Rider yang bekerja kurang dari 3 jam tidak dihitung masuk,
        jadi ordernya tampil tanpa shift.
        {tampil.length > 0 && <span className="ml-1 text-foreground">{tampil.length} rider-hari · {duaShift} dua shift (estimasi) · {tanpaShift} tanpa shift BO.</span>}
      </div>
      {!tampil.length ? <Kosong teks="Belum ada data" hint="Order klien belum diunggah untuk periode ini, atau tidak ada yang cocok dengan penyaringan." /> : (
        <div className="card space-y-3">
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="tbl">
              <thead><tr><th>Tanggal</th><th>Toko</th><th>Rider</th><th>Pagi</th>{adaMiddle && <th>Middle</th>}<th>Siang</th><th>Total hari</th><th>Keterangan</th></tr></thead>
              <tbody>{pg.rows.map((x) => {
                const est = x.dasar === 'estimasi'
                return (
                  <tr key={x.key}>
                    <td className="whitespace-nowrap">{tanggal(x.tanggal)}</td>
                    <td className="text-xs">{x.ds_nama}</td>
                    <td>{x.nama ?? <span className="text-muted-foreground">Belum terdaftar</span>} <span className="text-xs text-muted-foreground">{x.kode_mtr}</span></td>
                    <td>{sel(x.pagi, est)}</td>{adaMiddle && <td>{sel(x.tengah, est)}</td>}<td>{sel(x.siang, est)}</td>
                    <td className="font-semibold">{x.total}</td>
                    <td>
                      {est && <span className="badge bg-primary-soft text-primary-soft-foreground" title="Total hari dibagi ke dua shift (estimasi)">Estimasi · dua shift</span>}
                      {x.dasar === 'tanpa_shift' && <span className="badge bg-warning-soft text-warning" title="Tidak ada clock-in BO yang sah hari itu (kurang dari 3 jam atau tidak ada di BO)">Tanpa shift BO</span>}
                      {x.dasar === 'persis' && <span className="text-xs text-muted-foreground">Persis</span>}
                    </td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
          <Pagination {...pg} />
        </div>
      )}
    </div>
  )
}

// Pintu masuk di Order Report (Super-admin): pilih klien, lalu tabel order per shift klien itu.
export function OrderPerShiftMenu() {
  const klien = useRows<Klien>(() => sb.from('klien').select('id,nama').order('nama'), [])
  const [id, setId] = useState('')
  const pilih = klien.rows.find((k) => k.id === (id || klien.rows[0]?.id))
  if (klien.err) return <Err msg={klien.err} />
  if (!pilih) return <Kosong teks="Belum ada klien" hint="Tambahkan klien dan unggah datanya di Data Import, tab Klien." />
  return (
    <div className="space-y-4">
      {klien.rows.length > 1 && <Field label="Klien"><Select className="w-64 max-w-full" value={pilih.id} onChange={setId} opsi={klien.rows.map((k) => ({ value: k.id, label: k.nama }))} /></Field>}
      <OrderPerShift key={pilih.id} klien={pilih} />
    </div>
  )
}
