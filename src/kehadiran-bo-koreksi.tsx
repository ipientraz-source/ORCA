// Riwayat koreksi clock-in BO: tiap kali BO mengubah jam masuk sebuah clock-in, sinkron menimpa baris lama dengan versi terbaru (migrasi 0096) dan
// baris lama disimpan di sini: jam lama, jam baru dari BO, dan kapan ditimpa. Super-admin semua DS, Arcon hanya DS yang dipegangnya (dibatasi database).
import { useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { sb, today, addDays, tanggal, useRows, Err, Kosong, Select, usePage, Pagination } from './lib'

type Koreksi = { id: string; hub: string; kode_mtr: string; tanggal: string; zona: string; masuk_lokal_lama: string; masuk_lokal_baru: string | null; ditimpa_pada: string }
type Rider = { kode_mtr: string | null; nama: string }

const RENTANG = [{ value: '7', label: '7 hari terakhir' }, { value: '14', label: '14 hari terakhir' }, { value: '30', label: '30 hari terakhir' }]
const jam = (t: string) => t.slice(0, 5)
const waktuWib = (iso: string) => new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

export function RiwayatKoreksiClockin() {
  const [rentang, setRentang] = useState('14')
  const [q, setQ] = useState('')
  const d1 = addDays(today(), 1 - Number(rentang))
  const data = useRows<Koreksi>(
    () => sb.from('kehadiran_bo_koreksi').select('id,hub,kode_mtr,tanggal,zona,masuk_lokal_lama,masuk_lokal_baru,ditimpa_pada').gte('tanggal', d1).order('ditimpa_pada', { ascending: false }).limit(1000),
    [d1],
  )
  const kode = useMemo(() => [...new Set(data.rows.map((r) => r.kode_mtr))].slice(0, 300), [data.rows])
  const rid = useRows<Rider>(() => (kode.length ? sb.from('riders').select('kode_mtr,nama').in('kode_mtr', kode) : Promise.resolve({ data: [], error: null })), [kode.join(',')])
  const nama = useMemo(() => new Map(rid.rows.filter((r) => r.kode_mtr).map((r) => [String(r.kode_mtr).toUpperCase(), r.nama])), [rid.rows])

  const cari = q.trim().toLowerCase()
  const baris = data.rows.filter((r) => !cari || `${nama.get(r.kode_mtr.toUpperCase()) ?? ''} ${r.kode_mtr} ${r.hub}`.toLowerCase().includes(cari))
  const pg = usePage(baris, [d1, cari])

  return (
    <div className="card !mb-0">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <b className="flex-1">Riwayat koreksi clock-in</b>
      </div>
      <Err msg={data.err || rid.err} />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div><span className="mb-1 block text-xs text-muted-foreground">Rentang</span><Select className="w-48" value={rentang} onChange={setRentang} opsi={RENTANG} /></div>
        <div className="min-w-56 flex-1"><span className="mb-1 block text-xs text-muted-foreground">Cari</span><input className="inp w-full" placeholder="Nama, kode mitra, atau hub" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      {!baris.length ? (
        <Kosong teks={data.rows.length ? 'Tidak ada koreksi yang cocok' : 'Belum ada koreksi clock-in'} hint="Koreksi tercatat saat BO mengubah jam masuk sebuah clock-in dan sinkron berikutnya menimpanya." />
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">{baris.length.toLocaleString('id-ID')} koreksi · {tanggal(d1)} s/d {tanggal(today())}</p>
          <div className="overflow-x-auto">
            <table className="tbl w-full text-sm">
              <thead><tr><th>Tanggal</th><th>Rider</th><th>DS / hub</th><th>Jam masuk</th><th>Ditimpa pada</th></tr></thead>
              <tbody>
                {pg.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{tanggal(r.tanggal)}</td>
                    <td>{nama.get(r.kode_mtr.toUpperCase()) || <span className="text-muted-foreground">belum ada di Orca</span>}<span className="block text-xs text-muted-foreground">{r.kode_mtr}</span></td>
                    <td className="text-xs">{r.hub}</td>
                    <td className="whitespace-nowrap">
                      <span className="text-muted-foreground line-through">{jam(r.masuk_lokal_lama)}</span>
                      <ArrowRight size={12} className="mx-1 inline text-muted-foreground" />
                      {r.masuk_lokal_baru ? <b>{jam(r.masuk_lokal_baru)}</b> : <span className="text-muted-foreground">dihapus dari BO</span>} <span className="text-xs text-muted-foreground">{r.zona}</span>
                    </td>
                    <td className="whitespace-nowrap text-xs">{waktuWib(r.ditimpa_pada)} WIB</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3"><Pagination {...pg} /></div>
          <p className="mt-2 text-xs text-muted-foreground">Yang berlaku di Dash Attendance dan angka tepat waktu selalu jam terbaru dari BO. Jam lama hanya disimpan di sini sebagai riwayat.</p>
        </>
      )}
    </div>
  )
}
