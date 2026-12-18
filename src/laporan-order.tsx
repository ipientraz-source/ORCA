// Laporan order harian rider: jumlah order yang dibawa + screenshot order sebagai bukti.
// Rider (login Kode MTR, tanpa akun Supabase) memakai Edge Function laporan-order-rider. Captain, Arcon, dan Super-admin membaca langsung lewat RLS.
import { useEffect, useRef, useState } from 'react'
import { Download, ImagePlus, X } from 'lucide-react'
import { sb, today, addDays, hari, useRows, toast, Err, Kosong, Field, Select, usePage, Pagination, type Ds, dsAktif } from './lib'
import { InputTanggal } from './tanggal'
import { FotoGaleri, kecilkan } from './armada-lib'
import { RekapOrder, unduhCsv } from './rekap-order'
import { DetailOrder } from './dashboard-klien-ui'
import { OrderPerShiftMenu } from './order-per-shift-ui'

const MAKS_FOTO = 10 // sama dengan batas di Edge Function dan tabel
const HARI_MUNDUR = 7
const SHIFT: Record<string, string> = { pagi: 'Pagi', tengah: 'Middle', siang: 'Siang' }
const URUT = ['pagi', 'tengah', 'siang']
// Shift awal formulir rider: sebelum pukul 14.00 jam setempat DS-nya Pagi, sesudahnya Siang. Rider bisa menggantinya.
// zona dari ds.zona (WIB, WITA, WIT); Edge Function lama belum mengirimnya, jadi bawaannya WIB.
const JAM_ZONA: Record<string, number> = { WIB: 7, WITA: 8, WIT: 9 }
const shiftAwal = (zona?: string) => (new Date(Date.now() + (JAM_ZONA[zona ?? 'WIB'] ?? 7) * 3600 * 1000).getUTCHours() < 14 ? 'pagi' : 'siang')
const jam = (s: string) => new Date(s).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' })

type FotoLap = { path: string; url: string | null }
type Lap = { tanggal: string; shift: string; jumlah_order: number; catatan: string | null; foto: FotoLap[]; diubah: string }
type Muat = { rider: { nama: string; ds_nama: string | null; zona?: string }; hari_ini: string; laporan: Lap[] }

// Edge Function mengembalikan pesan kesalahan berbahasa Indonesia di badan respons; ambil itu, bukan pesan teknis bawaan.
async function panggil<T>(body: FormData | Record<string, unknown>): Promise<{ data?: T; error?: string }> {
  const { data, error } = await sb.functions.invoke('laporan-order-rider', { body })
  if (error) {
    let pesan = error.message
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      try {
        const j = await ctx.json()
        if (j?.error) pesan = j.error
      } catch { /* pakai pesan bawaan */ }
    }
    return { error: /not found|404/i.test(pesan) ? 'Fitur ini belum aktif di server. Hubungi admin.' : pesan }
  }
  return { data: data as T }
}

