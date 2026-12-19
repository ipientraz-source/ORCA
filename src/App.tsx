import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react'
import type { Session } from '@supabase/supabase-js'
import { BellRing, Bike, Building2, Eye, EyeOff, CalendarCheck, CalendarDays, ClipboardCheck, ClipboardList, FileUp, HeartPulse, History, LayoutDashboard, ListChecks, LogOut, Receipt, Send, ShieldCheck, UserCheck, TrendingUp, UserCog, UserPlus, Users, type LucideIcon } from 'lucide-react'
import { sb, store, useRows, toast, Err, Logo, TemaSwitch, TemaToggle, sinkronGayaGlass, type Ds, type Me, dsAktif } from './lib'
import { IkonMenu } from './ikon-gaya'
import { RiderApp, JadwalSaya, SayaRider } from './rider'
import { LaporanOrderMenu } from './laporan-order'
import { PengaturanWa } from './pengaturan-wa'
import { KehadiranBo } from './kehadiran-bo'
import { AbsensiSemua, Daily } from './daily'
import { JadwalDs, JadwalSemua } from './jadwal'
import { Dashboard, Rekap } from './rekap'
import { DataRider } from './riders'
import { Kelola, KelolaArcon } from './kelola'
import { Pengguna } from './pengguna'
import { Armada } from './armada'
import { Riwayat } from './riwayat'
import { Rekrutmen } from './rekrutmen'
import { DaftarJadwal } from './daftarjadwal'
import { ImporData } from './impor-data-ui'
import { LihatKlienCtx, RiwayatKlien, UnggahKlien } from './data-klien-ui'
import { DashboardKlien, DetailOrder } from './dashboard-klien-ui'
import { AttendanceKlien } from './attendance-klien-ui'
import { LencanaPengajuan } from './pengajuan'
import { HudOrbit } from './hud-orbit'
import { KesehatanSistem } from './kesehatan-ui'

type P = { me: Me; ds: Ds | null; dsList: Ds[] } // ds = DS Captain; dsList = semua DS yang dipegang Arcon
type Tab = { nama: string; desc: string; Icon: LucideIcon; View: (p: P) => ReactElement }

