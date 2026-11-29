import { useEffect, useState } from 'react'
import { CalendarOff, ChevronDown, Copy, Download, FileText, Image as ImageIcon, Lock, Sparkles, Sun, SunMedium, Sunrise } from 'lucide-react'
import { sb, today, monday, addDays, hari, useRows, ok, toast, konfirmasi, Err, Select, type Ds, type Me, type Rider, dsAktif } from './lib'
import { bagiCadangan, buatDraf, cadanganDisarankan, hitungRiwayat, polaAbsen, ringkasanKeadilan, type KuotaHari, type PolaHari, type StatRider } from './otomatis'
import { Cetak } from './unduh'
import { InputTanggal } from './tanggal'

// urutan ganti saat sel diklik: kosong (libur biasa) → pagi → siang → libur terkunci (cuti/izin yang disepakati)
const SIKLUS = ['', 'pagi', 'siang', 'off']
const SIKLUS_TENGAH = ['', 'pagi', 'tengah', 'siang', 'off'] // bila shift tengah dipakai
const NAMA_HARI = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']
const NAMA_BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const urutanHari = (d: string) => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7 // 0 = Senin
const namaHari = (d: string) => NAMA_HARI[urutanHari(d)]
const kerjaShift = (v: string | undefined) => v === 'pagi' || v === 'siang' || v === 'tengah'

// ── periode fleksibel: per minggu, per 2 minggu, per bulan, atau rentang tanggal sendiri ──
type Mode = 'minggu' | 'dua' | 'bulan' | 'bebas'
const MAKS_HARI = 63 // batas simpan_jadwal di database (9 minggu)
const awalBulan = (d: string) => d.slice(0, 8) + '01'
const akhirBulan = (d: string) => {
  const t = new Date(awalBulan(d) + 'T00:00:00Z')
  t.setUTCMonth(t.getUTCMonth() + 1, 0)
  return t.toISOString().slice(0, 10)
}
const selisihHari = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5)
const rentang = (dari: string, sampai: string) => Array.from({ length: Math.min(MAKS_HARI, Math.max(1, selisihHari(dari, sampai) + 1)) }, (_, i) => addDays(dari, i))
function periodeDi(mode: Mode, d: string, panjang: number): [string, string] {
  if (mode === 'minggu') return [monday(d), addDays(monday(d), 6)]
  if (mode === 'dua') return [monday(d), addDays(monday(d), 13)]
  if (mode === 'bulan') return [awalBulan(d), akhirBulan(d)]
  return [d, addDays(d, panjang - 1)]
}

type Jd = { rider_id: string; tanggal: string; shift: string }
type Ak = { rider_id: string; tanggal: string; status: string }
type Kq = { pagi: number; siang: number; tengah: number; cadangan: number } // kebutuhan client per hari + rider cadangan
type KuotaRow = { tanggal: string; kuota_pagi: number; kuota_siang: number; kuota_tengah?: number; cadangan: number }

// PostgREST membatasi 1000 baris per permintaan; periode panjang + banyak rider bisa melewatinya.
// Ambil bertahap sampai habis — kalau terpotong, menyimpan akan menghapus jadwal yang tidak termuat.
async function ambilJadwal(dsId: string, dari: string, sampai: string) {
  const semua: Jd[] = []
  for (let dariBaris = 0; ; dariBaris += 1000) {
    const { data, error } = await sb
      .from('jadwal')
      .select('rider_id,tanggal,shift')
      .eq('ds_id', dsId)
      .gte('tanggal', dari)
      .lte('tanggal', sampai)
      .order('tanggal')
      .order('rider_id')
      .range(dariBaris, dariBaris + 999)
    if (error) return { data: null, error }
    semua.push(...((data ?? []) as Jd[]))
    if ((data?.length ?? 0) < 1000) return { data: semua, error: null }
  }
}
async function ambilAbsensi(dsId: string, dari: string, sampai: string) {
  const semua: Ak[] = []
  for (let dariBaris = 0; ; dariBaris += 1000) {
    const { data, error } = await sb
      .from('actual_harian')
      .select('rider_id,tanggal,status')
      .eq('ds_id', dsId)
      .gte('tanggal', dari)
      .lte('tanggal', sampai)
      .order('tanggal')
      .order('rider_id')
      .range(dariBaris, dariBaris + 999)
    if (error) return { data: null, error }
    semua.push(...((data ?? []) as Ak[]))
    if ((data?.length ?? 0) < 1000) return { data: semua, error: null }
  }
}

// Satu sel jadwal berbentuk pil: Pagi (kuning), Siang (ungu), libur terkunci (abu + gembok), kosong = libur biasa (garis putus-putus).
function Pil({ v, klik, title, ringkas }: { v: string; klik?: () => void; title?: string; ringkas?: boolean }) {
  const gaya =
    v === 'pagi' ? 'border-border bg-[#ffdd00] text-black shadow-[2px_2px_0_var(--edge)]'
    : v === 'siang' ? 'border-border bg-primary text-primary-foreground shadow-[2px_2px_0_var(--edge)]'
    : v === 'tengah' ? 'border-border bg-[#38e8d8] text-black shadow-[2px_2px_0_var(--edge)]'
    : v === 'off' ? 'border-border bg-card text-foreground shadow-[2px_2px_0_var(--edge)]'
    : 'border-dashed border-input text-muted-foreground/70'
  const isi = ringkas
    ? v === 'pagi' ? 'P' : v === 'siang' ? 'S' : v === 'tengah' ? 'M' : v === 'off' ? <Lock size={12} /> : '–'
    : v === 'pagi' ? <><Sunrise size={13} />Pagi</>
    : v === 'siang' ? <><Sun size={13} />Siang</>
    : v === 'tengah' ? <><SunMedium size={13} />Middle</>
    : v === 'off' ? <><Lock size={12} />Off</>
    : <span title="Libur biasa (tidak terkunci)">Off</span>
  const kelas = `inline-flex items-center justify-center rounded-lg border font-bold transition-all ${ringkas ? 'size-7 text-[11px]' : 'w-[4.75rem] gap-1 px-2 py-1.5 text-xs'} ${gaya}`
  return klik ? (
    <button type="button" title={title} onClick={klik} className={`${kelas} hover:scale-105 hover:border-primary ${v ? '' : 'hover:text-primary'}`}>{isi}</button>
  ) : (
    <span className={kelas} title={v === 'off' ? 'Off terkunci (cuti/izin yang disepakati): tidak diubah saat susun otomatis' : undefined}>{isi}</span>
  )
}

