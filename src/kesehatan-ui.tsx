// System Health (hanya Super-admin): apakah tarikan BO, clock-in DS, dan pesan WhatsApp berjalan normal. Bahannya rpc kesehatan_sistem (migrasi 0100).
// Hanya membaca dan menampilkan; tidak mengubah apa pun di tarikan BO, zona waktu, maupun WhatsApp.
import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Err, sb } from './lib'
import { nilaiKesehatan, umurMenit, type Kesehatan, type Status } from './kesehatan'

const SEGAR_MS = 60_000
const waktuWib = (iso: string) => new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
const jamWib = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour12: false })
const lalu = (m: number | null) => (m === null ? 'belum pernah' : m < 1 ? 'baru saja' : m < 120 ? `${m} menit lalu` : `${Math.floor(m / 60)} jam lalu`)

const BADGE: Record<Status, { teks: string; gaya: string }> = {
  sehat: { teks: 'Sehat', gaya: 'bg-success-soft text-success' },
  perhatian: { teks: 'Perlu perhatian', gaya: 'bg-warning-soft text-warning' },
  masalah: { teks: 'Bermasalah', gaya: 'bg-danger-soft text-danger' },
}

export function KesehatanSistem() {
  const [d, setD] = useState<Kesehatan | null>(null)
  const [err, setErr] = useState('')
  const [n, setN] = useState(0)
  const [diperbarui, setDiperbarui] = useState('')

  useEffect(() => {
    let off = false
    Promise.resolve(sb.rpc('kesehatan_sistem')).then((r) => {
      if (off) return
      setErr(r.error?.message ?? '')
      if (r.data) { setD(r.data as Kesehatan); setDiperbarui(jamWib(new Date().toISOString())) }
    })
    return () => { off = true }
  }, [n])
  useEffect(() => {
    const t = setInterval(() => setN((x) => x + 1), SEGAR_MS)
    return () => clearInterval(t)
  }, [])

  const nilai = d ? nilaiKesehatan(d) : null
  const umurTarik = d ? umurMenit(d.sekarang, d.tarikan.terakhir_berhasil) : null
  const umurWa = d ? umurMenit(d.sekarang, d.wa.terakhir_terkirim) : null

  return (
    <div>
      <Err msg={err} />
      <div className="card !p-3 flex flex-wrap items-center gap-3">
        {nilai && <span className={`badge !text-sm !px-3 !py-1 ${BADGE[nilai.status].gaya}`}>{BADGE[nilai.status].teks}</span>}
        <div className="min-w-[14rem] flex-1 text-sm">
          {nilai?.alasan.length ? nilai.alasan.join(' · ') : nilai ? 'Tarikan BO, clock-in DS, dan pesan WhatsApp berjalan normal.' : 'Memuat…'}
        </div>
        <span className="text-xs text-muted-foreground">{diperbarui && `Diperbarui ${diperbarui} WIB · otomatis tiap 1 menit`}</span>
        <button type="button" className="btn2 !px-2.5 !py-1 text-xs" onClick={() => setN((x) => x + 1)}><RefreshCw size={14} /> Muat ulang</button>
      </div>

      {d && (
        <div className="grid gap-3 lg:grid-cols-3">
          <section className="card !p-3">
            <h3 className="font-bold mb-1">Tarikan BO</h3>
            <p className="text-lg font-semibold">{d.tarikan.terakhir_berhasil ? `Terakhir berhasil ${lalu(umurTarik)}` : 'Belum ada riwayat tarikan'}</p>
            <p className="text-sm text-muted-foreground">24 jam terakhir: {d.tarikan.berhasil_24j} berhasil, {d.tarikan.gagal_24j} gagal</p>
            {d.tarikan.terakhir?.status === 'gagal' && <p className="text-sm text-danger mt-2">Tarikan terakhir gagal: {d.tarikan.terakhir.pesan}</p>}
            {d.tarikan.galat_terbaru.length > 0 && (
              <div className="mt-2 text-xs">
                <p className="font-semibold mb-1">Galat terbaru</p>
                <ul className="space-y-1">
                  {d.tarikan.galat_terbaru.map((g, i) => <li key={i}><span className="text-muted-foreground">{waktuWib(g.waktu)} · {g.sumber === 'cron' ? 'otomatis' : 'manual'}</span> {g.pesan}</li>)}
                </ul>
              </div>
            )}
          </section>

          <section className="card !p-3">
            <h3 className="font-bold mb-1">DS tanpa clock-in</h3>
            <p className="text-lg font-semibold">{d.ds_sepi.length ? `${d.ds_sepi.length} DS tanpa clock-in 3 hari terakhir` : 'Semua DS punya clock-in'}</p>
            <p className="text-sm text-muted-foreground">DS aktif yang terhubung ke BO dan tidak ada rider clock-in dalam 3 hari terakhir.</p>
            {d.ds_sepi.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {d.ds_sepi.map((x) => <span key={x.id} className="badge bg-warning-soft text-warning">{x.nama}</span>)}
              </div>
            )}
          </section>

          <section className="card !p-3">
            <h3 className="font-bold mb-1">Pesan WhatsApp</h3>
            <p className="text-lg font-semibold">Terkirim {d.wa.terkirim_24j}, gagal {d.wa.gagal_24j}</p>
            <p className="text-sm text-muted-foreground">24 jam terakhir{d.wa.terakhir_terkirim ? ` · terakhir terkirim ${lalu(umurWa)}` : ''}</p>
            {d.wa.gagal_terbaru.length > 0 && (
              <div className="mt-2 text-xs">
                <p className="font-semibold mb-1">Gagal terbaru</p>
                <ul className="space-y-1">
                  {d.wa.gagal_terbaru.map((g, i) => <li key={i}><span className="text-muted-foreground">{waktuWib(g.waktu)} · {g.ds_nama ?? 'tanpa DS'} · {g.sesi}</span> {g.respons}</li>)}
                </ul>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