const SUPER: Tab[] = [
  { nama: 'Dashboard', desc: 'Kehadiran rider dan keaktifan Captain di semua DS', Icon: LayoutDashboard, View: () => <Dashboard klien="semua" /> },
  { nama: 'Rider Management', desc: 'Pindah DS, ubah status, impor dan unduh CSV', Icon: Users, View: DataRider },
  { nama: 'Shift Planner', desc: 'Lihat dan susun jadwal DS mana pun', Icon: CalendarDays, View: () => <JadwalSemua editable /> },
  { nama: 'Schedule Archive', desc: 'Jadwal tersimpan semua DS per minggu', Icon: ListChecks, View: () => <DaftarJadwal bolehHapus /> },
  { nama: 'Report Absensi', desc: 'Isi atau koreksi absensi rider di DS mana pun', Icon: ClipboardCheck, View: () => <AbsensiSemua /> },
  { nama: 'Schedule Compliance', desc: 'Jadwal vs kehadiran sebenarnya, rekap per rider, kunci absensi', Icon: ClipboardList, View: Rekap },
  { nama: 'Order Report', desc: 'Order dan screenshot yang dilaporkan rider per hari, atau data order unggahan klien', Icon: Receipt, View: () => <LaporanOrderMenu ds={null} /> },
  { nama: 'Dash Attendance', desc: 'Sinkron clock-in dari BO, pasangkan hub ke DS, atur jam shift', Icon: UserCheck, View: () => <KehadiranBo /> },
  { nama: 'WA Automation', desc: 'Atur pesan WhatsApp otomatis dan lihat riwayat kirim', Icon: Send, View: () => <PengaturanWa /> },
  { nama: 'Hub Control', desc: 'Buat DS, atur budget, pilih Captain, tambah Super-admin', Icon: Building2, View: () => <Kelola /> },  { nama: 'Fleet', desc: 'Motor listrik, servis rutin, dan kerusakan di semua DS', Icon: Bike, View: Armada },
  { nama: 'Talent Pipeline', desc: 'Kandidat rider dan kebutuhan rekrut tiap DS', Icon: UserPlus, View: ({ me }) => <Rekrutmen me={me} /> },
  { nama: 'Data Import', desc: 'Tambah data lewat CSV atau input manual, dan data performance klien (tab Klien).', Icon: FileUp, View: () => <ImporData /> },
  { nama: 'Access Control', desc: 'Pengguna per peran. Status Arcon dan Captain hanya diubah Super-admin.', Icon: UserCog, View: () => <Pengguna /> },
  { nama: 'Activity Log', desc: 'Semua aktivitas sistem beserta waktu dan pelakunya', Icon: History, View: () => <Riwayat /> },
  { nama: 'System Health', desc: 'Tarikan BO, DS tanpa clock-in, dan pesan WhatsApp: apakah semuanya berjalan normal', Icon: HeartPulse, View: () => <KesehatanSistem /> },
]
// Akun klien: HANYA menu ini. Menu lain tidak dirender dan tidak ada jalan masuknya; pembatasan datanya ada di database.
const KLIEN: Tab[] = [
  { nama: 'Dashboard', desc: 'Performance pengantaran di toko Anda', Icon: LayoutDashboard, View: ({ me }) => <DashboardKlien klienId={me.klien_id as string} /> },
  { nama: 'Detail Order', desc: 'Order per rider per hari dan per toko, persis seperti yang Anda unggah', Icon: ListChecks, View: ({ me }) => <DetailOrder klienId={me.klien_id as string} /> },
  { nama: 'Dash Attendance', desc: 'Kehadiran rider di toko Anda: rider masuk dibanding kebutuhan per shift, dan daftar clock-in', Icon: UserCheck, View: ({ me }) => <AttendanceKlien klienId={me.klien_id as string} /> },
  { nama: 'Unggah Data', desc: 'Unggah Data Performance harian dari sistem Anda', Icon: FileUp, View: ({ me }) => <UnggahKlien klienId={me.klien_id as string} /> },
  { nama: 'Riwayat Unggahan', desc: 'Daftar unggahan yang pernah Anda lakukan', Icon: History, View: ({ me }) => <RiwayatKlien klienId={me.klien_id as string} /> },
]
const CAPTAIN: Tab[] = [
  { nama: 'Jadwal Saya', desc: 'Jadwal kerja Anda', Icon: CalendarCheck, View: JadwalSaya },
  { nama: 'Order Saya', desc: 'Laporkan order dan screenshot Anda', Icon: Receipt, View: ({ me }) => <SayaRider me={me} menu="order" /> },
  { nama: 'Absensi Saya', desc: 'Status absensi Anda per hari', Icon: History, View: ({ me }) => <SayaRider me={me} menu="masuk" /> },
  { nama: 'Report Absensi', desc: 'Tandai rider masuk dan tidak masuk hari ini', Icon: ClipboardCheck, View: Daily },
  { nama: 'Shift Planner', desc: 'Susun jadwal rider DS Anda per minggu', Icon: CalendarDays, View: JadwalDs },
  { nama: 'Schedule Compliance', desc: 'Rekap kehadiran, alpha, dan pengganti di DS Anda', Icon: TrendingUp, View: Rekap },
  { nama: 'Order Report', desc: 'Order dan screenshot yang dilaporkan rider DS Anda', Icon: Receipt, View: ({ ds }) => <LaporanOrderMenu ds={ds} /> },
  { nama: 'Fleet', desc: 'Motor listrik DS Anda dan laporan kerusakan', Icon: Bike, View: Armada },
  { nama: 'Rider Management', desc: 'Kelola rider DS Anda, tarik dari DS lain', Icon: Users, View: DataRider },
  { nama: 'Talent Pipeline', desc: 'Kandidat rider dan kebutuhan rekrut DS Anda', Icon: UserPlus, View: ({ me }) => <Rekrutmen me={me} /> },
  { nama: 'Activity Log', desc: 'Aktivitas DS Anda beserta waktu dan pelakunya', Icon: History, View: () => <Riwayat /> },
]
// Arcon: atasan Captain, memantau beberapa DS. Boleh menyusun jadwal (termasuk otomatis), mengatur kebutuhan harian, mengunci absensi mingguan, dan menonaktifkan rider. Absensi harian dikerjakan Captain; Arcon boleh membantu mengisinya di DS yang dipegang.
const ARCON: Tab[] = [
  { nama: 'Dashboard', desc: 'Kehadiran rider dan keaktifan Captain di DS Anda', Icon: LayoutDashboard, View: () => <Dashboard klien="dipegang" /> },
  { nama: 'Rider Management', desc: 'Rider DS Anda: tambah baru, nonaktifkan yang tidak jalan', Icon: Users, View: DataRider },
  { nama: 'Shift Planner', desc: 'Lihat dan susun jadwal DS Anda, termasuk Susun otomatis', Icon: CalendarDays, View: ({ dsList }) => <JadwalSemua daftar={dsList} editable /> },
  { nama: 'Schedule Archive', desc: 'Jadwal tersimpan DS Anda per minggu', Icon: ListChecks, View: () => <DaftarJadwal /> },
  { nama: 'Report Absensi', desc: 'Bantu isi atau koreksi absensi rider DS Anda', Icon: ClipboardCheck, View: ({ dsList }) => <AbsensiSemua dsList={dsList} /> },
  { nama: 'Fleet', desc: 'Motor listrik, servis rutin, dan kerusakan di DS Anda', Icon: Bike, View: Armada },
  { nama: 'Schedule Compliance', desc: 'Jadwal vs kehadiran sebenarnya, kunci absensi mingguan', Icon: ClipboardList, View: Rekap },
  { nama: 'Dash Attendance', desc: 'Clock-in rider dari BO untuk DS Anda', Icon: UserCheck, View: () => <KehadiranBo bacaSaja /> },
  { nama: 'Order Report', desc: 'Order dan screenshot yang dilaporkan rider DS Anda', Icon: Receipt, View: ({ dsList }) => <LaporanOrderMenu ds={null} dsList={dsList} /> },
  { nama: 'Hub Control', desc: 'Budget rider per shift dan Captain untuk DS Anda', Icon: Building2, View: ({ me, dsList }) => <KelolaArcon me={me} dsList={dsList} /> },  { nama: 'Data Import', desc: 'Tambah data lewat CSV atau input manual. Data dobel dilewati.', Icon: FileUp, View: ({ dsList }) => <ImporData terbatas={dsList} /> },
  { nama: 'Talent Pipeline', desc: 'Kandidat rider dan kebutuhan rekrut DS Anda', Icon: UserPlus, View: ({ me }) => <Rekrutmen me={me} /> },
  { nama: 'Activity Log', desc: 'Aktivitas DS Anda beserta waktu dan pelakunya', Icon: History, View: () => <Riwayat /> },
]
// Recruiter: tim rekrutmen, hanya menu Talent Pipeline (semua DS)
const RECRUITER: Tab[] = [
  { nama: 'Talent Pipeline', desc: 'Kandidat rider, kebutuhan rekrut, dan terima jadi rider', Icon: UserPlus, View: ({ me }) => <Rekrutmen me={me} /> },
]
const RIDER: Tab[] = [{ nama: 'Jadwal Saya', desc: 'Jadwal kerja Anda', Icon: CalendarCheck, View: JadwalSaya }]

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [kode, setKode] = useState(() => store.get('kode') ?? '')
  const [pemulihan, setPemulihan] = useState(false) // true saat pengguna membuka tautan reset password dari email

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = sb.auth.onAuthStateChange((e, s) => {
      setSession(s)
      if (e === 'PASSWORD_RECOVERY') setPemulihan(true)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  if (session === undefined) return <p className="p-6 text-muted-foreground">Memuat…</p>
  if (session && pemulihan) return <PasswordBaru selesai={() => { setPemulihan(false); history.replaceState(null, '', location.pathname) }} />
  if (session) return <AdminApp email={session.user.email ?? ''} />
  if (kode) return <RiderApp kode={kode} out={() => { store.del('kode'); setKode('') }} />
  return <Login onKode={(k) => { store.set('kode', k); setKode(k) }} />
}

const initials = (n: string) => n.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')

// Satu halaman login, toggle Admin (email+password) / Rider (Kode MTR)
function Login({ onKode }: { onKode: (k: string) => void }) {
  const [tab, setTab] = useState<'admin' | 'rider'>('admin')
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  // tautan reset yang kedaluwarsa dikembalikan Supabase lewat #error=... di alamat
  const [err, setErr] = useState(() => (/error_code=otp_expired|error=access_denied/.test(location.hash) ? 'Tautan reset sudah kedaluwarsa atau tidak valid. Minta tautan baru lewat "Lupa password".' : ''))
  const [busy, setBusy] = useState(false)
  const [lupa, setLupa] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setErr('')
    setBusy(true)
    if (tab === 'admin') {
      const { error } = await sb.auth.signInWithPassword({ email: a.trim(), password: b })
      // hanya kredensial yang salah yang disebut "salah"; gangguan sinyal HP tampil apa adanya (diterjemahkan oleh Err)
      if (error) setErr(/invalid login credentials/i.test(error.message) ? 'Email atau password salah' : error.message)
    } else {
      const { data, error } = await sb.rpc('jadwal_rider', { p_kode: a })
      if (error) setErr(error.message)
      else if (data?.length) onKode(a.trim().toUpperCase())
      else setErr('Kode MTR tidak ditemukan atau rider nonaktif')
    }
    setBusy(false)
  }

  return (
    <div className="min-h-screen md:grid md:grid-cols-2">
      <div className="login-kiri hidden md:flex flex-col justify-between p-12 text-white bg-gradient-to-br from-primary via-primary to-primary-deep relative overflow-hidden">
        <div className="absolute -right-24 -bottom-24 size-96 rounded-full bg-white/10" />
        <div className="absolute -right-4 top-32 size-40 rounded-full bg-white/5" />
        <HudOrbit />
        <div className="relative">
          <img src="/dash-logo.png" alt="Dash Electric" className="h-9 w-auto" />
        </div>
        <div className="relative">
          <h2 className="text-4xl font-bold leading-tight mb-4">Every DS on schedule.<br />Every shift on time.</h2>
          <p className="text-white/80 max-w-sm mb-8">Scheduling, attendance, orders, and On-time Performance for every DS, in one place.</p>
          <ul className="space-y-3 text-sm">
            {[
              [CalendarDays, 'Shift Planner with auto-schedule'],
              [ClipboardCheck, 'Real-time attendance and clock-in'],
              [FileUp, 'Rider orders and client order data, summarized per DS'],
              [TrendingUp, 'On-time Performance, fulfillment, and budget trend'],
              [Send, 'Automatic WhatsApp reminders'],
            ].map(([I, t]) => {
              const Icon = I as LucideIcon
              return (
                <li key={t as string} className="flex items-center gap-3">
                  <span className="size-8 rounded-lg bg-white/15 flex items-center justify-center"><Icon size={16} /></span>
                  {t as string}
                </li>
              )
            })}
          </ul>
        </div>
        <div className="relative font-mono text-[11px] uppercase tracking-widest text-white/60">Sistem internal · Dash ORCA · Orbit &amp; Cadence</div>
      </div>

      <div className="relative flex items-center justify-center p-6 min-h-screen md:min-h-0">
        <div className="absolute top-4 right-4"><TemaSwitch /></div>
        {lupa ? <LupaPassword emailAwal={a} balik={() => setLupa(false)} /> : (
        <form onSubmit={submit} className="login-form w-full max-w-sm">
          <div className="md:hidden flex items-center gap-3 mb-8">
            <Logo />
            <div className="font-brand text-xl leading-none"><span className="font-medium">DASH </span><span className="font-extrabold text-primary">ORCA</span></div>
          </div>
          <h1 className="text-2xl font-bold mb-1">Masuk</h1>
          <p className="text-sm text-muted-foreground mb-6">Captain, Arcon, Super-admin, dan klien masuk dengan email. Rider masuk dengan Kode MTR.</p>
          <div className="grid grid-cols-2 gap-1 p-1 mb-5 rounded-lg bg-muted">
            {(['admin', 'rider'] as const).map((t) => (
              <button type="button" key={t} onClick={() => { setTab(t); setErr('') }} className={`tab text-center !px-2 ${tab === t ? 'tab-on' : ''}`}>
                {t === 'admin' ? 'Email' : 'Rider (Kode MTR)'}
              </button>
            ))}
          </div>
          <label className="lbl">{tab === 'admin' ? 'Email' : 'Kode MTR'}</label>
          <input
            className="inp w-full mb-4 !py-2.5"
            type={tab === 'admin' ? 'email' : 'text'}
            inputMode={tab === 'admin' ? 'email' : 'text'}
            autoComplete={tab === 'admin' ? 'username' : 'off'}
            autoCapitalize={tab === 'admin' ? 'none' : 'characters'}
            autoCorrect="off"
            spellCheck={false}
            value={a}
            onChange={(e) => setA(e.target.value)}
            autoFocus
            placeholder={tab === 'admin' ? 'nama@email.com' : 'MTR001'}
          />
          {tab === 'admin' && (
            <>
              <label className="lbl">Password</label>
              <InputPassword value={b} onChange={setB} autoComplete="current-password" />
              <div className="-mt-2 mb-4 text-right">
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => { setLupa(true); setErr('') }}>Lupa password / buat password?</button>
              </div>
            </>
          )}
          <Err msg={err} />
          <button className="btn btn-lg w-full" disabled={busy || !a.trim() || (tab === 'admin' && !b)}>{busy ? 'Memproses…' : 'Masuk'}</button>
          <p className="text-xs text-muted-foreground/70 mt-6 text-center">Akun Captain, Arcon, dan klien dibuat oleh Super-admin. Belum punya password atau lupa? Klik "Lupa password" di atas.</p>
        </form>
        )}
      </div>
    </div>
  )
}