// Hijau = pas, kuning = kurang. Kelebihan: biru bila masih dalam jatah cadangan, merah bila melebihi.
const warnaKuota = (n: number, q: number, lebihTotal: number, cad: number) => (n === q ? 'text-success' : n < q ? 'text-warning' : lebihTotal <= cad ? 'text-primary' : 'text-danger')

// Sel baris bawah: jumlah rider terisi vs kebutuhan client hari itu; kebutuhan bisa diedit (Captain / Super-admin).
// Baris T (tengah) hanya tampil bila shift tengah dipakai (`tengah`).
function SelKuota({ nP, nS, nT, k, tengah, editable, ringkas, ubah }: { nP: number; nS: number; nT: number; k: Kq; tengah: boolean; editable: boolean; ringkas: boolean; ubah: (f: 'pagi' | 'siang' | 'tengah' | 'cadangan', v: string) => void }) {
  const lebih = Math.max(0, nP - k.pagi) + Math.max(0, nS - k.siang) + (tengah ? Math.max(0, nT - k.tengah) : 0)
  const wP = warnaKuota(nP, k.pagi, lebih, k.cadangan)
  const wS = warnaKuota(nS, k.siang, lebih, k.cadangan)
  const wT = warnaKuota(nT, k.tengah, lebih, k.cadangan)
  const input = (f: 'pagi' | 'siang' | 'tengah' | 'cadangan', v: number, judul: string) => (
    <input type="number" min={0} title={judul} aria-label={judul} value={v} onChange={(e) => ubah(f, e.target.value)} className={`inp !px-0.5 !py-0 text-center font-mono text-[11px] [@media(pointer:coarse)]:!h-9 [@media(pointer:coarse)]:!text-base ${ringkas ? 'w-8 [@media(pointer:coarse)]:w-10' : 'w-10 [@media(pointer:coarse)]:w-12'}`} />
  )
  if (!editable)
    return (
      <>
        <div className={`font-mono text-[11px] font-semibold ${ringkas ? 'text-center' : 'flex justify-between gap-2'} ${wP}`}>{ringkas ? `P${nP}` : <><span>P</span><span>{nP}/{k.pagi}</span></>}</div>
        {tengah && <div className={`font-mono text-[11px] font-semibold ${ringkas ? 'text-center' : 'flex justify-between gap-2'} ${wT}`}>{ringkas ? `M${nT}` : <><span>M</span><span>{nT}/{k.tengah}</span></>}</div>}
        <div className={`font-mono text-[11px] font-semibold ${ringkas ? 'text-center' : 'flex justify-between gap-2'} ${wS}`}>{ringkas ? `S${nS}` : <><span>S</span><span>{nS}/{k.siang}</span></>}</div>
        {k.cadangan > 0 && <div className="text-center text-[10px] text-muted-foreground" title="Rider cadangan di atas budget">+{k.cadangan} cad.</div>}
      </>
    )
  const baris = ringkas ? 'flex flex-col items-center gap-0.5' : 'flex items-center justify-between gap-1'
  return (
    <div className="space-y-1">
      <div className={`${baris} font-mono text-[11px] font-semibold ${wP}`}><span>P{nP}</span>{input('pagi', k.pagi, 'Budget shift pagi hari ini (sesuai permintaan client)')}</div>
      {tengah && <div className={`${baris} font-mono text-[11px] font-semibold ${wT}`}><span>M{nT}</span>{input('tengah', k.tengah, 'Budget shift middle hari ini (opsional, sesuai permintaan client)')}</div>}
      <div className={`${baris} font-mono text-[11px] font-semibold ${wS}`}><span>S{nS}</span>{input('siang', k.siang, 'Budget shift siang hari ini (sesuai permintaan client)')}</div>
      <div className={`${baris} font-mono text-[10px] text-muted-foreground`}><span>cad</span>{input('cadangan', k.cadangan, 'Rider cadangan di atas budget (opsional)')}</div>
    </div>
  )
}

// Dropdown "Unduh": gambar atau PDF (dibuat di browser, tidak disimpan di database)
function MenuUnduh({ sibuk, kosong, pilih }: { sibuk: string | null; kosong: boolean; pilih: (m: 'png' | 'pdf') => void }) {
  const [buka, setBuka] = useState(false)
  const item = (m: 'png' | 'pdf', ikon: React.ReactNode, label: string) => (
    <button className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => { setBuka(false); pilih(m) }}>{ikon}{label}</button>
  )
  return (
    <div className="relative">
      <button className="btn2" disabled={!!sibuk || kosong} onClick={() => setBuka(!buka)} aria-haspopup="menu" aria-expanded={buka}>
        <Download size={14} />{sibuk ? 'Membuat…' : 'Unduh'}<ChevronDown size={14} />
      </button>
      {buka && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setBuka(false)} />
          <div role="menu" className="select-hud absolute left-0 top-full z-30 mt-1 w-44 rounded-xl border border-border bg-card p-1 shadow-lg">
            {item('png', <ImageIcon size={14} />, 'Gambar (PNG)')}
            {item('pdf', <FileText size={14} />, 'PDF')}
          </div>
        </>
      )}
    </div>
  )
}

