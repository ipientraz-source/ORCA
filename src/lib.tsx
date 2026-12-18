import { createClient } from '@supabase/supabase-js'
import { Fragment, lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Droplets, Inbox, Layers, Moon, Search, SprayCan, Sun, X, type LucideIcon } from 'lucide-react'

export const sb = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)

// 'klien' = akun login klien (migrasi 0086): satu baris di riders seperti Captain/Arcon, tanpa DS, dengan klien_id yang menentukan data apa yang boleh dilihat
export type Peran = 'rider' | 'captain' | 'arcon' | 'recruiter' | 'super_admin' | 'klien'
export type Me = { id: string; nama: string; peran: Peran; ds_id: string | null; email: string; kode_mtr?: string | null; klien_id?: string | null }
export type Ds = { id: string; nama: string; kuota_pagi: number; kuota_siang: number; kuota_tengah?: number /* kosong sebelum migrasi shift tengah dijalankan */; captain_id: string | null; arcon_id: string | null; group_wa_id: string | null; aktif?: boolean /* kosong sebelum migrasi DS nonaktif dijalankan: dianggap aktif */ }
// DS yang masih aktif (kosong = aktif). Dipakai di pilihan DS untuk bertindak (jadwal, absensi, rider); layar riwayat dan laporan tetap memuat semua DS.
export const dsAktif = (d: { aktif?: boolean }) => d.aktif !== false
export type Rider = { id: string; kode_mtr: string | null; nama: string; no_hp: string | null; ds_id: string | null; status: 'aktif' | 'nonaktif'; peran: Peran; email: string | null; klien_id?: string | null }

// ── tanggal (WIB, string YYYY-MM-DD agar tidak kena geser zona waktu) ──
export const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10)
export const addDays = (d: string, n: number) => {
  const t = new Date(d + 'T00:00:00Z')
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}
export const monday = (d: string) => addDays(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7))
export const tanggal = (d: string) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const hari = (d: string) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

// ── data ──
// ponytail: tanpa react-query; reload manual. PostgREST membatasi 1000 baris per query — cukup untuk skala rider Dash, tambah paginasi bila lewat.
// data: unknown — klien Supabase tanpa tipe salah menebak bentuk embed relasi; bentuk baris dideklarasikan lewat T.
export function useRows<T>(fn: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, deps: unknown[]) {
  const [rows, setRows] = useState<T[]>([])
  const [err, setErr] = useState('')
  const [n, setN] = useState(0)
  useEffect(() => {
    let off = false
    Promise.resolve(fn()).then((r) => {
      if (off) return
      setErr(r.error?.message ?? '')
      setRows((r.data ?? []) as T[])
    })
    return () => {
      off = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n])
  return { rows, err, reload: () => setN((x) => x + 1) }
}

// Pesan teknis dari database diterjemahkan agar mudah dipahami; pesan yang sudah berbahasa Indonesia dibiarkan.
const ramah = (m: string) =>
  /row-level security|permission denied/i.test(m) ? 'Anda tidak punya izin untuk tindakan ini.'
  : /duplicate key/i.test(m) ? 'Data sudah ada. Kode MTR, email, dan nama DS tidak boleh kembar.'
  : /dynamically imported module|importing a module script failed/i.test(m) ? 'Aplikasi baru saja diperbarui. Muat ulang halaman (Ctrl+Shift+R), lalu coba lagi.'
  : /failed to fetch|network/i.test(m) ? 'Koneksi bermasalah. Periksa internet Anda lalu coba lagi.'
  : /invalid input syntax/i.test(m) ? 'Isian tidak valid. Periksa lagi data yang dimasukkan.'
  : /could not find the (table|function)|schema cache|(function|relation) .* does not exist/i.test(m) ? 'Fitur ini belum aktif di database. Jalankan migrasi SQL terbaru di Supabase, lalu muat ulang halaman.'
  : /jwt (expired|invalid)|invalid jwt|not authenticated/i.test(m) ? 'Sesi Anda berakhir. Muat ulang halaman lalu masuk lagi.'
  : /violates foreign key/i.test(m) ? 'Data ini masih terhubung dengan data lain, jadi belum bisa diubah atau dihapus.'
  : /violates (check|not-null)|null value in column/i.test(m) ? 'Ada isian wajib yang kosong atau di luar batas yang diizinkan.'
  : m

export async function ok(p: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await p
  if (error) toast(error.message)
  return !error
}

// ── notifikasi (menggantikan alert bawaan browser) ──
type Toast = { id: number; msg: string; tone: 'ok' | 'err' }
let pushToast: (t: Toast) => void = () => {}
let toastId = 0
const emit = (msg: string, tone: Toast['tone']) => pushToast({ id: ++toastId, msg, tone })
export const toast = Object.assign((msg: string) => emit(ramah(msg), 'err'), { ok: (msg: string) => emit(msg, 'ok') })

// ── dialog konfirmasi bertema (menggantikan confirm bawaan browser) ──
type Tanya = { msg: string; judul: string; ya: string; bahaya: boolean; selesai: (v: boolean) => void }
let bukaTanya: (t: Tanya) => void = (t) => t.selesai(false)
export const konfirmasi = (msg: string, o: { judul?: string; ya?: string; bahaya?: boolean } = {}) =>
  new Promise<boolean>((selesai) => bukaTanya({ msg, judul: o.judul ?? 'Yakin?', ya: o.ya ?? 'Lanjut', bahaya: !!o.bahaya, selesai }))

function DialogKonfirmasi() {
  const [t, setT] = useState<Tanya | null>(null)
  useEffect(() => {
    bukaTanya = setT
    return () => {
      bukaTanya = (x) => x.selesai(false)
    }
  }, [])
  const tutup = (v: boolean) => {
    t?.selesai(v)
    setT(null)
  }
  useEffect(() => {
    if (!t) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && tutup(false)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })
  if (!t) return null
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4" onClick={() => tutup(false)}>
      <div role="alertdialog" aria-modal="true" aria-label={t.judul} className="rise w-full max-w-md rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${t.bahaya ? 'bg-danger-soft text-danger' : 'bg-primary-soft text-primary'}`}><AlertCircle size={18} /></span>
          <div>
            <h3 className="text-base font-bold">{t.judul}</h3>
            <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{t.msg}</p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn2" autoFocus={t.bahaya} onClick={() => tutup(false)}>Batal</button>
          <button className={`btn ${t.bahaya ? '!bg-danger !shadow-none' : ''}`} autoFocus={!t.bahaya} onClick={() => tutup(true)}>{t.ya}</button>
        </div>
      </div>
    </div>
  )
}