// Kolom password dengan tombol tampilkan / sembunyikan
function InputPassword({ value, onChange, autoFocus, autoComplete }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; autoComplete?: string }) {
  const [lihat, setLihat] = useState(false)
  return (
    <div className="relative mb-4">
      <input className="inp w-full !py-2.5 !pr-11" type={lihat ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} autoComplete={autoComplete} />
      <button type="button" onClick={() => setLihat(!lihat)} aria-label={lihat ? 'Sembunyikan password' : 'Tampilkan password'} title={lihat ? 'Sembunyikan password' : 'Tampilkan password'} className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 text-muted-foreground hover:text-foreground">
        {lihat ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  )
}

// Lupa password / buat password pertama kali: Supabase mengirim tautan ke email, tautan membuka layar PasswordBaru.
// Tidak ada pengaturan password langsung dari halaman ini, jadi orang lain tidak bisa mengganti password hanya dengan tahu email.
function LupaPassword({ emailAwal, balik }: { emailAwal: string; balik: () => void }) {
  const [email, setEmail] = useState(emailAwal.includes('@') ? emailAwal : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [terkirim, setTerkirim] = useState('')
  const [tunggu, setTunggu] = useState(0) // jeda 60 detik sebelum boleh kirim ulang, supaya tidak menghabiskan jatah email
  useEffect(() => {
    if (tunggu <= 0) return
    const t = setTimeout(() => setTunggu(tunggu - 1), 1000)
    return () => clearTimeout(t)
  }, [tunggu])

  async function kirim(e: FormEvent) {
    e.preventDefault()
    setErr('')
    setBusy(true)
    const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin })
    setBusy(false)
    if (error) return setErr(/rate limit|too many|seconds/i.test(error.message) ? 'Terlalu sering meminta tautan. Tunggu beberapa menit lalu coba lagi.' : 'Tautan belum bisa dikirim. Periksa email Anda lalu coba lagi.')
    setTerkirim(email.trim())
    setTunggu(60)
  }

  return (
    <form onSubmit={kirim} className="w-full max-w-sm">
      <div className="md:hidden flex items-center gap-3 mb-8">
        <Logo />
        <div className="font-brand text-xl leading-none"><span className="font-medium">DASH </span><span className="font-extrabold text-primary">ORCA</span></div>
      </div>
      <h1 className="text-2xl font-bold mb-1">Lupa password</h1>
      <p className="text-sm text-muted-foreground mb-6">Masukkan email akun Anda. Kami kirim tautan untuk membuat password baru. Cara ini juga dipakai untuk membuat password pertama kali.</p>
      {terkirim && (
        <div className="mb-4 rounded-lg border border-primary/30 bg-primary-soft p-3 text-sm text-primary-soft-foreground">
          Jika <b>{terkirim}</b> terdaftar, tautan sudah dikirim. Periksa kotak masuk dan folder spam, lalu buka tautannya.
        </div>
      )}
      <label className="lbl">Email</label>
      <input className="inp w-full mb-4 !py-2.5" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus placeholder="nama@email.com" />
      <Err msg={err} />
      <button className="btn btn-lg w-full" disabled={busy || !email.trim() || tunggu > 0}>
        {busy ? 'Mengirim…' : tunggu > 0 ? `Kirim ulang dalam ${tunggu} detik` : terkirim ? 'Kirim ulang tautan' : 'Kirim tautan reset'}
      </button>
      <button type="button" onClick={balik} className="mt-3 w-full text-xs text-primary hover:underline">Kembali ke login</button>
    </form>
  )
}