// Satu langkah di panel atas: nomor, judul + penjelasan di kiri, kontrol di kanan
function Langkah({ no, judul, ket, children }: { no: number; judul: string; ket: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 px-3 py-2 md:flex-row md:items-center">
      <div className="flex items-center gap-2 md:w-36 md:shrink-0" title={ket}>
        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">{no}</span>
        <div className="text-sm font-semibold">{judul}</div>
      </div>
      <div className="flex flex-1 flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

// Riwayat jadwal tersimpan 1 DS per minggu (26 minggu ke belakang sampai 9 minggu ke depan). Klik "Buka" memuat minggu itu di grid.
function RiwayatJadwal({ ds, aktif, versi, buka }: { ds: Ds; aktif: string; versi: number; buka: (senin: string) => void }) {
  const [terbuka, setTerbuka] = useState(false) // data baru diambil saat panel dibuka
  const r = useRows<Jd>(() => (terbuka ? ambilJadwal(ds.id, addDays(today(), -182), addDays(today(), 63)) : Promise.resolve({ data: [], error: null })), [ds.id, versi, terbuka])
  const minggu = new Map<string, { rider: Set<string>; shift: number; off: number }>()
  for (const x of r.rows) {
    const m = monday(x.tanggal)
    const e = minggu.get(m) ?? { rider: new Set<string>(), shift: 0, off: 0 }
    if (x.shift === 'off') e.off++
    else {
      e.shift++
      e.rider.add(x.rider_id)
    }
    minggu.set(m, e)
  }
  const daftar = [...minggu.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  const tgl = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const sekarang = monday(today())
  return (
    <details className="card" onToggle={(e) => setTerbuka(e.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-semibold">Riwayat jadwal tersimpan {terbuka && <span className="font-normal text-muted-foreground">({daftar.length} minggu)</span>}</summary>
      <Err msg={r.err} />
      {daftar.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Minggu</th><th>Rider terjadwal</th><th>Total shift</th><th>Off terkunci</th><th>Keterangan</th><th /></tr></thead>
            <tbody>
              {daftar.map(([sen, e]) => (
                <tr key={sen} className={sen === monday(aktif) ? 'bg-primary-soft/60' : ''}>
                  <td className="font-medium">{tgl(sen)} – {tgl(addDays(sen, 6))} {sen.slice(0, 4)}</td>
                  <td className="font-mono">{e.rider.size}</td>
                  <td className="font-mono">{e.shift}</td>
                  <td className="font-mono text-muted-foreground">{e.off}</td>
                  <td><span className={`badge ${sen === sekarang ? 'bg-primary-soft text-primary-soft-foreground' : sen > sekarang ? 'bg-warning-soft text-warning' : 'bg-muted text-muted-foreground'}`}>{sen === sekarang ? 'Minggu ini' : sen > sekarang ? 'Akan datang' : 'Sudah lewat'}</span></td>
                  <td className="text-right"><button className="btn2" onClick={() => buka(sen)}>{sen === monday(aktif) ? 'Sedang dibuka' : 'Buka'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">Belum ada jadwal tersimpan untuk DS ini.</p>
      )}
    </details>
  )
}

// Ringkasan keadilan: hari kerja, pagi, (tengah,) siang, akhir pekan, libur tiap rider pada draf/jadwal yang sedang tampil
function PanelKeadilan({ riders, stat }: { riders: Rider[]; stat: Record<string, StatRider> }) {
  const baris = riders.map((r) => ({ r, s: stat[r.id] })).sort((a, b) => b.s.hk - a.s.hk || a.r.nama.localeCompare(b.r.nama))
  const hk = baris.map((b) => b.s.hk)
  const we = baris.map((b) => b.s.akhirPekan)
  const adaTengah = baris.some((b) => (b.s.tengah ?? 0) > 0)
  const kisaran = (a: number[]) => (a.length ? `${Math.min(...a)}–${Math.max(...a)}` : '–')
  const selisih = (a: number[]) => (a.length ? Math.max(...a) - Math.min(...a) : 0)
  return (
    <details className="card" open>
      <summary className="cursor-pointer font-bold">Ringkasan keadilan</summary>
      <p className="mt-1 text-xs text-muted-foreground">Seberapa rata beban rider di periode ini. Selisih kecil berarti adil; angka ikut berubah saat Anda mengubah jadwal.</p>
      <div className="my-3 flex flex-wrap gap-2 text-xs">
        <span className="badge bg-muted text-foreground/80">Hari kerja per rider: {kisaran(hk)} (selisih {selisih(hk)})</span>
        <span className="badge bg-muted text-foreground/80">Akhir pekan per rider: {kisaran(we)} (selisih {selisih(we)})</span>
      </div>
      <div className="overflow-hidden rounded-xl border border-border">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Rider</th><th>Hari kerja</th><th>Pagi</th>{adaTengah && <th>Middle</th>}<th>Siang</th><th>Akhir pekan</th><th>Libur</th></tr></thead>
            <tbody>
              {baris.map(({ r, s }) => (
                <tr key={r.id}>
                  <td>{r.nama} <span className="font-mono text-[11px] text-muted-foreground">{r.kode_mtr}</span></td>
                  <td className="font-mono font-semibold">{s.hk}</td><td className="font-mono">{s.pagi}</td>{adaTengah && <td className="font-mono">{s.tengah ?? 0}</td>}<td className="font-mono">{s.siang}</td>
                  <td className="font-mono">{s.akhirPekan}</td><td className="font-mono text-muted-foreground">{s.libur}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </details>
  )
}

// Pola absen nyata (8 minggu terakhir) → saran jumlah rider cadangan per hari dalam seminggu
function PanelPola({ pola, ds }: { pola: PolaHari[] | null; ds: Ds }) {
  const total = ds.kuota_pagi + ds.kuota_siang + (ds.kuota_tengah ?? 0)
  return (
    <details className="card">
      <summary className="cursor-pointer font-bold">Pola absen dan saran cadangan</summary>
      <p className="mt-1 text-xs text-muted-foreground">
        Dari absensi 8 minggu terakhir (alpha + izin + sakit dibanding shift terjadwal). Saran muncul bila datanya cukup (min. 20 shift per hari dalam seminggu), maksimal 2 rider.
      </p>
      {!pola ? (
        <p className="mt-3 text-sm text-muted-foreground">Memuat…</p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {pola.map((p) => {
            const cad = cadanganDisarankan(p, total)
            return (
              <div key={p.hari} className="rounded-xl border border-border p-3 text-center">
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{NAMA_HARI[p.hari]}</div>
                <div className={`mt-1 text-xl font-bold ${p.tingkat >= 0.15 ? 'text-danger' : p.tingkat >= 0.08 ? 'text-warning' : ''}`}>{p.terisi ? Math.round(p.tingkat * 100) + '%' : '–'}</div>
                <div className="text-[11px] text-muted-foreground">{p.absen} dari {p.terisi} shift</div>
                <div className={`mt-1 text-xs font-semibold ${cad ? 'text-primary' : 'text-muted-foreground'}`}>{p.terisi < 20 ? 'data belum cukup' : cad ? `+${cad} cadangan` : 'tanpa cadangan'}</div>
              </div>
            )
          })}
        </div>
      )}
    </details>
  )
}

// Grid jadwal 1 DS untuk periode bebas. editable = Captain / Super-admin; read-only = Arcon (dan Super-admin di tampilan lihat).
export function JadwalGrid({ ds, editable, awalDari }: { ds: Ds; editable: boolean; awalDari?: string }) {
  const awal = awalDari ?? (editable ? addDays(monday(today()), 7) : monday(today())) // awalDari: dibuka dari Schedule Archive
  const [mode, setMode] = useState<Mode>('minggu')
  const [dari, setDari] = useState(awal)
  const [sampai, setSampai] = useState(addDays(awal, 6))
  const [q, setQ] = useState('')
  const [g, setG] = useState<Record<string, string>>({}) // "riderId|tanggal" -> pagi | siang | off
  const [kuota, setKuota] = useState<Record<string, Kq>>({}) // tanggal -> kebutuhan (hanya yang berbeda dari bawaan DS)
  const [cetak, setCetak] = useState<'png' | 'pdf' | null>(null)
  const [versiRiwayat, setVersiRiwayat] = useState(0) // naik tiap kali jadwal disimpan, supaya Riwayat jadwal ikut diperbarui
  const [pertahankan, setPertahankan] = useState(false) // opsi Susun otomatis: pertahankan pagi/siang yang sudah diisi
  const [pakaiCadangan, setPakaiCadangan] = useState(false) // opsi Susun otomatis: tambah cadangan sesuai pola absen
  const [susun, setSusun] = useState<'diam' | 'jalan' | 'selesai'>('diam') // efek visual Cyber saat Susun otomatis
  const [tampilTengah, setTampilTengah] = useState(false) // Captain/Arcon menyalakan shift tengah untuk DS yang belum memakainya
  const [pola, setPola] = useState<PolaHari[] | null>(null)
  const days = rentang(dari, sampai)
  const padat = days.length > 10 // periode panjang: sel dan header diringkas
  const riders = useRows<Rider>(() => sb.from('riders').select('*').eq('ds_id', ds.id).eq('status', 'aktif').order('nama'), [ds.id])
  const j = useRows<Jd>(() => ambilJadwal(ds.id, dari, sampai), [ds.id, dari, sampai])
  const kRows = useRows<KuotaRow>(() => sb.from('kuota_harian').select('*').eq('ds_id', ds.id).gte('tanggal', dari).lte('tanggal', sampai), [ds.id, dari, sampai])
  useEffect(() => {
    setG(Object.fromEntries(j.rows.map((r) => [`${r.rider_id}|${r.tanggal}`, r.shift])))
  }, [j.rows])
  useEffect(() => {
    setKuota(Object.fromEntries(kRows.rows.map((r) => [r.tanggal, { pagi: r.kuota_pagi, siang: r.kuota_siang, tengah: r.kuota_tengah ?? 0, cadangan: r.cadangan }])))
  }, [kRows.rows])
  // pola absen 8 minggu terakhir (sebelum hari ini), dipakai untuk saran dan opsi cadangan
  useEffect(() => {
    let batal = false
    ;(async () => {
      const [a, b] = await Promise.all([ambilJadwal(ds.id, addDays(today(), -56), addDays(today(), -1)), ambilAbsensi(ds.id, addDays(today(), -56), addDays(today(), -1))])
      if (!batal && !a.error && !b.error) setPola(polaAbsen(a.data ?? [], b.data ?? []))
    })()
    return () => {
      batal = true
    }
  }, [ds.id])

  // Budget bawaan DS diambil SEGAR dari database, bukan dari objek ds yang dimuat saat login. Objek lama bisa usang (mis. Super-admin mengubah budget DS
  // di Hub Control saat Captain masih membuka aplikasi); menyimpan jadwal lalu menulis budget lama itu sebagai "budget harian berbeda dari bawaan" untuk
  // semua hari di periode, dan budget yang sudah diatur di Hub Control tertimpa tanpa disadari.
  const dsSegar = useRows<Ds>(() => sb.from('ds').select('*').eq('id', ds.id), [ds.id])
  const dsk = dsSegar.rows[0] ?? ds
  const kq = (d: string): Kq => kuota[d] ?? { pagi: dsk.kuota_pagi, siang: dsk.kuota_siang, tengah: dsk.kuota_tengah ?? 0, cadangan: 0 }
  const cnt = (d: string, s: string) => riders.rows.filter((r) => g[`${r.id}|${d}`] === s).length
  const shown = riders.rows.filter((r) => (r.nama + (r.kode_mtr ?? '')).toLowerCase().includes(q.toLowerCase()))
  const adaIsi = days.some((d) => riders.rows.some((r) => kerjaShift(g[`${r.id}|${d}`])))
  // Shift tengah tampil bila DS memakainya (bawaan atau per hari), sudah ada isiannya, atau dinyalakan lewat tombol "+ Shift tengah"
  const tengahAktif = tampilTengah || (dsk.kuota_tengah ?? 0) > 0 || days.some((d) => kq(d).tengah > 0 || riders.rows.some((r) => g[`${r.id}|${d}`] === 'tengah'))
  const siklus = tengahAktif ? SIKLUS_TENGAH : SIKLUS
  const stat = ringkasanKeadilan(g, riders.rows.map((r) => r.id), days)
  // lebih dari 6 hari kerja dalam satu minggu Senin–Minggu → tandai merah
  const lebihBatas = (id: string) => {
    const m: Record<string, number> = {}
    for (const d of days) if (kerjaShift(g[`${id}|${d}`])) m[monday(d)] = (m[monday(d)] ?? 0) + 1
    return Object.values(m).some((n) => n > 6)
  }
  const ubahKuota = (d: string, f: 'pagi' | 'siang' | 'tengah' | 'cadangan', v: string) => {
    const n = Math.max(0, Math.min(f === 'cadangan' ? 100 : 500, Math.floor(+v || 0)))
    setKuota((s) => ({ ...s, [d]: { ...(s[d] ?? { pagi: dsk.kuota_pagi, siang: dsk.kuota_siang, tengah: dsk.kuota_tengah ?? 0, cadangan: 0 }), [f]: n } }))
  }

  // ── ganti periode ──
  const pasang = (a: string, b: string) => {
    setDari(a)
    setSampai(b)
  }
  const gantiMode = (m: string) => {
    const baru = m as Mode
    setMode(baru)
    if (baru !== 'bebas') pasang(...periodeDi(baru, dari, days.length))
  }
  const ubahTanggal = (a: string, b: string) => {
    if (!a || !b) return
    if (b < a) return toast('Tanggal "sampai" tidak boleh lebih awal dari tanggal "dari".')
    if (selisihHari(a, b) + 1 > MAKS_HARI) return toast(`Periode paling lama ${MAKS_HARI} hari (9 minggu).`)
    setMode('bebas')
    pasang(a, b)
  }
  // Mode minggu / 2 minggu / bulan: memilih tanggal apa pun menampilkan minggu atau bulan yang memuat tanggal itu.
  // Mode rentang sendiri: tanggal dipakai apa adanya.
  const ubahDari = (tgl: string) => (mode === 'bebas' ? ubahTanggal(tgl, sampai < tgl ? tgl : sampai) : pasang(...periodeDi(mode, tgl, days.length)))

  // Draf otomatis: dibagi sesuai kebutuhan tiap hari secara adil. Belum tersimpan sampai klik "Simpan jadwal".
  // Libur terkunci (gembok) SELALU dihormati; pagi/siang/tengah yang sudah diisi hanya dipertahankan bila opsinya dicentang.
  const susunOtomatis = async () => {
    if (!riders.rows.length) return toast('Belum ada rider aktif di DS ini.')
    if (days.every((d) => kq(d).pagi + kq(d).siang + kq(d).tengah === 0)) return toast('Budget masih 0 untuk semua hari. Isi budget di baris bawah jadwal, atau minta Super-admin mengisi budget DS di Hub Control.')
    if (adaIsi && !pertahankan && !(await konfirmasi('Jadwal periode ini sudah ada isinya. Ganti dengan draf otomatis? Sel Off (gembok) tetap dihormati.', { judul: 'Ganti jadwal periode ini?', ya: 'Ganti' }))) return
    // Efek HUD hanya di gaya Cyber dan bila perangkat tidak meminta gerakan dikurangi; selain itu perilaku tetap seperti semula.
    const efek = document.documentElement.dataset.gaya === 'cyber' && matchMedia('(prefers-reduced-motion: no-preference)').matches
    const mulai = Date.now()
    if (efek) setSusun('jalan')
    try {
      // Ingat 28 hari terakhir yang sudah tersimpan: keadilan hari kerja berlanjut lintas minggu, dan shift
      // tidak berganti tanpa libur dulu walau melewati batas periode.
      const { data, error } = await ambilJadwal(ds.id, addDays(dari, -28), addDays(dari, -1))
      if (error) { setSusun('diam'); return toast(error.message) }
      const ids = riders.rows.map((r) => r.id)
      const tetap: Record<string, 'pagi' | 'siang' | 'tengah' | 'off'> = {}
      for (const [k, v] of Object.entries(g)) if (days.includes(k.split('|')[1]) && (v === 'off' || (pertahankan && (v === 'pagi' || v === 'siang' || v === 'tengah')))) tetap[k] = v as 'pagi' | 'siang' | 'tengah' | 'off'
      // kebutuhan efektif per hari = kebutuhan client + cadangan (manual, atau saran pola absen bila opsinya dicentang)
      const kuotaBaru: Record<string, Kq> = { ...kuota }
      const kuotaHari: Record<string, KuotaHari> = {}
      for (const d of days) {
        let k = kq(d)
        if (pakaiCadangan && pola) {
          const saran = cadanganDisarankan(pola[urutanHari(d)], k.pagi + k.siang + k.tengah)
          if (saran > k.cadangan) k = { ...k, cadangan: saran }
        }
        kuotaBaru[d] = k
        kuotaHari[d] = bagiCadangan({ pagi: k.pagi, siang: k.siang, tengah: k.tengah }, k.cadangan)
      }
      const { grid, kurang, langgar } = buatDraf(ids, days, dsk.kuota_pagi, dsk.kuota_siang, { riwayat: hitungRiwayat(data ?? [], ids, dari), kuotaHari, kuotaTengah: dsk.kuota_tengah ?? 0, tetap })
      const kunci = Object.fromEntries(Object.entries(tetap).filter(([, v]) => v === 'off')) // libur terkunci tetap tampil
      if (efek) await new Promise((r) => setTimeout(r, Math.max(0, 1500 - (Date.now() - mulai)))) // beri waktu efek HUD terlihat
      setG({ ...grid, ...kunci })
      setKuota(kuotaBaru)
      if (efek) { setSusun('selesai'); setTimeout(() => setSusun('diam'), 1400) }
      const hk = ids.map((id) => days.filter((d) => grid[`${id}|${d}`]).length)
      toast.ok(`Draf jadwal dibuat: ${Object.keys(grid).length} shift, hari kerja per rider ${Math.min(...hk)}–${Math.max(...hk)}. Periksa dulu, lalu klik Simpan jadwal.`)
      if (pakaiCadangan && !pola?.some((p) => p.terisi >= 20)) toast('Data absensi belum cukup untuk menyarankan cadangan, jadi tidak ada cadangan yang ditambahkan.')
      if (kurang.length) toast(`Rider kurang untuk memenuhi budget di ${kurang.length} hari (mulai ${hari(kurang[0].tanggal)}). Tambah rider atau kurangi budget.`)
      if (langgar.length) toast(`${langgar.length} kali rider terpaksa pindah shift tanpa libur dulu supaya budget terpenuhi (mulai ${hari(langgar[0].tanggal)}). Periksa lagi jadwalnya.`)
    } catch (e) { setSusun('diam'); throw e }
  }

  // Salin periode sebelumnya yang panjangnya sama (mis. 14 hari terakhir sebelum periode ini), termasuk Off bergembok
  const salinSebelumnya = async () => {
    const n = days.length
    const { data, error } = await ambilJadwal(ds.id, addDays(dari, -n), addDays(dari, -1))
    if (error) return toast(error.message)
    const aktif = new Set(riders.rows.map((r) => r.id)) // rider yang sudah pindah/nonaktif tidak ikut disalin
    const baru: Record<string, string> = {}
    for (const r of data ?? []) if (aktif.has(r.rider_id)) baru[`${r.rider_id}|${addDays(r.tanggal, n)}`] = r.shift
    if (!Object.keys(baru).length) return toast('Periode sebelumnya belum ada jadwal untuk disalin.')
    if (adaIsi && !(await konfirmasi('Jadwal periode ini sudah ada isinya. Ganti dengan salinan periode sebelumnya?', { judul: 'Ganti jadwal periode ini?', ya: 'Ganti' }))) return
    setG(baru)
    toast.ok('Jadwal periode sebelumnya disalin. Periksa dulu, lalu klik Simpan jadwal.')
  }

  const save = async () => {
    // kebutuhan harian disimpan lebih dulu (server hanya menyimpan hari yang berbeda dari bawaan DS)
    const rowsKuota = days.map((d) => ({ tanggal: d, ...kq(d) }))
    if (!(await ok(sb.rpc('simpan_kuota', { p_ds: ds.id, p_dari: days[0], p_sampai: days[days.length - 1], p_rows: rowsKuota })))) return
    const rows = Object.entries(g)
      .filter(([k, s]) => s && days.includes(k.split('|')[1]))
      .map(([k, shift]) => {
        const [rider_id, tanggal] = k.split('|')
        return { rider_id, tanggal, shift }
      })
    if (await ok(sb.rpc('simpan_jadwal', { p_ds: ds.id, p_dari: days[0], p_sampai: days[days.length - 1], p_rows: rows }))) {
      toast.ok('Jadwal berhasil disimpan')
      setVersiRiwayat((v) => v + 1)
      j.reload()
      kRows.reload()
    }
  }

  const unduh = <MenuUnduh sibuk={cetak} kosong={!riders.rows.length} pilih={setCetak} />

  return (
    <div>
      <div className="mb-3 divide-y divide-border rounded-xl border border-border bg-card shadow-sm">
        <Langkah no={1} judul="Pilih periode" ket="Rentang tanggal yang mau dijadwalkan.">
          <Select className="w-44" value={mode} onChange={gantiMode} opsi={[{ value: 'minggu', label: 'Per minggu' }, { value: 'dua', label: 'Per 2 minggu' }, { value: 'bulan', label: 'Per bulan' }, { value: 'bebas', label: 'Rentang sendiri' }]} />
          <button className="btn2" onClick={() => pasang(...periodeDi(mode, today(), days.length))}>Hari ini</button>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Dari <InputTanggal className="inp" value={dari} onChange={(e) => e.target.value && ubahDari(e.target.value)} />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Sampai <InputTanggal className="inp" value={sampai} min={dari} onChange={(e) => e.target.value && ubahTanggal(dari, e.target.value)} />
          </label>
          <span className="text-xs text-muted-foreground">{days.length} hari</span>
        </Langkah>
        {editable && (
          <Langkah no={2} judul="Isi jadwal" ket="Susun otomatis, lalu rapikan manual dengan klik sel di tabel.">
            <button className="btn2" onClick={susunOtomatis}><Sparkles size={14} />Susun otomatis</button>
            <button className="btn2" onClick={salinSebelumnya}><Copy size={14} />Salin periode sebelumnya</button>
            <div className="flex w-full flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">Opsi susun otomatis:</span>
              <label className="flex cursor-pointer items-center gap-1.5" title="Pagi/siang yang sudah Anda isi tidak diubah; otomatis hanya mengisi sisanya. Sel Off bergembok selalu dihormati, dicentang atau tidak.">
                <input type="checkbox" checked={pertahankan} onChange={(e) => setPertahankan(e.target.checked)} /> Pertahankan shift yang sudah diisi
              </label>
              <label className="flex cursor-pointer items-center gap-1.5" title="Menambah rider di atas budget pada hari yang sering ada absen, berdasarkan pola 8 minggu terakhir.">
                <input type="checkbox" checked={pakaiCadangan} onChange={(e) => setPakaiCadangan(e.target.checked)} /> Tambah cadangan sesuai pola absen
              </label>
            </div>
          </Langkah>
        )}
        {editable && (
          <Langkah no={3} judul="Simpan" ket="Jadwal baru berlaku setelah disimpan.">
            <button className="btn" onClick={save}>Simpan jadwal</button>
            {unduh}
          </Langkah>
        )}
        {!editable && (
          <Langkah no={2} judul="Unduh" ket="Dibuat di browser, tidak disimpan di database.">
            {unduh}
          </Langkah>
        )}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input className="inp w-56" placeholder="Cari rider / Kode MTR" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">Keterangan:</span> <Pil v="pagi" /> {tengahAktif && <><Pil v="tengah" /> </>}<Pil v="siang" /> <Pil v="" /> <span>libur</span> <Pil v="off" /> <span>libur terkunci (tidak diubah susun otomatis)</span>
          {editable && !tengahAktif && (
            <button type="button" className="btn2" onClick={() => setTampilTengah(true)} title="Tambahkan shift ketiga di antara pagi dan siang (opsional)"><SunMedium size={14} />Shift middle</button>
          )}
        </div>
      </div>
      <Err msg={riders.err || j.err || kRows.err} />
      {!editable && !j.rows.length && riders.rows.length > 0 && (
        <div className="mb-4 flex items-center gap-3 rounded-xl border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">
          <CalendarOff size={20} className="shrink-0" />
          Belum ada jadwal di periode ini. Captain DS ini belum menyusunnya.
        </div>
      )}
      <div className="relative overflow-hidden rounded-2xl border border-border bg-card shadow-sm" data-susun={susun}>
        {susun === 'jalan' && (
          <div className="susun-hud" role="status" aria-live="polite">
            <div className="susun-kotak">
              <div className="susun-judul">MENYUSUN JADWAL</div>
              <div className="susun-bar"><i /></div>
              <div className="susun-log"><span>MEMBACA KEBUTUHAN</span><span>MEMBAGI SHIFT ADIL</span><span>MENGUNCI LIBUR</span></div>
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 w-32 min-w-32 border-b border-border bg-card px-2 py-3 text-left md:w-auto md:min-w-60 md:px-4 font-mono text-xs font-bold uppercase tracking-wider text-foreground">Rider</th>
              {days.map((d, i) => {
                const hariIni = d === today()
                const akhirPekan = ['Sab', 'Min'].includes(namaHari(d))
                const tandaBulan = i === 0 || d.slice(8) === '01'
                return (
                  <th key={d} className={`border-b border-border py-2 text-center ${padat ? 'px-0.5' : 'px-2'} ${hariIni ? 'bg-primary-soft' : akhirPekan ? 'bg-muted/50' : 'bg-card'}`}>
                    <div className="h-4 text-xs font-bold uppercase text-primary">{tandaBulan ? NAMA_BULAN[+d.slice(5, 7) - 1] : ''}</div>
                    <div className="font-mono text-[13px] font-bold uppercase tracking-wider text-foreground">{namaHari(d)}</div>
                    <div className={`mx-auto mt-0.5 flex items-center justify-center rounded-full font-bold ${padat ? 'size-8 text-sm' : 'size-10 text-lg'} ${hariIni ? 'bg-primary text-primary-foreground' : ''}`}>{d.slice(8)}</div>
                  </th>
                )
              })}
              <th className="sticky right-0 z-10 border-b border-l border-border bg-card px-3 py-3 text-center font-mono text-xs font-bold uppercase tracking-wider text-foreground">Hari kerja</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const kerja = days.filter((d) => kerjaShift(g[`${r.id}|${d}`])).length
              return (
                <tr key={r.id} className="group">
                  <td className="sticky left-0 z-10 border-b border-border/60 bg-card px-2 py-2 transition-colors group-hover:bg-primary-soft md:whitespace-nowrap md:px-4">
                    <div className="flex items-center gap-3">
                      <span className="hidden size-8 shrink-0 items-center justify-center rounded-lg bg-muted font-mono text-xs font-bold text-muted-foreground md:flex">{i + 1}</span>
                      <div className="min-w-0 leading-tight">
                        <div className="text-[13px] font-medium md:text-sm">{r.nama}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">{r.kode_mtr}</div>
                      </div>
                    </div>
                  </td>
                  {days.map((d) => {
                    const k = `${r.id}|${d}`
                    const v = g[k] ?? ''
                    return (
                      <td key={d} className={`border-b border-border/60 py-2 text-center transition-colors group-hover:bg-primary-soft/60 ${padat ? 'px-0.5' : 'px-2'} ${d === today() ? 'bg-primary-soft/40' : ''}`}>
                        <Pil v={v} ringkas={padat} title={tengahAktif ? 'Klik untuk mengganti: kosong (libur) → pagi → middle → siang → Off bergembok (cuti/izin, tidak diisi otomatis)' : 'Klik untuk mengganti: kosong (libur) → pagi → siang → Off bergembok (cuti/izin, tidak diisi otomatis)'} klik={editable ? () => setG({ ...g, [k]: siklus[(siklus.indexOf(v) + 1) % siklus.length] }) : undefined} />
                      </td>
                    )
                  })}
                  <td className="sticky right-0 border-b border-l border-border/60 bg-card px-3 py-2 text-center font-mono text-sm transition-colors group-hover:bg-primary-soft">
                    <span className={lebihBatas(r.id) ? 'font-bold text-danger' : 'font-semibold'} title={lebihBatas(r.id) ? 'Ada minggu dengan lebih dari 6 hari kerja' : undefined}>{kerja}</span>
                    <span className="text-muted-foreground">/{days.length}</span>
                  </td>
                </tr>
              )
            })}
            {!shown.length && (
              <tr><td colSpan={days.length + 2} className="px-4 py-10 text-center text-muted-foreground">{riders.rows.length ? 'Tidak ada rider yang cocok dengan pencarian.' : 'Belum ada rider aktif di DS ini.'}</td></tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td className="sticky left-0 z-10 bg-muted px-2 py-3 text-xs font-semibold md:px-4">
                Terisi / budget
                <div className="hidden font-normal text-[11px] text-muted-foreground md:block">P = pagi, {tengahAktif ? 'M = middle, ' : ''}S = siang, cad = rider cadangan{editable ? '. Angka budget bisa diubah per hari.' : ''}</div>
              </td>
              {days.map((d) => (
                <td key={d} className={`py-2.5 ${padat ? 'px-0.5' : 'px-3'} ${d === today() ? 'bg-primary-soft' : 'bg-muted'}`}>
                  <SelKuota nP={cnt(d, 'pagi')} nS={cnt(d, 'siang')} nT={cnt(d, 'tengah')} tengah={tengahAktif} k={kq(d)} editable={editable} ringkas={padat} ubah={(f, v) => ubahKuota(d, f, v)} />
                </td>
              ))}
              <td className="bg-muted" />
            </tr>
          </tfoot>
        </table>
        </div>
      </div>
      {editable && (
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-semibold text-foreground">Cara kerja jadwal dan susun otomatis</summary>
          <p className="mt-1 leading-relaxed">
            Warna baris budget: hijau pas, kuning kurang, biru lebih tapi masih dalam jatah cadangan, merah kelebihan. Jadwal tetap bisa disimpan. Klik sel untuk mengganti: libur, pagi, siang, lalu <b>Off</b> (gembok) untuk cuti atau izin yang sudah disepakati, yang tidak akan diisi otomatis. "Susun otomatis" membagi shift sesuai budget tiap hari secara adil dan membaca jadwal 28 hari sebelumnya yang sudah tersimpan (simpan periode sebelumnya dulu). Aturannya: maksimal 6 hari kerja per minggu dan 6 hari berturut-turut, shift hanya berganti setelah libur, dan setelah libur rider melanjutkan shift sebelumnya kecuali selisih hari pagi dan siangnya sudah 4 hari atau lebih: maka ia bergantian ke shift satunya, supaya pagi dan siang terbagi adil dari minggu ke minggu. Hasilnya hanya draf: periksa dan ubah dulu, baru klik Simpan jadwal. Pindah periode sebelum menyimpan akan membuang draf.{' '}
          </p>
        </details>
      )}
      <p className="mt-2 text-xs text-muted-foreground">Gambar dan PDF dibuat langsung di browser dan tidak disimpan di database.</p>
      <div className="mt-4">
        <RiwayatJadwal ds={ds} aktif={dari} versi={versiRiwayat} buka={(sen) => { setMode('minggu'); pasang(sen, addDays(sen, 6)); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
      </div>
      {riders.rows.length > 0 && (
        <div className="mt-4">
          <PanelKeadilan riders={riders.rows} stat={stat} />
          <PanelPola pola={pola} ds={ds} />
        </div>
      )}
      {cetak && (
        <Cetak
          key={cetak}
          data={{ judul: `Jadwal ${ds.nama}`, days, riders: riders.rows, g, kuota: Object.fromEntries(days.map((d) => [d, kq(d)])) }}
          mode={cetak}
          onSelesai={(galat) => {
            const jenis = cetak === 'png' ? 'Gambar' : 'PDF'
            setCetak(null)
            if (galat) toast(`${jenis} gagal dibuat: ${galat}`)
            else toast.ok(`${jenis} jadwal sudah diunduh.`)
          }}
        />
      )}
    </div>
  )
}

export function JadwalDs({ ds }: { me: Me; ds: Ds | null }) {
  return ds ? <JadwalGrid key={ds.id} ds={ds} editable /> : <p>Anda belum ditunjuk sebagai Captain di DS mana pun.</p>
}

// Super-admin (editable, akses penuh) / Arcon (hanya lihat): jadwal DS mana pun
export function JadwalSemua({ daftar, editable = false }: { daftar?: Ds[]; editable?: boolean }) {
  const dsl = useRows<Ds>(() => sb.from('ds').select('*').order('nama'), [])
  const rows = (daftar ?? dsl.rows).filter(dsAktif) // Arcon: hanya DS yang dipegang; Super-admin: semua DS
  const [id, setId] = useState('')
  const ds = rows.find((d) => d.id === (id || rows[0]?.id))
  return (
    <div>
      <Select className="mb-3 w-72 max-w-full" value={ds?.id ?? ''} onChange={setId} placeholder="Pilih DS" opsi={rows.map((d) => ({ value: d.id, label: d.nama }))} />
      {ds ? <JadwalGrid key={ds.id} ds={ds} editable={editable} /> : <p className="text-muted-foreground">Belum ada DS.</p>}
    </div>
  )
}