// ───────── Rider ─────────
export function LaporanOrderRider({ kode }: { kode: string }) {
  const [data, setData] = useState<Muat | null>(null)
  const [err, setErr] = useState('')
  const [tgl, setTgl] = useState(today())
  const [sh, setSh] = useState(shiftAwal())
  const shiftDiatur = useRef(false)
  const [jumlah, setJumlah] = useState('')
  const [catatan, setCatatan] = useState('')
  const [tahan, setTahan] = useState<FotoLap[]>([]) // foto yang sudah tersimpan dan masih dipakai
  const [baru, setBaru] = useState<{ blob: Blob; url: string }[]>([]) // foto baru, diunggah saat Simpan
  const [sibuk, setSibuk] = useState(false)
  const [kecil, setKecil] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const pratinjau = useRef<string[]>([])

  const lepas = () => { pratinjau.current.forEach((u) => URL.revokeObjectURL(u)); pratinjau.current = [] }
  useEffect(() => lepas, [])

  const muat = async () => {
    const r = await panggil<Muat>({ aksi: 'ambil', kode })
    if (r.error) return setErr(r.error)
    setErr('')
    setData(r.data!)
    // pemuatan pertama saja: pemuatan ulang setelah simpan tidak boleh menimpa shift yang sedang dipilih rider
    if (!shiftDiatur.current) { shiftDiatur.current = true; setSh(shiftAwal(r.data!.rider.zona)) }
  }
  useEffect(() => { muat() }, [kode]) // eslint-disable-line react-hooks/exhaustive-deps

  // Isi formulir dari laporan tanggal dan shift yang dipilih (kosong bila belum ada)
  useEffect(() => {
    const l = data?.laporan.find((x) => x.tanggal === tgl && x.shift === sh)
    setJumlah(l ? String(l.jumlah_order) : '')
    setCatatan(l?.catatan ?? '')
    setTahan(l?.foto ?? [])
    lepas()
    setBaru([])
  }, [data, tgl, sh])

  const sisa = MAKS_FOTO - tahan.length - baru.length
  async function pilih(files: FileList | null) {
    if (!files?.length) return
    if (files.length > sisa) toast(`Maksimal ${MAKS_FOTO} foto per laporan.`)
    setKecil(true)
    const tambah: { blob: Blob; url: string }[] = []
    for (const f of [...files].slice(0, Math.max(sisa, 0))) {
      try {
        const blob = await kecilkan(f)
        const url = URL.createObjectURL(blob)
        pratinjau.current.push(url)
        tambah.push({ blob, url })
      } catch { toast(/hei[cf]/i.test(`${f.type} ${f.name}`) ? 'Format foto (HEIC) tidak didukung. Ambil screenshot layar atau ubah ke JPEG, lalu coba lagi.' : 'Foto tidak bisa diproses. Coba foto lain.') }
    }
    if (tambah.length) setBaru((b) => [...b, ...tambah])
    setKecil(false)
    if (input.current) input.current.value = ''
  }

  async function simpan() {
    const n = jumlah.trim() === '' ? NaN : Number(jumlah)
    if (!Number.isInteger(n) || n < 0 || n > 999) return toast('Isi jumlah order dengan angka 0 sampai 999.')
    if (n > 0 && tahan.length + baru.length === 0) return toast('Unggah minimal satu screenshot order sebagai bukti.')
    const fd = new FormData()
    fd.append('aksi', 'simpan')
    fd.append('kode', kode)
    fd.append('tanggal', tgl)
    fd.append('shift', sh)
    fd.append('jumlah', String(n))
    fd.append('catatan', catatan)
    fd.append('simpan', JSON.stringify(tahan.map((p) => p.path)))
    baru.forEach((b, i) => fd.append('foto', b.blob, `ss-${i + 1}.jpg`))
    setSibuk(true)
    const r = await panggil<{ ok: boolean }>(fd)
    setSibuk(false)
    if (r.error) return toast(r.error)
    toast.ok('Laporan tersimpan')
    muat()
  }

  const tersimpan = data?.laporan.find((x) => x.tanggal === tgl && x.shift === sh)
  const daftarHari = Array.from({ length: HARI_MUNDUR + 1 }, (_, i) => addDays(today(), -i))
  return (
    <div className="space-y-4">
      <Err msg={err} />
      <div className="card !mb-0 space-y-3">
        <div className="flex items-center gap-2">
          <InputTanggal className="inp" value={tgl} min={addDays(today(), -HARI_MUNDUR)} max={today()} onChange={(e) => e.target.value && setTgl(e.target.value)} />
          <b className="text-sm">{hari(tgl)}</b>
        </div>
        <Field label="Shift yang kamu kerjakan" hint="Satu laporan untuk satu shift. Kerja dua shift? Isi laporan masing-masing.">
          <div role="radiogroup" aria-label="Shift" className="flex gap-2">
            {URUT.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={sh === k} onClick={() => setSh(k)} className={`tab !px-3 flex-1 ${sh === k ? 'tab-on' : 'border border-border'}`}>{SHIFT[k]}</button>
            ))}
          </div>
        </Field>
        <Field label="Jumlah order yang kamu bawa" hint="Isi 0 kalau hari itu tidak ada order.">
          <input className="inp w-full !text-lg" inputMode="numeric" placeholder="0" value={jumlah} onChange={(e) => setJumlah(e.target.value.replace(/\D/g, '').slice(0, 3))} />
        </Field>
        <Field label="Screenshot order" hint={`Wajib minimal satu bila ada order. ${tahan.length + baru.length}/${MAKS_FOTO} foto, dikecilkan otomatis sebelum diunggah.`}>
          <div className="flex flex-wrap items-center gap-2">
            {tahan.map((p) => (
              <span key={p.path} className="relative">
                {p.url ? <a href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="Screenshot order" className="size-20 rounded-lg border border-border object-cover" /></a> : <span className="block size-20 animate-pulse rounded-lg bg-muted" />}
                <button type="button" aria-label="Hapus foto" onClick={() => setTahan((t) => t.filter((x) => x.path !== p.path))} className="absolute -right-1.5 -top-1.5 flex size-6 items-center justify-center rounded-full bg-foreground text-background"><X size={13} /></button>
              </span>
            ))}
            {baru.map((b) => (
              <span key={b.url} className="relative">
                <img src={b.url} alt="Foto baru" className="size-20 rounded-lg border-2 border-primary object-cover" />
                <button type="button" aria-label="Hapus foto" onClick={() => { URL.revokeObjectURL(b.url); setBaru((x) => x.filter((y) => y.url !== b.url)) }} className="absolute -right-1.5 -top-1.5 flex size-6 items-center justify-center rounded-full bg-foreground text-background"><X size={13} /></button>
              </span>
            ))}
            {sisa > 0 && (
              <button type="button" className="btn2 !h-20" disabled={kecil || sibuk} onClick={() => input.current?.click()}>
                <ImagePlus size={16} />{kecil ? 'Memproses…' : 'Tambah foto'}
              </button>
            )}
          </div>
          <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={(e) => pilih(e.target.files)} />
        </Field>
        <Field label="Catatan (opsional)">
          <input className="inp w-full" maxLength={500} placeholder="Contoh: banyak order batal, hujan deras" value={catatan} onChange={(e) => setCatatan(e.target.value)} />
        </Field>
        <button className="btn btn-lg w-full" disabled={sibuk || kecil || !data} onClick={simpan}>{sibuk ? 'Menyimpan…' : tersimpan ? 'Perbarui laporan' : 'Kirim laporan'}</button>
        {tersimpan && <p className="text-xs text-muted-foreground">Terakhir disimpan pukul {jam(tersimpan.diubah)}. Kamu masih bisa mengubahnya sampai {HARI_MUNDUR} hari ke belakang.</p>}
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">Riwayat {HARI_MUNDUR + 1} hari terakhir</h3>
        <ul className="space-y-2">
          {daftarHari.map((d) => {
            const ls = (data?.laporan.filter((x) => x.tanggal === d) ?? []).sort((a, b) => URUT.indexOf(a.shift) - URUT.indexOf(b.shift))
            return (
              <li key={d}>
                <button type="button" onClick={() => { setTgl(d); if (ls.length && !ls.some((l) => l.shift === sh)) setSh(ls[0].shift) }} className={`card !mb-0 !p-3 flex w-full items-center justify-between gap-3 text-left ${d === tgl ? '!border-primary' : ''}`}>
                  <span className="text-sm font-semibold">{hari(d)}{d === today() && <span className="badge ml-2 bg-primary-soft text-primary-soft-foreground">Hari ini</span>}</span>
                  <span className="flex flex-wrap justify-end gap-1">
                    {ls.length ? ls.map((l) => <span key={l.shift} className="badge bg-success-soft text-success">{SHIFT[l.shift]} · {l.jumlah_order} order · {l.foto.length} foto</span>) : <span className="badge bg-warning-soft text-warning">Belum lapor</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

// ───────── Captain, Arcon, Super-admin ─────────
// Captain: DS-nya. Arcon: DS yang dipegang (dsList dari App). Super-admin: semua DS.
// Super-admin dan Arcon punya dropdown sumber: "Report order" (dilaporkan rider) atau "Data klien" (unggahan klien, Detail Order).
// Arcon hanya melihat toko klien di DS yang dipegang (dijaga di database). Captain langsung melihat Report order, tanpa dropdown.
export function LaporanOrderMenu({ ds, dsList }: { ds: Ds | null; dsList?: Ds[] }) {
  const [sumber, setSumber] = useState<'report' | 'klien' | 'shift'>('report')
  if (ds) return <LaporanOrderIsi ds={ds} dsList={dsList} />
  return (
    <div>
      <Select className="mb-3 w-72 max-w-full" lebarMin={288} value={sumber} onChange={(v) => setSumber(v as 'report' | 'klien' | 'shift')}
        opsi={[{ value: 'report', label: 'Report order (dilaporkan rider)' }, { value: 'klien', label: 'Data klien (unggahan klien)' }, ...(dsList ? [] : [{ value: 'shift', label: 'Order per shift (estimasi)' }])]} />
      {sumber === 'klien' ? <DetailOrder terbatas={!!dsList} /> : sumber === 'shift' ? <OrderPerShiftMenu /> : <LaporanOrderIsi ds={ds} dsList={dsList} />}
    </div>
  )
}

function LaporanOrderIsi({ ds, dsList }: { ds: Ds | null; dsList?: Ds[] }) {
  const semua = useRows<Ds>(() => (ds || dsList ? Promise.resolve({ data: [], error: null }) : sb.from('ds').select('*').order('nama')), [ds?.id, dsList?.length])
  const daftar = (ds ? [ds] : dsList ?? semua.rows).filter(dsAktif)
  const [ids, setIds] = useState<string[] | null>(null) // null = belum memilih: DS pertama
  const [sub, setSub] = useState<'harian' | 'rekap'>('harian')
  const [awal, setAwal] = useState<AwalHarian & { n: number } | null>(null) // penelusuran dari Rekap: DS, rentang, dan kata cari yang dibawa ke Harian
  const dipilih = ids === null ? daftar.slice(0, 1) : daftar.filter((d) => ids.includes(d.id))
  const lihatHarian = (p: { dsId: string; dari: string; sampai: string; q: string }) => {
    // Harian dibatasi MAKS_RENTANG hari; rentang Rekap yang lebih panjang dipotong ke hari terakhirnya
    const dari = Date.parse(p.sampai) - Date.parse(p.dari) > (MAKS_RENTANG - 1) * 86400000 ? addDays(p.sampai, -(MAKS_RENTANG - 1)) : p.dari
    setIds([p.dsId])
    setAwal((a) => ({ dari, sampai: p.sampai, q: p.q, n: (a?.n ?? 0) + 1 }))
    setSub('harian')
  }
  if (!ds && !daftar.length) return <Kosong teks="Belum ada DS" hint="Laporan order muncul setelah ada DS yang Anda pegang." />
  return (
    <div>
      <div role="tablist" aria-label="Tampilan laporan order" className="mb-3 flex gap-2">
        {([['harian', 'Harian'], ['rekap', 'Rekap']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={sub === k} onClick={() => setSub(k)} className={`tab !px-3 ${sub === k ? 'tab-on' : 'border border-border bg-card'}`}>{label}</button>
        ))}
      </div>
      {sub === 'rekap' ? <RekapOrder lihatHarian={lihatHarian} /> : (
        <>
          {!ds && <Select className="mb-3 w-72 max-w-full" multi cari value={dipilih.map((d) => d.id)} onChange={setIds} placeholder="Pilih DS" opsi={daftar.map((d) => ({ value: d.id, label: d.nama }))} />}
          {dipilih.length ? <LaporanOrderDs key={awal?.n ?? 0} dsl={dipilih} awal={awal ?? undefined} /> : <div className="card"><Kosong teks="Pilih minimal satu DS" /></div>}
        </>
      )}
    </div>
  )
}

// PostgREST membatasi 1000 baris per permintaan: ambil berhalaman sampai habis (maksimal 10 halaman).
export async function ambilSemua<T>(buat: (dari: number, sampai: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const hasil: T[] = []
  for (let i = 0; i < 10; i++) {
    const { data, error } = await buat(i * 1000, i * 1000 + 999)
    if (error) return { data: hasil, error }
    const baris = (data ?? []) as T[]
    hasil.push(...baris)
    if (baris.length < 1000) break
  }
  return { data: hasil, error: null }
}

type Lihat = { rider_id: string; tanggal: string; shift: string; jumlah_order: number; catatan: string | null; foto: string[]; diubah: string }
type RiderDs = { id: string; nama: string; kode_mtr: string | null; ds_id: string }
type BarisLap = { key: string; r: RiderDs; tanggal: string; shift: string; l?: Lihat }
const MAKS_RENTANG = 31
const PRESET_HARIAN = [
  { k: 'hari', label: 'Hari ini', dari: () => today() },
  { k: '7', label: '7 hari', dari: () => addDays(today(), -6) },
  { k: 'bulan', label: 'Bulan ini', dari: () => today().slice(0, 8) + '01' },
] as const

type AwalHarian = { dari: string; sampai: string; q: string }
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const MAKS_BARIS = 10000 // batas ambilSemua (10 halaman x 1000)

// dsl: satu atau beberapa DS terpilih; semua kueri memakai `in (...)` pada DS itu.
function LaporanOrderDs({ dsl, awal }: { dsl: Ds[]; awal?: AwalHarian }) {
  const ids = dsl.map((d) => d.id)
  const kunci = ids.join(',')
  const banyakDs = dsl.length > 1
  const namaDs = new Map(dsl.map((d) => [d.id, d.nama]))
  const [dari, setDari] = useState(awal?.dari ?? today())
  const [sampai, setSampai] = useState(awal?.sampai ?? today())
  const [preset, setPreset] = useState<string>(awal ? 'bebas' : 'hari')
  const [q, setQ] = useState(awal?.q ?? '')
  const [saring, setSaring] = useState<'semua' | 'belum' | 'sudah'>('semua')
  const kalender = Math.round((Date.parse(sampai) - Date.parse(dari)) / 86400000) + 1
  const salah = dari > sampai ? 'Tanggal awal harus sebelum tanggal akhir.' : kalender > MAKS_RENTANG ? `Rentang maksimal ${MAKS_RENTANG} hari. Untuk periode lebih panjang pakai menu Schedule Compliance.` : ''
  const kosong = Promise.resolve({ data: [], error: null })
  const riders = useRows<RiderDs>(() => ambilSemua((a, b) => sb.from('riders').select('id,nama,kode_mtr,ds_id').in('ds_id', ids).eq('status', 'aktif').in('peran', ['rider', 'captain']).order('nama').order('id').range(a, b)), [kunci])
  const jd = useRows<{ rider_id: string; tanggal: string; shift: string }>(() => (salah ? kosong : ambilSemua((a, b) => sb.from('jadwal').select('rider_id,tanggal,shift').in('ds_id', ids).neq('shift', 'off').gte('tanggal', dari).lte('tanggal', sampai).order('tanggal').order('rider_id').range(a, b))), [kunci, dari, sampai, salah])
  const lap = useRows<Lihat>(() => (salah ? kosong : ambilSemua((a, b) => sb.from('laporan_order').select('rider_id,tanggal,shift,jumlah_order,catatan,foto,diubah').in('ds_id', ids).gte('tanggal', dari).lte('tanggal', sampai).order('tanggal').order('rider_id').order('shift').range(a, b))), [kunci, dari, sampai, salah])
  // ambilSemua berhenti di 10 halaman: kalau penuh, angkanya terpotong dan harus dikatakan.
  const penuh = lap.rows.length >= MAKS_BARIS || jd.rows.length >= MAKS_BARIS || riders.rows.length >= MAKS_BARIS

  const rider = new Map(riders.rows.map((r) => [r.id, r]))
  const jadwal = new Map(jd.rows.map((j) => [`${j.tanggal}|${j.rider_id}`, j.shift])) // hari-rider terjadwal -> shift jadwalnya
  const sudahLapor = new Set(lap.rows.map((l) => `${l.tanggal}|${l.rider_id}`))
  // Satu baris per laporan (per shift). Hari-rider terjadwal tanpa laporan satu baris "Belum lapor". Rider tak terjadwal ikut tampil bila tetap melapor.
  const baris: BarisLap[] = [
    ...lap.rows.flatMap((l) => { const r = rider.get(l.rider_id); return r ? [{ key: `${l.tanggal}|${l.rider_id}|${l.shift}`, r, tanggal: l.tanggal, shift: l.shift, l }] : [] }),
    ...[...jadwal].filter(([k]) => !sudahLapor.has(k)).flatMap(([k, shift]) => { const [tanggal, id] = k.split('|'); const r = rider.get(id); return r ? [{ key: `${k}|belum`, r, tanggal, shift, l: undefined }] : [] }),
  ].sort((a, b) => b.tanggal.localeCompare(a.tanggal) || a.r.nama.localeCompare(b.r.nama) || URUT.indexOf(a.shift) - URUT.indexOf(b.shift))
  const terjadwal = jadwal.size
  const sudah = [...jadwal.keys()].filter((k) => sudahLapor.has(k)).length
  const totalOrder = lap.rows.reduce((n, l) => n + l.jumlah_order, 0)
  const rows = baris.filter(({ r, l }) => (r.nama + (r.kode_mtr ?? '')).toLowerCase().includes(q.toLowerCase()) && (saring === 'semua' || (saring === 'sudah') === !!l))
  const pg = usePage(rows, [q, saring, dari, sampai, kunci])
  const atur = (k: string, a: string, b: string) => { setPreset(k); setDari(a); setSampai(b) }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {PRESET_HARIAN.map((p) => (
          <button key={p.k} className={`tab !px-3 ${preset === p.k ? 'tab-on' : 'border border-border bg-card'}`} onClick={() => atur(p.k, p.dari(), today())}>{p.label}</button>
        ))}
        <InputTanggal className="inp" value={dari} max={sampai} onChange={(e) => { if (e.target.value) { setPreset('bebas'); setDari(e.target.value) } }} />
        <span>–</span>
        <InputTanggal className="inp" value={sampai} min={dari} max={today()} onChange={(e) => { if (e.target.value) { setPreset('bebas'); setSampai(e.target.value) } }} />
        <input className="inp ml-auto" placeholder="cari rider / Kode MTR" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Err msg={salah || riders.err || jd.err || lap.err || (penuh ? 'Data terlalu banyak (batas 10.000 baris), angka bisa terpotong. Pilih lebih sedikit DS atau persingkat periode.' : '')} />
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="badge bg-primary-soft text-primary-soft-foreground">{sudah} dari {terjadwal} hari-rider terjadwal sudah lapor</span>
        <span className="badge bg-muted text-muted-foreground">Total {totalOrder.toLocaleString('id-ID')} order</span>
        <span className="badge bg-muted text-muted-foreground">{kalender > 0 ? kalender : 0} hari</span>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <button className="btn2 !px-3" disabled={!rows.length} title="Unduh baris yang sedang tampil (mengikuti DS, periode, pencarian, dan filter status)"
            onClick={() => unduhCsv(`laporan-order-harian-${slug(banyakDs ? `${dsl.length} ds` : dsl[0].nama)}-${dari}_${sampai}.csv`, ['Tanggal', 'DS', 'Rider', 'Kode MTR', 'Shift', 'Shift jadwal', 'Status', 'Jumlah order', 'Catatan', 'Jam input (WIB)'],
              rows.map(({ r, tanggal, shift, l }) => [tanggal, namaDs.get(r.ds_id) ?? '', r.nama, r.kode_mtr ?? '', SHIFT[shift] ?? shift, jadwal.get(`${tanggal}|${r.id}`) ? SHIFT[jadwal.get(`${tanggal}|${r.id}`)!] : 'tidak terjadwal', l ? 'Sudah lapor' : 'Belum lapor', l ? l.jumlah_order : '', l?.catatan ?? '', l ? `${l.diubah.slice(0, 10)} ${jam(l.diubah)}` : '']))}><Download size={14} />Unduh CSV</button>
          {(['semua', 'belum', 'sudah'] as const).map((s) => (
            <button key={s} className={`tab !px-3 ${saring === s ? 'tab-on' : 'border border-border'}`} onClick={() => setSaring(s)}>{s === 'semua' ? 'Semua' : s === 'belum' ? 'Belum lapor' : 'Sudah lapor'}</button>
          ))}
        </span>
      </div>
      {!baris.length ? (
        <div className="card"><Kosong teks="Tidak ada rider yang dijadwalkan atau melapor di periode ini" hint="Susun jadwal di tab Shift Planner, atau pilih periode lain." /></div>
      ) : (
        <div className="card !p-0 overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Tanggal</th><th>Rider</th>{banyakDs && <th>DS</th>}<th>Shift</th><th>Status</th><th>Order</th><th>Screenshot</th><th>Catatan</th><th>Diinput</th></tr></thead>
            <tbody>
              {pg.rows.map(({ key, r, tanggal, shift, l }) => {
                const jadwalShift = jadwal.get(`${tanggal}|${r.id}`)
                return (
                  <tr key={key}>
                    <td className="whitespace-nowrap">{hari(tanggal)}</td>
                    <td><b>{r.nama}</b> <span className="text-xs text-muted-foreground">{r.kode_mtr}</span></td>
                    {banyakDs && <td className="text-xs">{namaDs.get(r.ds_id)}</td>}
                    <td>
                      {SHIFT[shift] ?? shift}
                      {l && (jadwalShift ? jadwalShift !== l.shift && <div className="text-xs text-muted-foreground">jadwal {SHIFT[jadwalShift]}</div> : <div className="text-xs text-muted-foreground">tidak terjadwal</div>)}
                    </td>
                    <td>{l ? <span className="badge bg-success-soft text-success">Sudah lapor</span> : <span className="badge bg-warning-soft text-warning">Belum lapor</span>}</td>
                    <td className="font-mono font-semibold">{l ? l.jumlah_order : '-'}</td>
                    <td>{l?.foto.length ? <FotoGaleri paths={l.foto} kecil bucket="order-ss" /> : <span className="text-xs text-muted-foreground">{l && l.jumlah_order === 0 ? 'Tanpa order' : '-'}</span>}</td>
                    <td className="text-xs">{l?.catatan ?? ''}</td>
                    <td className="text-xs whitespace-nowrap">{l ? `${kalender > 1 ? hari(l.diubah.slice(0, 10)) + ' ' : ''}${jam(l.diubah)}` : ''}</td>
                  </tr>
                )
              })}
              {!rows.length && <tr><td colSpan={banyakDs ? 9 : 8}><Kosong teks="Tidak ada rider yang cocok" /></td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3"><Pagination {...pg} /></div>
    </div>
  )
}