export function Toaster() {
  const [list, setList] = useState<Toast[]>([])
  useEffect(() => {
    pushToast = (t) => {
      setList((l) => [...l, t])
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), 5000)
    }
    return () => {
      pushToast = () => {}
    }
  }, [])
  return (
    <>
    <DialogKonfirmasi />
    <div className="fixed bottom-4 right-4 z-50 space-y-2 w-96 max-w-[calc(100vw-2rem)]">
      {list.map((t) => (
        <div key={t.id} className={`rise flex items-start gap-3 rounded-xl border bg-card p-3.5 shadow-xl text-sm ${t.tone === 'ok' ? 'border-primary/30' : 'border-danger/30'}`}>
          {t.tone === 'ok' ? <CheckCircle2 size={18} className="text-primary shrink-0 mt-0.5" /> : <AlertCircle size={18} className="text-danger shrink-0 mt-0.5" />}
          <span className="flex-1">{t.msg}</span>
          <button onClick={() => setList((l) => l.filter((x) => x.id !== t.id))} className="text-muted-foreground/70 hover:text-foreground"><X size={16} /></button>
        </div>
      ))}
    </div>
    </>
  )
}

// ── paginasi: pilihan jumlah baris per halaman (10 / 20 / 50 / 100), pilihan diingat di perangkat ──
export const UKURAN_HALAMAN = [10, 20, 50, 100]
const ukuranTersimpan = () => {
  const n = Number(store.get('per_halaman'))
  return UKURAN_HALAMAN.includes(n) ? n : UKURAN_HALAMAN[0]
}
export function usePage<T>(rows: T[], resetKey: unknown[] = []) {
  const [hal, setHal] = useState(1)
  const [ukuran, setUkuranState] = useState(ukuranTersimpan)
  const setUkuran = (n: number) => {
    store.set('per_halaman', String(n))
    setUkuranState(n)
    setHal(1)
  }
  const total = Math.max(1, Math.ceil(rows.length / ukuran))
  const aktif = Math.min(hal, total)
  // kembali ke halaman 1 saat pencarian / filter berubah
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setHal(1), resetKey)
  return { rows: rows.slice((aktif - 1) * ukuran, aktif * ukuran), hal: aktif, total, jumlah: rows.length, setHal, ukuran, setUkuran }
}