// Layar setelah pengguna membuka tautan reset dari email: buat password baru
function PasswordBaru({ selesai }: { selesai: () => void }) {
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const kurang = pw.length < 8 ? 'Password minimal 8 karakter' : pw !== pw2 ? 'Konfirmasi password belum sama' : ''

  async function simpan(e: FormEvent) {
    e.preventDefault()
    if (kurang) return setErr(kurang)
    setErr('')
    setBusy(true)
    const { error } = await sb.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) {
      return setErr(
        /same|different from the old/i.test(error.message) ? 'Password baru tidak boleh sama dengan password lama.'
        : /weak|short|characters/i.test(error.message) ? 'Password terlalu lemah. Pakai minimal 8 karakter, campur huruf dan angka.'
        : 'Password belum bisa disimpan. Tautan mungkin sudah kedaluwarsa, minta tautan baru lewat Lupa password.',
      )
    }
    toast.ok('Password baru tersimpan. Anda sudah masuk.')
    selesai()
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center p-6">
      <div className="absolute top-4 right-4"><TemaSwitch /></div>
      <form onSubmit={simpan} className="w-full max-w-sm">
        <div className="flex items-center gap-3 mb-8">
          <Logo />
          <div className="font-brand text-xl leading-none"><span className="font-medium">DASH </span><span className="font-extrabold text-primary">ORCA</span></div>
        </div>
        <h1 className="text-2xl font-bold mb-1">Buat password baru</h1>
        <p className="text-sm text-muted-foreground mb-6">Pilih password yang mudah Anda ingat tapi sulit ditebak. Minimal 8 karakter.</p>
        <label className="lbl">Password baru</label>
        <InputPassword value={pw} onChange={setPw} autoFocus autoComplete="new-password" />
        <label className="lbl">Ulangi password baru</label>
        <InputPassword value={pw2} onChange={setPw2} autoComplete="new-password" />
        <Err msg={err} />
        <button className="btn btn-lg w-full" disabled={busy || !pw || !pw2}>{busy ? 'Menyimpan…' : 'Simpan password'}</button>
        <button type="button" onClick={async () => { await sb.auth.signOut(); selesai() }} className="mt-3 w-full text-xs text-primary hover:underline">Batal dan kembali ke login</button>
      </form>
    </div>
  )
}

const tabsDari = (peran: Me['peran']) => peran === 'klien' ? KLIEN : peran === 'super_admin' ? SUPER : peran === 'captain' ? CAPTAIN : peran === 'arcon' ? ARCON : peran === 'recruiter' ? RECRUITER : RIDER

function AdminApp({ email }: { email: string }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [ds, setDs] = useState<Ds | null>(null)
  const [dsList, setDsList] = useState<Ds[]>([])
  const [tab, setTab] = useState(0)
  const [galat, setGalat] = useState('')
  const tabBar = useRef<HTMLElement>(null)
  // Super-admin boleh "melihat sebagai klien": hanya TAMPILAN (menu dan wording klien); hak di database tetap hak Super-admin
  const [lihatKlien, setLihatKlien] = useState<{ id: string; nama: string; tabAsal: number } | null>(null)
  // Tinggi spanduk diukur (bisa membungkus jadi dua baris di layar sedang) supaya header yang menempel tidak tertutup spanduk
  const spanduk = useRef<HTMLDivElement>(null)
  const [tinggiSpanduk, setTinggiSpanduk] = useState(0)
  const adaLihat = !!lihatKlien
  // Akun klien (dan pratinjau klien milik Super-admin) memakai gaya Linear ('formal') sebagai BAWAAN. Pilihan gaya yang sudah tersimpan di perangkat
  // tidak ditimpa. Bawaan ini tidak disimpan: yang tersimpan hanya pilihan yang dibuat sendiri lewat pemilih gaya. Saat selesai (keluar dari
  // pratinjau atau logout), atribut kembali mengikuti pilihan tersimpan, supaya orang berikutnya di perangkat yang sama tidak ikut bergaya Linear.
  const jadiKlien = me?.peran === 'klien'
  const praKlien = adaLihat && me?.peran === 'super_admin'
  useEffect(() => {
    if (!jadiKlien && !praKlien) return
    if (!praKlien && store.get('gaya') !== null) return // akun klien yang sudah memilih gaya: dihormati
    const el = document.documentElement
    el.dataset.gaya = 'formal'
    return () => {
      const g = store.get('gaya')
      if (g === 'cyber' || g === 'glass' || g === 'neumorphism') { el.dataset.gaya = 'glass'; sinkronGayaGlass() } // Glass 3D: terang = Glass, gelap = 3D Neumorphism; pilihan lama dialihkan
      else if (g === null || g === 'formal') el.dataset.gaya = 'formal' // belum pernah memilih = bawaan Linear (lihat index.html)
      else delete el.dataset.gaya
    }
  }, [jadiKlien, praKlien])
  useEffect(() => {
    const el = spanduk.current
    if (!adaLihat || !el) return setTinggiSpanduk(0)
    const ukur = () => setTinggiSpanduk(el.offsetHeight)
    ukur()
    const ro = new ResizeObserver(ukur)
    ro.observe(el)
    return () => ro.disconnect()
  }, [adaLihat])

  useEffect(() => {
    ;(async () => {
      // '*' (bukan daftar kolom): kolom baru seperti klien_id tidak boleh membuat login SEMUA orang gagal bila kode terpasang sebelum migrasinya
      const { data, error } = await sb.from('riders').select('*').eq('email', email.toLowerCase()).maybeSingle()
      // gagal memuat (mis. sinyal HP putus) bukan berarti akun tidak terdaftar
      if (error) return setGalat(error.message)
      // Akun klien ada di tabel yang sama dengan orang lain (peran 'klien'); yang tampil di header adalah nama kliennya
      if (data?.peran === 'klien') {
        if (!data.klien_id) return setMe(null) // dilarang CHECK database; jangan sampai jatuh ke tampilan klien tanpa batas
        const kl = await sb.from('klien').select('nama').eq('id', data.klien_id).maybeSingle()
        return setMe({ ...(data as Me), nama: kl.data?.nama ?? data.nama })
      }
      // DS dimuat lebih dulu daripada me, supaya Captain tidak sempat melihat "belum ditunjuk" sebelum DS-nya terbaca
      if (data?.peran === 'arcon') {
        const r = await sb.from('ds').select('*').eq('arcon_id', data.id).order('nama')
        setDsList(((r.data ?? []) as Ds[]).filter(dsAktif))
      }
      if (data?.peran === 'captain') {
        const r = await sb.from('ds').select('*').eq('captain_id', data.id).maybeSingle()
        setDs(r.data as Ds | null)
      }
      setMe(data as Me | null)
    })()
  }, [email])

  // Tautan dari pesan WhatsApp: ?tab=rekap&tgl=YYYY-MM-DD membuka Schedule Compliance, ?tab=absensi membuka Report Absensi
  useEffect(() => {
    if (!me) return
    const t = new URLSearchParams(location.search).get('tab')
    const nama = t === 'rekap' ? 'Schedule Compliance' : t === 'absensi' ? 'Report Absensi' : ''
    const i = tabsDari(me.peran).findIndex((x) => x.nama === nama)
    if (i >= 0) setTab(i)
  }, [me])

  // Ganti menu: halaman kembali ke atas dan tab yang aktif digeser ke tengah bar tab (di HP bar-nya bisa digulir)
  useEffect(() => {
    window.scrollTo(0, 0)
    tabBar.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [tab])

  if (galat)
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-sm card text-center !p-6">
          <ShieldCheck className="mx-auto mb-3 text-muted-foreground/70" size={32} />
          <p className="mb-4 text-sm">Data akun belum bisa dimuat. Periksa internet Anda lalu coba lagi.</p>
          <button className="btn" onClick={() => location.reload()}>Muat ulang</button>
        </div>
      </div>
    )
  if (me === undefined) return <p className="p-6 text-muted-foreground">Memuat…</p>
  if (me === null)
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-sm card text-center !p-6">
          <ShieldCheck className="mx-auto mb-3 text-muted-foreground/70" size={32} />
          <p className="mb-4 text-sm">Email <b>{email}</b> belum terdaftar sebagai Captain atau Super-admin, atau akunnya sedang nonaktif. Hubungi Super-admin.</p>
          <button className="btn" onClick={() => sb.auth.signOut()}>Keluar</button>
        </div>
      </div>
    )

  const lihat = me.peran === 'super_admin' ? lihatKlien : null
  const tampil: Me = lihat ? { ...me, peran: 'klien', nama: lihat.nama, klien_id: lihat.id } : me
  const mulaiLihat = (k: { id: string; nama: string }) => { setLihatKlien({ ...k, tabAsal: tab }); setTab(0) }
  const keluarLihat = () => { setTab(lihatKlien?.tabAsal ?? 0); setLihatKlien(null) }
  const tabs = tabsDari(tampil.peran)
  const lokasi = ds ? ds.nama : tampil.peran === 'arcon' ? `${dsList.length} DS` : ''
  const cur = tabs[tab] ?? tabs[0]
  const peran = lihat ? 'pratinjau klien' : tampil.peran === 'klien' ? 'portal klien' : tampil.peran.replace('_', '-')
  const tgl = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })

  return (
    <LihatKlienCtx.Provider value={me.peran === 'super_admin' ? mulaiLihat : null}>
    <div className="app-shell min-h-screen md:flex">
      <aside className="hidden md:flex w-60 shrink-0 flex-col sidebar-bg text-sidebar-foreground p-3 sticky top-0 h-screen overflow-hidden">
        <div className="flex items-center gap-3 px-2 mb-4 mt-1">
          <Logo small />
          <div>
            <div className="font-brand text-lg leading-none text-white"><span className="font-medium">DASH </span><span className="font-extrabold">ORCA</span></div>
            <div className="text-[10px] tracking-wide mt-1.5 text-white/50">Orbit &amp; Cadence</div>
          </div>
        </div>
        <div className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/30">Menu</div>
        <nav className="space-y-1 flex-1 overflow-y-auto overflow-x-hidden">
          {tabs.map((t, i) => (
            <button key={t.nama} onClick={() => setTab(i)} className={`nav ${i === tab ? 'nav-on' : ''}`}>
              <IkonMenu Icon={t.Icon} size={18} />
              {t.nama}
              {t.nama === 'Hub Control' && tampil.peran === 'super_admin' && <LencanaPengajuan />}
            </button>
          ))}
        </nav>
        <div className="mt-3 rounded-2xl bg-white/[0.05] ring-1 ring-white/10 p-2.5 flex items-center gap-2">
          <div className="size-9 rounded-full bg-primary text-white text-sm font-bold flex items-center justify-center">{initials(tampil.nama)}</div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-sm font-semibold text-white truncate">{tampil.nama}</div>
            <div className="font-mono text-[10px] uppercase tracking-wider truncate">{peran}{lokasi ? ` · ${lokasi}` : ''}</div>
          </div>
          <button onClick={() => sb.auth.signOut()} title="Keluar" className="p-2 rounded-md hover:bg-white/10 hover:text-white"><LogOut size={16} /></button>
        </div>
      </aside>

      <div className="flex-1 min-w-0">
        {lihat && (
          <div ref={spanduk} className="sticky top-0 z-20 flex flex-wrap items-center gap-3 bg-primary px-4 py-2 text-sm text-primary-foreground">
            <Eye size={16} className="shrink-0" />
            <span className="min-w-60 flex-1">Anda melihat tampilan klien <b>{lihat.nama}</b>, persis seperti yang klien lihat. Unggahan dari sini tetap tercatat atas nama Anda.</span>
            <button type="button" className="btn2 !min-h-0 !py-1" onClick={keluarLihat}>Keluar dari tampilan klien</button>
          </div>
        )}
        <div className="md:hidden bg-sidebar text-white px-4 py-3 flex items-center gap-3">
          <Logo small />
          <div className="flex-1 leading-tight min-w-0">
            <div className="text-sm font-semibold truncate">{tampil.nama}</div>
            <div className="font-mono text-[10px] uppercase tracking-wider text-sidebar-foreground truncate">{peran}{lokasi ? ` · ${lokasi}` : ''}</div>
          </div>
          <TemaToggle className="hover:!bg-white/10" />
          <button onClick={() => sb.auth.signOut()} className="p-2"><LogOut size={18} /></button>
        </div>
        <nav ref={tabBar} className="md:hidden flex gap-1 p-2 bg-card border-b border-border overflow-x-auto no-scrollbar">
          {tabs.map((t, i) => (
            <button key={t.nama} onClick={() => setTab(i)} aria-current={i === tab ? 'page' : undefined} className={`tab ${i === tab ? 'tab-on' : ''}`}>{t.nama}</button>
          ))}
        </nav>

        <header className={`px-4 md:px-5 py-2.5 flex flex-wrap items-center gap-3 border-b border-border bg-card/80 backdrop-blur md:sticky z-10`} style={{ top: lihat ? tinggiSpanduk : 0 }}><div className="size-9 rounded-xl bg-primary-soft text-primary flex items-center justify-center"><IkonMenu Icon={cur.Icon} size={18} /></div>
          <div className="flex-1 min-w-60">
            <h2 className="text-base md:text-lg font-bold leading-tight">{cur.nama}</h2>
            <p className="text-xs text-muted-foreground leading-snug">{cur.desc}</p>
          </div>
          <span className="hidden lg:inline font-mono text-xs text-muted-foreground bg-muted rounded-full px-3 py-1.5">{tgl}</span>
          <div className="hidden md:block"><TemaSwitch /></div>
        </header>
        <main className="px-4 md:px-5 py-4">
          {tampil.peran === 'captain' && <Notif me={tampil} />}
          <div key={tab} className="rise"><cur.View me={tampil} ds={ds} dsList={dsList} /></div>
        </main>
      </div>
    </div>
    </LihatKlienCtx.Provider>
  )
}

// Captain lama dinotifikasi saat ridernya ditarik
function Notif({ me }: { me: Me }) {
  const n = useRows<{ id: string; pesan: string }>(
    () => sb.from('notifikasi').select('id,pesan').eq('penerima_id', me.id).eq('dibaca', false).order('waktu', { ascending: false }),
    [me.id],
  )
  if (!n.rows.length) return null
  return (
    <div className="bg-primary-soft border border-primary/30 rounded-xl p-3 mb-4 text-sm space-y-1">
      {n.rows.map((x) => (
        <div key={x.id} className="flex items-center gap-2">
          <BellRing size={16} className="text-primary shrink-0" />
          <span>{x.pesan}</span>
          <button className="underline text-primary-soft-foreground ml-auto shrink-0" onClick={async () => { await sb.from('notifikasi').update({ dibaca: true }).eq('id', x.id); n.reload() }}>
            Tandai sudah dibaca
          </button>
        </div>
      ))}
    </div>
  )
}