export function Pagination({ hal, total, jumlah, setHal, ukuran, setUkuran }: { hal: number; total: number; jumlah: number; setHal: (n: number) => void; ukuran: number; setUkuran: (n: number) => void }) {
  if (jumlah <= UKURAN_HALAMAN[0]) return null
  const dari = (hal - 1) * ukuran + 1
  const sampai = Math.min(hal * ukuran, jumlah)
  const awal = Math.max(1, Math.min(hal - 2, total - 4))
  const nomor = Array.from({ length: Math.min(5, total) }, (_, i) => awal + i)
  const btn = 'size-8 rounded-md text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed'
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5 border-t border-border text-sm text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span>
          Menampilkan <b className="text-foreground">{dari}–{sampai}</b> dari <b className="text-foreground">{jumlah}</b>
        </span>
        <span className="flex items-center gap-2">
          Tampilkan
          <Select className="w-[4.5rem]" value={String(ukuran)} onChange={(v) => setUkuran(Number(v))} opsi={UKURAN_HALAMAN.map((n) => ({ value: String(n), label: String(n) }))} />
        </span>
      </div>
      <div className="flex items-center gap-1" role="navigation" aria-label="Halaman">
        <button className={`${btn} hover:bg-muted`} disabled={hal <= 1} onClick={() => setHal(hal - 1)} aria-label="Halaman sebelumnya"><ChevronLeft size={16} className="mx-auto" /></button>
        {nomor.map((n) => (
          <button key={n} onClick={() => setHal(n)} aria-current={n === hal ? 'page' : undefined} className={`${btn} ${n === hal ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{n}</button>
        ))}
        <button className={`${btn} hover:bg-muted`} disabled={hal >= total} onClick={() => setHal(hal + 1)} aria-label="Halaman berikutnya"><ChevronRight size={16} className="mx-auto" /></button>
      </div>
    </div>
  )
}

// Peralihan tema yang halus: kelas ganti-tema dipasang sebentar di <html> supaya warna berubah memudar (diatur di CSS), lalu dilepas
function peralihan() {
  const el = document.documentElement
  el.classList.add('ganti-tema')
  window.setTimeout(() => el.classList.remove('ganti-tema'), 320)
}

// Mode terang / gelap (pilihan disimpan di perangkat)
// Gaya "Glass 3D" satu pilihan bagi pengguna, tetapi dua tampilan: terang = Glass, gelap = 3D Neumorphism (Liquid Glass).
// CSS-nya dikunci ke atribut data-gaya="glass" (terang) atau "neumorphism" (gelap); fungsi ini menyamakannya dengan kelas "dark".
export function sinkronGayaGlass() {
  const el = document.documentElement
  if (el.dataset.gaya === 'glass' || el.dataset.gaya === 'neumorphism') el.dataset.gaya = el.classList.contains('dark') ? 'neumorphism' : 'glass'
}
function terapkanTema(gelap: boolean) {
  peralihan()
  document.documentElement.classList.toggle('dark', gelap)
  sinkronGayaGlass()
  store.set('tema', gelap ? 'gelap' : 'terang')
}
// Sumber kebenaran: kelas "dark" di <html>, dibaca lewat useSyncExternalStore supaya semua tombol tema selalu sinkron.
function useTema() {
  const gelap = useSyncExternalStore(
    (cb) => {
      const o = new MutationObserver(cb)
      o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
      return () => o.disconnect()
    },
    () => document.documentElement.classList.contains('dark'),
    () => false,
  )
  return { gelap, ganti: () => terapkanTema(!gelap) }
}

// Gaya tampilan: Linear/Formal (bawaan untuk perangkat baru, ditentukan di index.html), Neobrutalism, atau Glass 3D. Disimpan di perangkat; CSS-nya aktif
// lewat atribut data-gaya di <html> (glass, neumorphism, atau formal; Neo tanpa atribut, pilihan Neo tersimpan sebagai 'neo').
type Gaya = 'neo' | 'glass' | 'formal'
const DAFTAR_GAYA: { id: Gaya; nama: string; judul: string; Ikon: LucideIcon }[] = [
  { id: 'neo', nama: 'Neobrutalism', judul: 'Gaya Neobrutalism', Ikon: SprayCan },
  { id: 'glass', nama: 'Glass 3D', judul: 'Gaya Glass 3D (terang: kaca timbul; gelap: 3D Neumorphism)', Ikon: Droplets },
  { id: 'formal', nama: 'Linear', judul: 'Gaya Linear (bersih dan tenang)', Ikon: Layers },
]
// Sumber kebenaran: atribut data-gaya di <html>. Dibaca lewat useSyncExternalStore supaya semua pemilih gaya (desktop dan HP) selalu sinkron.
function useGaya() {
  const gaya = useSyncExternalStore(
    (cb) => {
      const o = new MutationObserver(cb)
      o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-gaya'] })
      return () => o.disconnect()
    },
    (): Gaya => {
      const g = document.documentElement.dataset.gaya
      return g === 'glass' || g === 'neumorphism' ? 'glass' : g === 'formal' ? g : 'neo'
    },
    (): Gaya => 'neo',
  )
  const pilih = (g: Gaya) => {
    peralihan()
    if (g === 'neo') delete document.documentElement.dataset.gaya
    else document.documentElement.dataset.gaya = g
    sinkronGayaGlass()
    store.set('gaya', g)
  }
  return { gaya, pilih }
}

// Gaya yang sedang aktif ('neo' | 'glass' | 'formal'), ikut berubah saat pemilih gaya diganti. Dipakai komponen yang tampil beda per gaya (mis. chart Formal).
export function useGayaAktif() {
  return useGaya().gaya
}

// Pemilih gaya berbasis ikon (tanpa nama di layar): tombol menampilkan ikon gaya yang aktif, klik membuka baris tiga ikon.
// Nama tetap ada sebagai tooltip dan label aksesibilitas. kotak = bentuk tombol bingkai (desktop); tanpa kotak = tombol polos untuk bar HP.
function MenuGaya({ className = '', kotak = false }: { className?: string; kotak?: boolean }) {
  const { gaya, pilih } = useGaya()
  const [buka, setBuka] = useState(false)
  const bungkus = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!buka) return
    const luar = (e: MouseEvent) => { if (!bungkus.current?.contains(e.target as Node)) setBuka(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setBuka(false) }
    document.addEventListener('mousedown', luar)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', luar); document.removeEventListener('keydown', esc) }
  }, [buka])
  const aktif = DAFTAR_GAYA.find((g) => g.id === gaya) ?? DAFTAR_GAYA[0]
  const dasar = kotak
    ? 'inline-flex size-9 items-center justify-center rounded-md border border-border bg-card text-foreground transition-colors hover:bg-muted'
    : 'p-2 rounded-md transition-colors hover:bg-foreground/10'
  return (
    <div ref={bungkus} className="relative">
      <button onClick={() => setBuka((x) => !x)} aria-haspopup="menu" aria-expanded={buka} title={`Tampilan: ${aktif.nama}`} aria-label="Ganti gaya tampilan" className={`${dasar} ${className}`}>
        <aktif.Ikon size={kotak ? 17 : 16} />
      </button>
      {buka && (
        <div role="menu" aria-label="Pilih gaya tampilan" className="select-hud rise absolute right-0 top-full z-50 mt-1 flex gap-1 rounded-xl border border-border bg-card p-1 text-foreground shadow-lg">
          {DAFTAR_GAYA.map((g) => (
            <button
              key={g.id}
              role="menuitemradio"
              aria-checked={gaya === g.id}
              aria-label={g.judul}
              title={g.nama}
              onClick={() => { pilih(g.id); setBuka(false) }}
              className={`inline-flex size-10 items-center justify-center rounded-lg transition-colors hover:bg-muted ${gaya === g.id ? 'bg-primary-soft text-primary' : ''}`}
            >
              <g.Ikon size={18} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// Versi ikon (untuk bar gelap yang sempit): menu gaya (petir) + satu tombol terang/gelap
export function TemaToggle({ className = '' }: { className?: string }) {
  const { gelap, ganti } = useTema()
  return (
    <>
      <MenuGaya className={className} />
      <button onClick={ganti} title={gelap ? 'Ganti ke tema terang' : 'Ganti ke tema gelap'} aria-label="Ganti tema" className={`p-2 rounded-md transition-colors hover:bg-foreground/10 ${className}`}>
        {gelap ? <Sun size={16} /> : <Moon size={16} />}
      </button>
    </>
  )
}

// Pemilih tampilan: ikon gaya (klik untuk memilih Neo / Cyber / Linear) + SATU tombol terang/gelap sekali klik
export function TemaSwitch() {
  const { gelap, ganti } = useTema()
  return (
    <div className="inline-flex items-center gap-2">
      <MenuGaya kotak />
      <button
        onClick={ganti}
        title={gelap ? 'Ganti ke tema terang' : 'Ganti ke tema gelap'}
        aria-label="Ganti tema"
        className="inline-flex size-9 items-center justify-center rounded-md border border-border bg-card text-foreground transition-colors hover:bg-muted"
      >
        {gelap ? <Sun size={16} /> : <Moon size={16} />}
      </button>
    </div>
  )
}

// Kartu angka dengan ikon
export function Stat({ icon: Icon, label, value, tone = 'brand' }: { icon: LucideIcon; label: string; value: ReactNode; tone?: 'brand' | 'red' | 'zinc' }) {
  const warna = { brand: 'bg-primary-soft text-primary', red: 'bg-danger-soft text-danger', zinc: 'bg-muted text-muted-foreground' }[tone]
  return (
    <div className="stat flex items-center gap-3 !p-3 sm:gap-4 sm:!p-4">
      <div className={`size-10 shrink-0 rounded-xl flex items-center justify-center sm:size-12 ${warna}`}><Icon size={22} /></div>
      <div className="min-w-0">
        <b className={tone === 'red' ? '!text-danger' : ''}>{value}</b>
        <span>{label}</span>
      </div>
    </div>
  )
}

export const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v)
    } catch {
      /* private mode */
    }
  },
  del: (k: string) => {
    try {
      localStorage.removeItem(k)
    } catch {
      /* private mode */
    }
  },
}

// ── CSV ──
export function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return ''
  const keys = Object.keys(rows[0])
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  return [keys.join(','), ...rows.map((r) => keys.map((k) => esc(r[k])).join(','))].join('\r\n')
}
export function download(name: string, csv: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })) // BOM agar Excel baca UTF-8
  a.download = name
  a.click()
}
// Pemisah , atau ; (Excel locale Indonesia menyimpan CSV dengan ;)
export function parseCsv(t: string): string[][] {
  const out: string[][] = []
  let row: string[] = []
  let f = ''
  let q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          f += '"'
          i++
        } else q = false
      } else f += c
    } else if (c === '"') q = true
    else if (c === ',' || c === ';') {
      row.push(f)
      f = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      row.push(f)
      out.push(row)
      row = []
      f = ''
    } else f += c
  }
  if (f || row.length) {
    row.push(f)
    out.push(row)
  }
  return out
}

// ── komponen kecil ──
// Pencarian + dropdown rider (cari nama / Kode MTR)
export function RiderPick({
  riders,
  value,
  onChange,
  placeholder,
}: {
  riders: { id: string; nama: string; kode_mtr?: string | null }[]
  value: string
  onChange: (id: string) => void
  placeholder?: string
}) {
  return (
    <Select
      cari
      className="w-full min-w-52"
      value={value}
      onChange={onChange}
      placeholder={placeholder ?? '— pilih rider —'}
      opsi={riders.map((r) => ({ value: r.id, label: r.nama + (r.kode_mtr ? ` (${r.kode_mtr})` : '') }))}
    />
  )
}

// Pilihan (dropdown) bertema: bisa dicari, bisa dipakai dengan keyboard (↑ ↓ Enter Esc),
// dan daftarnya tidak terpotong di dalam tabel karena ditampilkan lewat portal.
export type Opsi = { value: string; label: string }
type SelectBase = {
  opsi: Opsi[]
  placeholder?: string
  className?: string
  disabled?: boolean
  cari?: boolean // paksa tampilkan kolom cari; default: otomatis bila opsi > 7
  lebarMin?: number // lebar minimum daftar (px); default 320, daftar pendek (mis. pilihan tema) boleh lebih sempit
}
// multi: pilih banyak sekaligus; value jadi string[], klik mencentang/membuka-centang dan daftar tetap terbuka.
export type SelectProps =
  | (SelectBase & { multi?: false; value: string; onChange: (v: string) => void })
  | (SelectBase & { multi: true; value: string[]; onChange: (v: string[]) => void })
export function Select(props: SelectProps) {
  const { opsi, placeholder = 'Pilih…', className = '', disabled = false, cari, lebarMin = 320 } = props
  const multi = props.multi === true
  const vals = multi ? props.value : props.value ? [props.value] : []
  const [buka, setBuka] = useState(false)
  const [q, setQ] = useState('')
  const [aktif, setAktif] = useState(0)
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number }>({ left: 0, width: 0, maxH: 0 })
  const tombol = useRef<HTMLButtonElement>(null)
  const kotak = useRef<HTMLDivElement>(null)
  const kolomCari = useRef<HTMLInputElement>(null)
  const bisaCari = cari ?? opsi.length > 7
  const cocok = opsi.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase()))
  // Multi-pilih: yang sudah dipilih naik ke atas supaya gampang diganti atau dibatalkan (urutan asli dipertahankan di tiap kelompok).
  const nTerpilih = multi ? cocok.filter((o) => vals.includes(o.value)).length : 0
  const tampil = multi ? [...cocok.filter((o) => vals.includes(o.value)), ...cocok.filter((o) => !vals.includes(o.value))] : cocok
  const label = multi
    ? vals.length === 0 ? placeholder : vals.length === 1 ? opsi.find((o) => o.value === vals[0])?.label ?? placeholder : `${vals.length} dipilih`
    : opsi.find((o) => o.value === props.value)?.label ?? placeholder

  // Posisi daftar mengikuti area yang benar-benar terlihat (visualViewport: menyusut saat keyboard HP muncul)
  const hitungPos = (r: DOMRect) => {
    const vv = window.visualViewport
    const bawah = (vv ? vv.height + vv.offsetTop : window.innerHeight) - r.bottom
    const keAtas = bawah < 280 && r.top > bawah
    const width = Math.max(r.width, lebarMin)
    return {
      left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
      width,
      ...(keAtas ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
      maxH: Math.max(120, Math.min(340, (keAtas ? r.top : bawah) - 16)),
    }
  }
  const bukaDaftar = () => {
    setPos(hitungPos(tombol.current!.getBoundingClientRect()))
    setQ('')
    setAktif(multi ? 0 : Math.max(0, opsi.findIndex((o) => o.value === vals[0])))
    setBuka(true)
  }
  const tutup = () => {
    setBuka(false)
    tombol.current?.focus()
  }
  const emit = props.onChange as (v: string | string[]) => void
  const pilih = (v: string) => {
    if (multi) { emit(vals.includes(v) ? vals.filter((x) => x !== v) : [...vals, v]); return }
    emit(v)
    tutup()
  }

  useEffect(() => {
    if (!buka) return
    const luar = (e: Event) => {
      if (!kotak.current?.contains(e.target as Node) && !tombol.current?.contains(e.target as Node)) setBuka(false)
    }
    // Gulir halaman atau keyboard HP muncul: daftar ikut pindah, bukan menutup (fokus ke kolom cari memicu gulir/resize di HP).
    // Daftar baru menutup kalau tombolnya sudah keluar dari layar.
    const susun = () => {
      const r = tombol.current?.getBoundingClientRect()
      if (!r || r.bottom < 0 || r.top > window.innerHeight) return setBuka(false)
      setPos(hitungPos(r))
    }
    const gulir = (e: Event) => {
      if (!kotak.current?.contains(e.target as Node)) susun()
    }
    document.addEventListener('mousedown', luar)
    window.addEventListener('scroll', gulir, true)
    window.addEventListener('resize', susun)
    window.visualViewport?.addEventListener('resize', susun)
    setTimeout(() => (bisaCari ? kolomCari.current : kotak.current)?.focus({ preventScroll: true }), 0)
    return () => {
      document.removeEventListener('mousedown', luar)
      window.removeEventListener('scroll', gulir, true)
      window.removeEventListener('resize', susun)
      window.visualViewport?.removeEventListener('resize', susun)
    }
  }, [buka, bisaCari])

  useEffect(() => {
    kotak.current?.querySelector('[data-aktif="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [aktif, buka])

  const tekan = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAktif((a) => Math.min(a + 1, tampil.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAktif((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (tampil[aktif]) pilih(tampil[aktif].value) }
    else if (e.key === 'Escape') { e.preventDefault(); tutup() }
    else if (e.key === 'Tab') setBuka(false)
  }

  return (
    <>
      <button
        ref={tombol}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={buka}
        onClick={() => (buka ? setBuka(false) : bukaDaftar())}
        onKeyDown={(e) => { if (!buka && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); bukaDaftar() } }}
        className={`inp inline-flex items-center justify-between gap-2 text-left ${buka ? '!border-primary ring-[length:var(--ring-width)] ring-ring/25' : ''} ${className}`}
      >
        <span className={`truncate ${vals.length ? '' : 'text-muted-foreground/70'}`} title={label}>{label}</span>
        <ChevronDown size={16} className={`shrink-0 text-muted-foreground transition-transform ${buka ? 'rotate-180' : ''}`} />
      </button>
      {buka &&
        createPortal(
          <div
            ref={kotak}
            tabIndex={-1}
            onKeyDown={tekan}
            style={{ position: 'fixed', left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}
            className="select-hud rise z-[60] flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl outline-none"
          >
            {bisaCari && (
              <div className="p-2 border-b border-border">
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input
                    ref={kolomCari}
                    className="inp w-full !pl-8"
                    placeholder="Ketik untuk mencari…"
                    value={q}
                    onChange={(e) => { setQ(e.target.value); setAktif(0) }}
                  />
                </div>
              </div>
            )}
            <ul role="listbox" className="overflow-y-auto p-1">
              {tampil.map((o, i) => (
                <Fragment key={o.value}>
                {i === 0 && nTerpilih > 0 && <li role="presentation" className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-primary">Dipilih</li>}
                {i === nTerpilih && nTerpilih > 0 && <li role="presentation" className="mt-1 border-t border-border px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Belum dipilih</li>}
                <li
                  role="option"
                  aria-selected={vals.includes(o.value)}
                  data-aktif={i === aktif}
                  onMouseEnter={() => setAktif(i)}
                  onClick={() => pilih(o.value)}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ${i === aktif ? 'bg-primary-soft text-primary-soft-foreground' : multi && vals.includes(o.value) ? 'bg-primary-soft/50' : ''} ${vals.includes(o.value) ? 'font-semibold' : ''}`}
                >
                  {multi && (
                    <span className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${vals.includes(o.value) ? 'border-primary bg-primary text-primary-foreground' : 'border-border'}`}>
                      {vals.includes(o.value) && <Check size={12} />}
                    </span>
                  )}
                  <span className="flex-1 break-words">{o.label}</span>
                  {!multi && vals.includes(o.value) && <Check size={14} className="shrink-0 text-primary" />}
                </li>
                </Fragment>
              ))}
              {!tampil.length && <li className="px-3 py-4 text-center text-sm text-muted-foreground">Tidak ada yang cocok</li>}
            </ul>
            {multi && (
              <div className="flex items-center justify-between gap-2 border-t border-border p-2 text-xs">
                <span className="text-muted-foreground">{vals.length} dipilih</span>
                <div className="flex gap-1">
                  <button type="button" className="btn2 !px-2 !py-1" onClick={() => emit([...new Set([...vals, ...tampil.map((o) => o.value)])])}>Pilih semua</button>
                  <button type="button" className="btn2 !px-2 !py-1" disabled={!vals.length} onClick={() => emit([])}>Kosongkan</button>
                </div>
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}

export const Err = ({ msg }: { msg: string }) =>
  msg ? <p className="text-danger text-sm mb-3 bg-danger-soft border border-danger/30 rounded-md px-3 py-2">{ramah(msg)}</p> : null

// Kolom isian berlabel + penjelasan fungsinya, supaya jelas untuk apa tiap kolom
// Jam format 24 jam (HH:MM). <input type="time"> mengikuti bahasa perangkat dan bisa tampil AM/PM, jadi dipakai kolom teks: ketik 4 angka, titik dua otomatis.
export function InputJam({ value, onChange, disabled = false }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <input
      className="inp !w-24 text-center tabular-nums" inputMode="numeric" placeholder="HH:MM" maxLength={5} disabled={disabled} value={value}
      onChange={(e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 4); onChange(d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d) }}
    />
  )
}

export const Field = ({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) => (
  <div className={className}>
    <label className="lbl">{label}</label>
    {children}
    {hint && <p className="text-[11px] text-muted-foreground mt-1 leading-snug">{hint}</p>}
  </div>
)

// Ikon ORCA (tile navy, cincin ber-outline putih): berkas yang sama dengan ikon tab browser
// Logo 3D (Three.js, ±500 kB) dimuat malas dan hanya di gaya Glass dan 3D Neumorphism; gaya lain tetap memakai gambar SVG
const Logo3D = lazy(() => import('./logo3d'))
export const Logo = ({ small }: { small?: boolean }) => {
  const gaya = useGayaAktif()
  const gambar = <img src="/favicon.svg" alt="Dash ORCA" className={`${small ? 'size-9' : 'size-12'} shrink-0 drop-shadow-md`} />
  if (gaya !== 'glass') return gambar
  return <Suspense fallback={gambar}><Logo3D ukuran={small ? 36 : 48} cadangan={gambar} /></Suspense>
}

export const Kosong = ({ teks, hint }: { teks: string; hint?: string }) => (
  <div className="flex flex-col items-center text-center py-10 text-muted-foreground">
    <div className="size-12 rounded-full bg-muted flex items-center justify-center mb-3"><Inbox size={22} className="text-muted-foreground/70" /></div>
    <p className="font-semibold text-foreground/80">{teks}</p>
    {hint && <p className="text-sm mt-1 max-w-xs">{hint}</p>}
  </div>
)

// Gaya Glass: kartu kecil miring 3D mengikuti kursor. Hanya aktif bila gaya Glass menyala, perangkat berkursor, dan pengguna tidak memilih "kurangi gerakan".
// Atribut data-tilt dipasang hanya saat kursor di atas kartu (CSS-nya memakai transform), supaya kartu tidak jadi "containing block" saat diam.
if (typeof document !== 'undefined' && matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
  const kartu = (t: EventTarget | null) => (t as HTMLElement | null)?.closest?.('.stat, .card, .rounded-xl.border.border-border.p-3') as HTMLElement | null
  document.addEventListener('pointermove', (e) => {
    const mode = document.documentElement.dataset.gaya
    if (mode !== 'glass' && mode !== 'neumorphism') return
    const el = kartu(e.target)
    if (!el) return
    const r = el.getBoundingClientRect()
    if (r.width > 700 || r.height > 420 || el.closest('[role="dialog"], [role="alertdialog"]')) return // dialog berisi formulir: jangan miring
    el.dataset.tilt = ''
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height
    const kuat = mode === 'neumorphism' ? 12 : 16 // 3D Neumorphism sedikit lebih lembut dari Glass
    el.style.setProperty('--ry', `${(x - 0.5) * kuat}deg`)
    el.style.setProperty('--rx', `${-(y - 0.5) * kuat}deg`)
    el.style.setProperty('--mx', `${Math.round(x * 100)}%`) // posisi kilau mengikuti kursor
    el.style.setProperty('--my', `${Math.round(y * 100)}%`)
  })
  // Latar berlapis: bola kaca di dua jarak berbeda bergeser berlawanan arah dengan kursor (parallax). Elemen dibuat sekali; CSS menyembunyikannya di luar gaya Glass.
  const latar = document.createElement('div')
  latar.className = 'kaca-latar'
  latar.setAttribute('aria-hidden', 'true')
  latar.innerHTML = '<i class="jauh"></i><i class="dekat"></i>'
  document.body.prepend(latar)
  const [jauh, dekat] = Array.from(latar.children) as HTMLElement[]
  let rafId = 0
  document.addEventListener('pointermove', (e) => {
    const g = document.documentElement.dataset.gaya
    if (rafId || (g !== 'glass' && g !== 'neumorphism')) return
    rafId = requestAnimationFrame(() => {
      rafId = 0
      const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5
      jauh.style.transform = `translate3d(${-x * 24}px, ${-y * 24}px, 0)`
      dekat.style.transform = `translate3d(${-x * 70}px, ${-y * 70}px, 0)`
    })
  })
  document.addEventListener('pointerout', (e) => {
    const el = kartu(e.target)
    if (el && !el.contains(e.relatedTarget as Node | null)) {
      delete el.dataset.tilt
      for (const p of ['--rx', '--ry', '--mx', '--my']) el.style.removeProperty(p)
    }
  })
}
