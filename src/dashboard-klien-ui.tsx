// Dashboard Klien: angka, grafik, dan detail data untuk toko milik satu klien. Hanya membaca. Untuk saat ini dilihat Super-admin ("Lihat sebagai klien");
// fungsi database yang sama nanti dipakai login klien. Satu angka resmi per ukuran, dan tiap kartu menyebut sumbernya:
// "Data klien" = unggahan klien, "Data Dash" = clock-in BO yang dinilai ORCA. Hari tanpa unggahan tidak ditampilkan sebagai 0%.
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { Download, FileText } from 'lucide-react'
import { sb, Select, Field, Err, Kosong, useRows, usePage, Pagination, toCsv, download, tanggal, toast } from './lib'
import {
  jumlah, jumlahBo, pct, perubahan, periodeSebelum, poin, rentangBawaan, teksAngka, teksDesimal, teksPct, trenFulfillment, trenKetepatan, trenMasuk,
  type Bo, type Hari, type Tren,
} from './dashboard-klien.ts'
import { LaporanBulanan } from './laporan-klien-ui'
import { WARNA } from './budget-trend'
import { TipGrafik } from './chart-formal'

type Klien = { id: string; nama: string; target_ketepatan: number | null; logo?: string | null }
type Rentang = { awal: string; akhir: string; hari: number }
type ShiftHari = { tanggal: string; pagi: number; tengah: number; siang: number }
type TokoDs = { id: string; nama: string; kode_toko: string | null }
type Toko = { ds_id: string | null; ds_nama: string; kode_toko: string | null; selesai: number; ontime: number; late: number; pod_sesuai: number; pod_tidak: number; rider_hari: number; hari: number }
type Preset = '7' | '30' | 'semua' | 'kustom'

const kosong = Promise.resolve({ data: [], error: null })

// Di akun klien kata "klien" menjadi "Anda", dan istilah internal Dash (BO, budget, rider-hari, nama menu admin) tidak muncul.
// Super-admin yang "melihat sebagai klien" tetap memakai istilah internal.
const Anda = createContext(false)
const useAnda = () => useContext(Anda)
// Arcon: hanya DS yang dipegang. Hanya mengubah teks (hak sebenarnya dijaga database), mis. petunjuk "Data Import, tab Klien" yang tidak dimiliki Arcon.
const Terbatas = createContext(false)

// klienId diisi untuk akun klien: yang dilihat TETAP satu klien itu, tanpa pemilih klien dan tanpa kata-kata admin.
// Tanpa klienId (Super-admin) ada pemilih "Lihat sebagai klien". Pembatasan sebenarnya ada di database, bukan di sini.
export function DashboardKlien({ klienId, terbatas = false }: { klienId?: string; terbatas?: boolean }) {
  const klien = useRows<Klien>(() => (klienId ? sb.from('klien').select('*').eq('id', klienId) : sb.from('klien').select('*').order('nama')), [klienId])
  const [id, setId] = useState('')
  const pilih = klien.rows.find((k) => k.id === (klienId || id || klien.rows[0]?.id))
  if (klien.err) return <Err msg={klien.err} />
  if (!pilih) return klienId ? <Kosong teks="Data belum tersedia" hint="Hubungi tim Dash bila ini tidak seharusnya kosong." />
    : terbatas ? <Kosong teks="Belum ada data klien di DS Anda" hint="Data klien untuk DS yang Anda pegang muncul setelah tim Dash mengunggahnya." />
    : <Kosong teks="Belum ada klien" hint="Tambahkan klien dan unggah datanya di Data Import, tab Klien." />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
        {!klienId && klien.rows.length > 1 && (
          <Field label="Lihat sebagai klien">
            <Select className="w-64 max-w-full" value={pilih.id} onChange={setId} opsi={klien.rows.map((k) => ({ value: k.id, label: k.nama }))} />
          </Field>
        )}
        <p className="text-sm text-muted-foreground">
          {klienId ? <>Performance pengantaran <b>{pilih.nama}</b></> : terbatas ? <>Tampilan hanya baca untuk <b>{pilih.nama}</b>, hanya toko di DS yang Anda pegang.</> : <>Tampilan hanya baca untuk <b>{pilih.nama}</b>, hanya toko milik klien ini.</>}
        </p>
      </div>
      <Anda.Provider value={!!klienId}><Terbatas.Provider value={terbatas}><Isi key={pilih.id} klien={pilih} /></Terbatas.Provider></Anda.Provider>
    </div>
  )
}

// Periode yang dipilih (7 hari, 30 hari, semua, atau tanggal sendiri) dihitung dari rentang data klien; dipakai Dashboard dan Detail Order
function usePeriode(klienId: string) {
  const rent = useRows<Rentang>(() => sb.rpc('dashboard_klien_rentang', { p_klien: klienId }), [klienId])
  const [preset, setPreset] = useState<Preset>('semua')
  const [kDari, setKDari] = useState('')
  const [kSampai, setKSampai] = useState('')
  const ada = rent.rows[0]
  const kustomSah = preset === 'kustom' && !!kDari && !!kSampai && kDari <= kSampai
  const [dari, sampai] = useMemo<[string, string]>(() => {
    if (!ada) return ['', '']
    if (preset === 'kustom') return kustomSah ? [kDari, kSampai] : ['', '']
    return rentangBawaan(ada.awal, ada.akhir, preset === '7' ? 7 : preset === '30' ? 30 : 0)
  }, [ada, preset, kustomSah, kDari, kSampai])
  return { rent, ada, preset, setPreset, kDari, setKDari, kSampai, setKSampai, kustomSah, dari, sampai }
}

function PilihPeriode({ p }: { p: ReturnType<typeof usePeriode> }) {
  return (
    <>
      <Field label="Periode">
        <Select className="w-56 max-w-full" value={p.preset} onChange={(v) => p.setPreset(v as Preset)}
          opsi={([['7', '7 hari data terakhir'], ['30', '30 hari data terakhir'], ['semua', 'Semua data'], ['kustom', 'Pilih tanggal']] as const).map(([value, label]) => ({ value, label }))} />
      </Field>
      {p.preset === 'kustom' && (
        <>
          <Field label="Dari"><input type="date" className="inp" value={p.kDari} min={p.ada?.awal} max={p.ada?.akhir} onChange={(e) => p.setKDari(e.target.value)} /></Field>
          <Field label="Sampai"><input type="date" className="inp" value={p.kSampai} min={p.ada?.awal} max={p.ada?.akhir} onChange={(e) => p.setKSampai(e.target.value)} /></Field>
        </>
      )}
    </>
  )
}

function Isi({ klien }: { klien: Klien }) {
  const anda = useAnda()
  const terbatas = useContext(Terbatas)
  const P = usePeriode(klien.id)
  const { rent, ada, preset, kustomSah, dari, sampai } = P
  const dsKlien = useRows<TokoDs>(() => sb.rpc('toko_klien', { p_klien: klien.id }), [klien.id]) // lewat fungsi: akun klien tidak membaca tabel ds
  const [toko, setToko] = useState<string[]>([])
  const [rinci, setRinci] = useState('') // satu toko yang dibuka rinciannya lewat klik baris tabel (terpisah dari filter multi)
  const [laporan, setLaporan] = useState(false)
  const [pd, ps] = dari ? periodeSebelum(dari, sampai) : ['', '']

  const arg = (a: string, b: string) => ({ p_klien: klien.id, p_dari: a, p_sampai: b, p_ds: toko.length ? toko : null })
  const kini = useRows<Hari>(() => (dari ? sb.rpc('dashboard_klien_harian', arg(dari, sampai)) : kosong), [klien.id, dari, sampai, toko])
  const lalu = useRows<Hari>(() => (dari ? sb.rpc('dashboard_klien_harian', arg(pd, ps)) : kosong), [klien.id, pd, ps, toko])
  // pecahan order per shift (estimasi dari clock-in BO): hanya untuk mewarnai batang Tren harian; bila gagal, batang tetap satu warna
  const shift = useRows<ShiftHari>(() => (dari ? sb.rpc('dashboard_klien_shift_harian', arg(dari, sampai)) : kosong), [klien.id, dari, sampai, toko])
  const perToko = useRows<Toko>(() => (dari ? sb.rpc('dashboard_klien_toko', arg(dari, sampai)) : kosong), [klien.id, dari, sampai, toko])
  // Data Dash (clock-in BO): klien juga boleh melihatnya untuk tokonya sendiri (cek harian); database membatasi ke toko klien itu
  const bo = useRows<Bo>(() => (dari ? sb.rpc('dashboard_klien_bo', arg(dari, sampai)) : kosong), [klien.id, dari, sampai, toko])

  const galat = rent.err || kini.err || perToko.err
  if (galat) return <Err msg={galat} />
  if (!rent.err && rent.rows.length === 0) return anda
    ? <Kosong teks="Belum ada data" hint="Unggah Data Performance harian di menu Unggah Data, lalu angkanya muncul di sini." />
    : terbatas ? <Kosong teks="Belum ada data klien di DS Anda" hint="Data muncul setelah tim Dash mengunggah Data Performance klien." />
    : <Kosong teks="Belum ada data untuk klien ini" hint="Unggah Data Performance klien di Data Import, tab Klien, lalu angkanya muncul di sini." />

  const a = jumlah(kini.rows), b = jumlah(lalu.rows)
  const kete = pct(a.ontime, a.selesai), keteLalu = pct(b.ontime, b.selesai)
  const pod = pct(a.podSesuai, a.selesai), podLalu = pct(b.podSesuai, b.selesai)
  const perRider = a.riderHari ? a.selesai / a.riderHari : null
  const perRiderLalu = b.riderHari ? b.selesai / b.riderHari : null
  const jb = jumlahBo(bo.rows)
  const fulf = pct(jb.terpenuhi, jb.kebutuhan), masuk = pct(jb.tepat, jb.hadir)
  const target = klien.target_ketepatan
  const adaBo = bo.rows.length > 0

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <PilihPeriode p={P} />
        <Field label="Toko">
          <Select className="w-64 max-w-full" multi value={toko} onChange={setToko} placeholder={`Semua toko (${dsKlien.rows.length})`} opsi={dsKlien.rows.map((d) => ({ value: d.id, label: d.kode_toko ? `${d.nama} · ${d.kode_toko}` : d.nama }))} />
        </Field>
        {ada && <button className="btn2 ml-auto" onClick={() => setLaporan(true)} title="Laporan satu bulan penuh, siap dicetak atau disimpan sebagai PDF"><FileText size={16} /> Laporan bulanan</button>}
      </div>
      {laporan && ada && <LaporanBulanan klien={klien} awal={ada.awal} akhir={ada.akhir} totalToko={dsKlien.rows.length} anda={anda} onTutup={() => setLaporan(false)} />}
      {preset === 'kustom' && !kustomSah && <p className="text-sm text-warning">Pilih tanggal awal dan akhir (awal tidak boleh setelah akhir).</p>}
      {dari && ada && (
        <p className="text-xs text-muted-foreground">
          {anda ? 'Data terakhir' : 'Data klien terakhir'}: <b>{tanggal(ada.akhir)}</b> · {ada.hari} hari berdata · periode <b>{tanggal(dari)} – {tanggal(sampai)}</b>{lalu.rows.length ? `, dibandingkan dengan ${tanggal(pd)} – ${tanggal(ps)}` : ', belum ada data di periode sebelumnya untuk dibandingkan'}. Hari tanpa unggahan tidak ditampilkan sebagai 0%.
        </p>
      )}

      {a.hari === 0 && dari ? <Kosong teks="Tidak ada data di periode ini" hint="Pilih periode atau toko lain." /> : (
        <>
          {/* Tujuh kartu: layar lebar 4 di baris pertama dan 3 melebar penuh di baris kedua (tanpa kotak kosong di ujung); layar sedang 2 kolom, kartu terakhir selebar baris */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12 sm:[&>*:last-child]:col-span-2 lg:[&>*]:col-span-4 lg:[&>*:nth-child(-n+4)]:col-span-3 lg:[&>*:last-child]:col-span-4">
            <Kpi label="Pesanan selesai" nilai={teksAngka(a.selesai)} sumber="klien" rumus="Jumlah pesanan yang selesai diantar"
              sub={<Delta v={perubahan(a.selesai, b.selesai)} satuan="%" />} />
            <Kpi label="Ketepatan antar" nilai={teksPct(kete)} sumber="klien" rumus="Ontime ÷ pesanan selesai"
              sub={<><Delta v={poin(kete, keteLalu)} satuan=" poin" />{target !== null && kete !== null && <span className={kete >= target ? 'text-success' : 'text-danger'}> · {kete >= target ? 'mencapai' : 'di bawah'} target {teksPct(target)}</span>}</>} />
            <Kpi label="Pesanan terlambat" nilai={teksAngka(a.late)} sumber="klien" rumus="Late; pesanan selesai yang melewati batas waktu"
              sub={<span>{teksPct(pct(a.late, a.selesai))} dari pesanan selesai</span>} />
            <Kpi label="POD sesuai" nilai={teksPct(pod)} sumber="klien" rumus="POD sesuai ÷ pesanan selesai"
              sub={<Delta v={poin(pod, podLalu)} satuan=" poin" />} />
            <Kpi label="Pesanan per rider per hari" nilai={teksDesimal(perRider)} sumber="klien" rumus={anda ? 'Pesanan selesai ÷ jumlah hari kerja rider (satu rider bekerja satu hari dihitung 1)' : 'Pesanan selesai ÷ jumlah rider-hari'}
              sub={<Delta v={poin(perRider, perRiderLalu)} satuan="" />} />
            <Kpi label="Fulfillment rider" nilai={adaBo ? teksPct(fulf) : '–'} sumber="dash" rumus={anda ? 'Rider yang bekerja ÷ kebutuhan rider per shift' : 'Rider yang bekerja ÷ budget rider (clock-in BO)'}
              sub={adaBo ? <span>{teksAngka(jb.terpenuhi)} dari {teksAngka(jb.kebutuhan)} {anda ? 'rider yang dibutuhkan' : 'slot rider'}</span> : <span>Belum ada data kehadiran di periode ini</span>} />
            <Kpi label="Tepat waktu masuk" nilai={adaBo ? teksPct(masuk) : '–'} sumber="dash" rumus={anda ? 'Rider yang masuk kerja tepat waktu ÷ rider yang hadir' : 'Rider yang clock-in tepat waktu ÷ rider hadir (clock-in BO)'}
              sub={adaBo ? <span>{teksAngka(jb.tepat)} dari {teksAngka(jb.hadir)} rider</span> : <span>Belum ada data kehadiran di periode ini</span>} />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="card lg:col-span-2">
              <b className="block">Tren harian: pesanan selesai dan ketepatan antar</b>
              <TrenHarian hari={kini.rows} target={target} shift={shift.rows} />
            </div>
            <div className="card">
              <b className="mb-2 block">Komposisi pesanan</b>
              <Proporsi judul="Ketepatan antar" a={a.ontime} b={a.late} namaA="Ontime" namaB="Late" />
              <div className="h-3" />
              <Proporsi judul="Bukti serah terima (POD)" a={a.podSesuai} b={a.podTidak} namaA="Sesuai" namaB="Tidak sesuai" />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card">
              <div className="mb-1 flex items-center justify-between gap-2"><b>Toko dengan ketepatan antar terendah</b><Sumber s="klien" /></div>
              <Peringkat toko={perToko.rows} target={target} />
            </div>
            <div className="card">
              <div className="mb-1 flex items-center justify-between gap-2"><b>Kehadiran rider per hari</b><Sumber s="dash" /></div>
              {adaBo ? <KehadiranHarian bo={bo.rows} /> : <p className="py-6 text-sm text-muted-foreground">{anda ? 'Belum ada data kehadiran rider untuk toko dan periode ini.' : 'Belum ada data clock-in BO untuk toko dan periode ini.'}</p>}
            </div>
          </div>
          {adaBo && <TabelKehadiran bo={bo.rows} />}

          <TabelToko toko={perToko.rows} target={target} klien={klien.nama} onPilih={setRinci} />
          {rinci && dari && <RincianToko klienId={klien.id} toko={rinci} nama={dsKlien.rows.find((d) => d.id === rinci)?.nama ?? ''} dari={dari} sampai={sampai} onSemua={() => setRinci('')} />}
        </>
      )}
    </div>
  )
}

// Rincian satu toko: ringkasan per hari (pesanan, ontime, late, POD, rider), dibuka dengan mengklik baris toko di tabel
function RincianToko({ klienId, toko, nama, dari, sampai, onSemua }: { klienId: string; toko: string; nama: string; dari: string; sampai: string; onSemua: () => void }) {
  const h = useRows<BarisDetail>(() => sb.rpc('dashboard_klien_detail_hari', { p_klien: klienId, p_dari: dari, p_sampai: sampai, p_ds: [toko], p_limit: 200, p_offset: 0 }), [klienId, toko, dari, sampai])
  const total = Number(h.rows[0]?.total ?? 0)
  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b>Rincian per hari{nama ? `: ${nama}` : ''}</b>
        <button className="btn2" onClick={onSemua}>Lihat semua toko</button>
      </div>
      {h.err ? <Err msg={h.err} /> : !h.rows.length ? <Kosong teks="Tidak ada data toko ini di periode ini" /> : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="tbl">
              <thead><tr><th>Tanggal</th><th>Pesanan</th><th>Ontime</th><th>Late</th><th>Ketepatan</th><th>POD sesuai</th><th>Rider</th></tr></thead>
              <tbody>
                {h.rows.map((r) => (
                  <tr key={r.tanggal}>
                    <td className="whitespace-nowrap">{tanggal(r.tanggal)}</td>
                    <td>{teksAngka(Number(r.selesai))}</td>
                    <td>{teksAngka(Number(r.ontime))}</td>
                    <td className={Number(r.late) > 0 ? 'text-danger' : ''}>{teksAngka(Number(r.late))}</td>
                    <td>{teksPct(pct(Number(r.ontime), Number(r.selesai)))}</td>
                    <td>{teksPct(pct(Number(r.pod_sesuai), Number(r.selesai)))}</td>
                    <td>{r.rider}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {total > h.rows.length && <p className="text-[11px] text-muted-foreground">Menampilkan {h.rows.length} hari terbaru dari {total}. Persempit periode untuk melihat sisanya.</p>}
        </>
      )}
    </div>
  )
}

// ───────── detail order ─────────
// Baris order yang diunggah klien: per rider per hari (kode mitra; nama rider tidak pernah disimpan) atau ringkasan per hari per toko.
// Dimuat per halaman dari database (setahun bisa puluhan ribu baris); unduhan CSV mengambil halaman demi halaman sampai MAKS_UNDUH baris.
type BarisDetail = {
  tanggal: string; ds_id: string | null; ds_nama: string; kode_toko: string | null; selesai: number; ontime: number; late: number; pod_sesuai: number; pod_tidak: number; total: number
  kode_mtr?: string // mode rider
  rider?: number // mode hari: jumlah rider yang bekerja
}
const MAKS_UNDUH = 10000

export function DetailOrder({ klienId, terbatas = false }: { klienId?: string; terbatas?: boolean }) {
  const klien = useRows<Klien>(() => (klienId ? sb.from('klien').select('*').eq('id', klienId) : sb.from('klien').select('*').order('nama')), [klienId])
  const [id, setId] = useState('')
  const pilih = klien.rows.find((k) => k.id === (klienId || id || klien.rows[0]?.id))
  if (klien.err) return <Err msg={klien.err} />
  if (!pilih) return klienId ? <Kosong teks="Data belum tersedia" hint="Hubungi tim Dash bila ini tidak seharusnya kosong." />
    : terbatas ? <Kosong teks="Belum ada data klien di DS Anda" hint="Data klien untuk DS yang Anda pegang muncul setelah tim Dash mengunggahnya." />
    : <Kosong teks="Belum ada klien" hint="Tambahkan klien dan unggah datanya di Data Import, tab Klien." />
  return (
    <div className="space-y-4">
      {!klienId && klien.rows.length > 1 && (
        <Field label="Lihat sebagai klien">
          <Select className="w-64 max-w-full" value={pilih.id} onChange={setId} opsi={klien.rows.map((k) => ({ value: k.id, label: k.nama }))} />
        </Field>
      )}
      <Anda.Provider value={!!klienId}><Terbatas.Provider value={terbatas}><DetailIsi key={pilih.id} klien={pilih} /></Terbatas.Provider></Anda.Provider>
    </div>
  )
}

function DetailIsi({ klien }: { klien: Klien }) {
  const anda = useAnda()
  const terbatas = useContext(Terbatas)
  const P = usePeriode(klien.id)
  const { rent, dari, sampai, preset, kustomSah } = P
  const dsKlien = useRows<TokoDs>(() => sb.rpc('toko_klien', { p_klien: klien.id }), [klien.id]) // lewat fungsi: akun klien tidak membaca tabel ds
  const [toko, setToko] = useState<string[]>([])
  const [mode, setMode] = useState<'rider' | 'hari'>('rider')
  const [cari, setCari] = useState('')
  const [cariPakai, setCariPakai] = useState('')
  const [ukuran, setUkuran] = useState(50)
  const [mengunduh, setMengunduh] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setCariPakai(cari.trim()), 350)
    return () => clearTimeout(t)
  }, [cari])
  // Ganti penyaring = kembali ke halaman 1, tanpa efek tambahan (halaman tersimpan bersama kunci penyaringnya)
  const kunci = [klien.id, dari, sampai, toko.join(','), mode, cariPakai, ukuran].join('|')
  const [h, setH] = useState({ kunci, hal: 0 })
  const hal = h.kunci === kunci ? h.hal : 0
  const panggil = (limit: number, offset: number) => {
    const arg = { p_klien: klien.id, p_dari: dari, p_sampai: sampai, p_ds: toko.length ? toko : null, p_limit: limit, p_offset: offset }
    return mode === 'rider' ? sb.rpc('dashboard_klien_detail_rider', { ...arg, p_cari: cariPakai || null }) : sb.rpc('dashboard_klien_detail_hari', arg)
  }
  const baris = useRows<BarisDetail>(() => (dari ? panggil(ukuran, hal * ukuran) : kosong), [kunci, hal])
  const total = Number(baris.rows[0]?.total ?? 0)
  const halaman = Math.max(1, Math.ceil(total / ukuran))

  // Nama rider (hanya untuk orang Dash): file klien hanya membawa kode mitra, jadi namanya dicari di rider ORCA lewat kode MTR.
  // Tidak dipakai di tampilan klien, dan tabel riders memang tidak terbaca akun klien. Kode yang tidak cocok dengan rider ORCA dibiarkan kosong.
  const tampilNama = !anda && mode === 'rider'
  const [nama, setNama] = useState<Record<string, string>>({})
  const cariNama = async (kode: string[]) => {
    const hasil: Record<string, string> = Object.fromEntries(kode.map((k) => [k, '']))
    for (let i = 0; i < kode.length; i += 200) {
      const { data } = await sb.from('riders').select('kode_mtr,nama').in('kode_mtr', kode.slice(i, i + 200))
      for (const d of (data ?? []) as { kode_mtr: string; nama: string }[]) hasil[d.kode_mtr.toUpperCase()] = d.nama
    }
    return hasil
  }
  useEffect(() => {
    if (!tampilNama) return
    const perlu = [...new Set(baris.rows.map((r) => r.kode_mtr).filter((k): k is string => !!k && !(k in nama)))]
    if (!perlu.length) return
    let batal = false
    cariNama(perlu).then((h) => { if (!batal) setNama((p) => ({ ...p, ...h })) })
    return () => { batal = true }
  }, [baris.rows, tampilNama]) // eslint-disable-line react-hooks/exhaustive-deps

  async function unduh() {
    setMengunduh(true)
    try {
      const semua: BarisDetail[] = []
      for (let off = 0; off < Math.min(total, MAKS_UNDUH); off += 200) {
        const { data, error } = await panggil(200, off)
        if (error) return toast(error.message)
        semua.push(...((data ?? []) as BarisDetail[]))
      }
      const namaCsv = tampilNama ? await cariNama([...new Set(semua.map((r) => r.kode_mtr).filter((k): k is string => !!k))]) : {}
      download(`detail-order-${klien.nama}-${dari}-${sampai}.csv`, toCsv(semua.map((r) => ({
        Tanggal: r.tanggal, Toko: r.ds_nama, 'Kode toko': r.kode_toko ?? '', ...(mode === 'rider' ? { 'Kode mitra': r.kode_mtr ?? '', ...(tampilNama ? { 'Nama rider': namaCsv[r.kode_mtr ?? ''] ?? '' } : {}) } : { 'Jumlah rider': r.rider ?? '' }),
        'Pesanan selesai': r.selesai, Ontime: r.ontime, Late: r.late, 'Ketepatan antar (%)': r.selesai ? ((r.ontime * 100) / r.selesai).toFixed(1) : '',
        'POD sesuai': r.pod_sesuai, 'POD tidak sesuai': r.pod_tidak,
      }))))
      if (total > MAKS_UNDUH) toast(`Unduhan dibatasi ${teksAngka(MAKS_UNDUH)} baris pertama dari ${teksAngka(total)}. Persempit periode atau toko untuk sisanya.`)
    } finally {
      setMengunduh(false)
    }
  }

  if (rent.err) return <Err msg={rent.err} />
  if (!rent.err && rent.rows.length === 0) return anda
    ? <Kosong teks="Belum ada data" hint="Unggah Data Performance harian di menu Unggah Data, lalu detailnya muncul di sini." />
    : terbatas ? <Kosong teks="Belum ada data klien di DS Anda" hint="Data muncul setelah tim Dash mengunggah Data Performance klien." />
    : <Kosong teks="Belum ada data untuk klien ini" hint="Unggah Data Performance klien di Data Import, tab Klien, lalu detailnya muncul di sini." />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <PilihPeriode p={P} />
        <Field label="Toko">
          <Select className="w-64 max-w-full" multi value={toko} onChange={setToko} placeholder={`Semua toko (${dsKlien.rows.length})`} opsi={dsKlien.rows.map((d) => ({ value: d.id, label: d.kode_toko ? `${d.nama} · ${d.kode_toko}` : d.nama }))} />
        </Field>
        {mode === 'rider' && <Field label="Cari kode mitra"><input className="inp w-44" value={cari} onChange={(e) => setCari(e.target.value)} placeholder="mis. MTR9000" /></Field>}
      </div>
      {preset === 'kustom' && !kustomSah && <p className="text-sm text-warning">Pilih tanggal awal dan akhir (awal tidak boleh setelah akhir).</p>}

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label="Bentuk detail" className="flex gap-2">
            {([['rider', 'Per rider per hari'], ['hari', 'Per hari per toko']] as const).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={`tab !px-3 ${mode === k ? 'tab-on' : 'border border-border bg-card'}`}>{label}</button>
            ))}
          </div>
          <div className="flex items-center gap-2"><Sumber s="klien" /><button className="btn2" disabled={!total || mengunduh} onClick={unduh}><Download size={14} />{mengunduh ? 'Menyiapkan…' : 'Unduh CSV'}</button></div>
        </div>

        {baris.err ? <Err msg={baris.err} /> : !baris.rows.length ? <Kosong teks="Tidak ada baris yang cocok" hint="Ubah periode, toko, atau kata pencarian." /> : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="tbl">
              <thead><tr><th>Tanggal</th><th>Toko</th><th>{mode === 'rider' ? 'Kode mitra' : 'Jumlah rider'}</th>{tampilNama && <th>Nama rider</th>}<th>Pesanan</th><th>Ontime</th><th>Late</th><th>Ketepatan</th><th>POD sesuai</th><th>POD tidak</th></tr></thead>
              <tbody>
                {baris.rows.map((r) => (
                  <tr key={`${r.tanggal}|${r.ds_id ?? r.kode_toko}|${r.kode_mtr ?? ''}`}>
                    <td className="whitespace-nowrap">{tanggal(r.tanggal)}</td>
                    <td>{r.ds_nama}{r.kode_toko && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{r.kode_toko}</span>}</td>
                    <td className="font-mono text-xs">{mode === 'rider' ? r.kode_mtr : r.rider}</td>
                    {tampilNama && <td>{nama[r.kode_mtr ?? ''] || <span className="text-muted-foreground">–</span>}</td>}
                    <td>{teksAngka(Number(r.selesai))}</td>
                    <td>{teksAngka(Number(r.ontime))}</td>
                    <td className={Number(r.late) > 0 ? 'text-danger' : ''}>{teksAngka(Number(r.late))}</td>
                    <td>{teksPct(pct(Number(r.ontime), Number(r.selesai)))}</td>
                    <td>{teksAngka(Number(r.pod_sesuai))}</td>
                    <td>{teksAngka(Number(r.pod_tidak))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">{total ? `${teksAngka(hal * ukuran + 1)}–${teksAngka(Math.min((hal + 1) * ukuran, total))} dari ${teksAngka(total)} baris` : 'Tidak ada baris'}</span>
          <div className="flex flex-wrap items-center gap-2">
            <Select className="w-28" lebarMin={120} value={String(ukuran)} onChange={(v) => setUkuran(Number(v))} opsi={[25, 50, 100, 200].map((n) => ({ value: String(n), label: `${n} baris` }))} />
            <button className="btn2" disabled={hal === 0} onClick={() => setH({ kunci, hal: hal - 1 })}>Sebelumnya</button>
            <span className="text-muted-foreground">Hal {teksAngka(hal + 1)} / {teksAngka(halaman)}</span>
            <button className="btn2" disabled={hal + 1 >= halaman} onClick={() => setH({ kunci, hal: hal + 1 })}>Berikutnya</button>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">Data persis seperti yang {anda ? 'Anda' : 'diunggah klien'} unggah. Nama rider tidak disimpan, hanya kode mitra. Urutan: tanggal terbaru lebih dulu.</p>
      </div>
    </div>
  )
}

// ───────── bagian kecil ─────────
function Sumber({ s }: { s: 'klien' | 'dash' }) {
  const anda = useAnda()
  if (s === 'klien' && anda) return null // di akun klien semua data ini miliknya sendiri, label "Data Anda" tidak perlu; "Data Dash" tetap
  const judul = s === 'klien' ? (anda ? 'Dari file yang Anda unggah' : 'Dari file yang diunggah klien') : anda ? 'Dari catatan kehadiran rider yang dicatat Dash' : 'Dari clock-in BO, dinilai ORCA'
  return (
    <span className={`badge shrink-0 ${s === 'klien' ? 'bg-primary-soft text-primary' : 'bg-muted text-muted-foreground'}`} title={judul}>
      {s === 'klien' ? (anda ? 'Data Anda' : 'Data klien') : 'Dash Attendance'}
    </span>
  )
}

function Kpi({ label, nilai, sub, sumber, rumus }: { label: string; nilai: string; sub: React.ReactNode; sumber: 'klien' | 'dash'; rumus: string }) {
  return (
    <div className="card !py-3" title={rumus}>
      <div className="flex items-center justify-between gap-2"><span className="text-sm text-muted-foreground">{label}</span><Sumber s={sumber} /></div>
      <div className="text-2xl font-bold leading-tight">{nilai}</div>
      <div className="text-xs text-muted-foreground">{sub}</div>
      <div className="text-[11px] text-muted-foreground/80">{rumus}</div>
    </div>
  )
}

function Delta({ v, satuan }: { v: number | null; satuan: string }) {
  if (v === null) return <span>belum ada pembanding</span>
  const naik = v > 0, nol = Math.abs(v) < 0.05
  return <span className={nol ? '' : naik ? 'text-success' : 'text-danger'}>{nol ? '≈ sama' : `${naik ? '▲' : '▼'} ${Math.abs(v).toFixed(1).replace('.', ',')}${satuan}`} dibanding periode sebelumnya</span>
}

// Garis di atas deret hari yang sama dengan batang: koordinat 0–100 diregangkan ke kotak, tebal garis tetap (non-scaling-stroke) supaya tidak melar.
function Garis({ n, seri, lo, hi }: { n: number; seri: { kelas: string; nilai: (number | null)[]; putus?: boolean }[]; lo: number; hi: number }) {
  const y = (v: number) => 100 - ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * 100
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      {seri.map((s, si) => {
        const ruas: [number, number][][] = []
        let cur: [number, number][] = []
        s.nilai.forEach((v, i) => {
          if (v === null) { if (cur.length) ruas.push(cur); cur = []; return }
          cur.push([((i + 0.5) / n) * 100, y(v)])
        })
        if (cur.length) ruas.push(cur)
        return ruas.map((r, ri) => (
          <polyline key={`${si}-${ri}`} points={(r.length === 1 ? [r[0], [r[0][0] + 0.6, r[0][1]]] : r).map((p) => p.join(',')).join(' ')}
            className={`fill-none ${s.kelas}`} strokeWidth={s.putus ? 1.5 : 2.5} strokeDasharray={s.putus ? '5 4' : undefined} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        ))
      })}
    </svg>
  )
}

function SumbuTanggal({ tgl }: { tgl: string[] }) {
  if (!tgl.length) return null
  const tengah = tgl[Math.floor((tgl.length - 1) / 2)]
  return (
    <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
      <span>{tanggal(tgl[0])}</span>{tgl.length > 2 && <span>{tanggal(tengah)}</span>}{tgl.length > 1 && <span>{tanggal(tgl[tgl.length - 1])}</span>}
    </div>
  )
}

// Grafik gabungan: batang = pesanan selesai (sumbu kiri), garis hitam bertitik = ketepatan antar (sumbu kanan, skala lo–hi%), garis putus = target.
// Gaya sama dengan Budget Trend; .bt-batang dan .bt-kilau (index.css) membuat batang tampak silinder hanya di Glass, tema lain datar.
export function TrenHarian({ hari, target, shift = [] }: { hari: Hari[]; target: number | null; shift?: ShiftHari[] }) {
  const tren = trenKetepatan(hari)
  const nilai = tren.map((t) => t.nilai).filter((v): v is number => v !== null)
  const lo = Math.max(0, Math.floor(Math.min(...nilai, target ?? 100) - 3)), hi = 100
  const maks = Math.max(...hari.map((h) => Number(h.selesai)), 1)
  const W = 1000, H = 270, L = 48, R = 44, T = 18, B = 30
  const w = W - L - R, h = H - T - B, n = hari.length
  const mx = maks * 1.12
  const yb = (v: number) => T + h - (v / mx) * h
  const yp = (v: number) => T + h - ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * h
  const x = (i: number) => L + (w / n) * (i + 0.5)
  const bw = Math.max((w / n) * 0.7, 2)
  const langkah = Math.ceil(n / 8)
  const garis = tren.map((t, i) => (t.nilai === null ? null : `${i && tren[i - 1].nilai !== null ? 'L' : 'M'}${x(i).toFixed(1)} ${yp(t.nilai).toFixed(1)}`)).filter(Boolean).join(' ')
  const akhir = tren.length - 1
  const [aktif, setAktif] = useState<number | null>(null) // kolom yang disorot atau diklik: tooltip dan garis bantu
  const pilih = aktif !== null ? hari[aktif] : null
  // pecahan per shift: Pagi/Middle/Siang dari RPC (estimasi untuk rider dua shift); sisanya (tanpa clock-in sah, toko lain) = "Tanpa shift"
  const per = new Map(shift.map((r) => [r.tanggal, r]))
  const adaShift = shift.some((r) => Number(r.pagi) + Number(r.tengah) + Number(r.siang) > 0)
  const adaMiddle = shift.some((r) => Number(r.tengah) > 0)
  const potong = (d: Hari) => {
    const r = per.get(d.tanggal), total = Number(d.selesai)
    const pg = Number(r?.pagi ?? 0), tg = Number(r?.tengah ?? 0), sg = Number(r?.siang ?? 0)
    return { pg, tg, sg, tp: Math.max(total - pg - tg - sg, 0) }
  }
  return (
    <div className="mt-3">
      <div className="relative">
      {/* role="group", bukan "img": tema Neo menebalkan garis dan titik semua svg[role=img] (untuk chart-formal), padahal grafik ini punya ketebalan sendiri */}
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxHeight: 300 }} className="mx-auto block" role="group" onMouseLeave={() => setAktif(null)} aria-label={`Grafik harian: batang pesanan selesai, garis ketepatan antar, ${n} hari. Arahkan atau klik sebuah hari untuk melihat angkanya`}>
        <defs>
          <linearGradient id="th-silinder" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0.42" />
            <stop offset="0.4" stopColor="#fff" stopOpacity="0.04" />
            <stop offset="1" stopColor="#000" stopOpacity="0.32" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3, 4].map((g) => {
          const yy = T + (h / 4) * g
          return (
            <g key={g}>
              <line x1={L} x2={W - R} y1={yy} y2={yy} stroke="var(--border)" strokeOpacity={0.6} />
              <text x={L - 6} y={yy + 3} textAnchor="end" fontSize={10} fill="var(--muted-foreground)">{teksAngka(Math.round(mx * (1 - g / 4)))}</text>
              <text x={W - R + 6} y={yy + 3} fontSize={10} fill="var(--muted-foreground)">{Math.round(lo + (hi - lo) * (1 - g / 4))}%</text>
            </g>
          )
        })}
        {hari.map((d, i) => {
          const total = Number(d.selesai), { pg, tg, sg, tp } = potong(d)
          const kaki = T + h, bx = x(i) - bw / 2, r2 = bw > 5 ? 2 : 0
          // tumpukan dari bawah: Pagi, Middle, Siang, Tanpa shift (abu-abu); tanpa data shift = satu warna seperti sebelumnya
          const lapis = adaShift ? [[pg, WARNA.pagi, 1], [tg, WARNA.tengah, 1], [sg, WARNA.siang, 1], [tp, 'var(--muted-foreground)', 0.4]] as const : ([[total, 'var(--primary)', 0.45]] as const)
          let dasar = kaki
          return (
          <g key={d.tanggal}>
            <g className="bt-batang">
              {lapis.map(([v, warna, op], k) => {
                if (v <= 0) return null
                const tinggi = (v / mx) * h
                dasar -= tinggi
                return <rect key={k} x={bx} y={dasar} width={bw} height={tinggi} fill={warna} fillOpacity={op} rx={k === lapis.length - 1 ? r2 : 0} />
              })}
              <rect className="bt-kilau" x={bx} y={yb(total)} width={bw} height={kaki - yb(total)} fill="url(#th-silinder)" rx={r2} pointerEvents="none" />
            </g>
            {aktif === i && <rect x={x(i) - w / n / 2} y={T} width={w / n} height={h} fill="var(--foreground)" fillOpacity={0.08} pointerEvents="none" />}
            <rect x={x(i) - w / n / 2} y={T} width={w / n} height={h} fill="transparent" style={{ cursor: 'pointer' }} onMouseEnter={() => setAktif(i)} onClick={() => setAktif(aktif === i ? null : i)} />
            {(i % langkah === 0 || i === akhir) && <text x={x(i)} y={H - 10} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">{tanggal(d.tanggal).replace(/ 20\d\d$/, '')}</text>}
          </g>
          )
        })}
        {target !== null && (
          <g pointerEvents="none">
            <line x1={L} x2={W - R} y1={yp(target)} y2={yp(target)} stroke="var(--warning)" strokeWidth={2} strokeDasharray="7 6" />
            <text x={L + 4} y={yp(target) - 5} fontSize={10} fontWeight={700} fill="var(--warning)" stroke="var(--card)" strokeWidth={3} paintOrder="stroke">Target {teksPct(target)}</text>
          </g>
        )}
        <path d={garis} fill="none" stroke="var(--foreground)" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" pointerEvents="none" />
        {tren.map((t, i) => t.nilai !== null && (n <= 31 || i === akhir) && (
          <circle key={t.tanggal} cx={x(i)} cy={yp(t.nilai)} r={i === aktif ? 4 : i === akhir ? 3.2 : 1.9} fill={i === akhir || i === aktif ? 'var(--card)' : 'var(--foreground)'} stroke="var(--foreground)" strokeWidth={i === akhir || i === aktif ? 1.6 : 0} pointerEvents="none" />
        ))}
      </svg>
      {pilih && aktif !== null && (
        <TipGrafik kiri={x(aktif) / W} judul={tanggal(pilih.tanggal)} baris={[
          ['Pesanan selesai', teksAngka(Number(pilih.selesai))],
          ['Ketepatan antar', teksPct(pct(Number(pilih.ontime), Number(pilih.selesai)))],
          ['Terlambat', teksAngka(Number(pilih.late))],
        ]} />
      )}
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
        {adaShift ? (
          <>
            <span><b style={{ color: WARNA.pagi }}>■</b> Pagi</span>
            {adaMiddle && <span><b style={{ color: WARNA.tengah }}>■</b> Middle</span>}
            <span><b style={{ color: WARNA.siang }}>■</b> Siang</span>
            <span><b style={{ color: 'var(--muted-foreground)', opacity: 0.5 }}>■</b> Tanpa shift</span>
          </>
        ) : <span><b style={{ color: 'var(--primary)' }}>■</b> Pesanan selesai (tinggi mengikuti hari tersibuk, {teksAngka(maks)})</span>}
        <span><b style={{ color: 'var(--foreground)' }}>●</b> Ketepatan antar (skala {lo}–{hi}%)</span>
        {target !== null && <span><b style={{ color: 'var(--warning)' }}>╍</b> Target {teksPct(target)}</span>}
      </div>
      {adaShift && <p className="mt-1 text-[11px] text-muted-foreground">Pembagian per shift berasal dari clock-in rider; untuk rider yang jalan dua shift, angkanya estimasi (≈) karena data order hanya berisi total per hari. Tinggi batang mengikuti hari tersibuk ({teksAngka(maks)}).</p>}
    </div>
  )
}

function Proporsi({ judul, a, b, namaA, namaB }: { judul: string; a: number; b: number; namaA: string; namaB: string }) {
  const pa = pct(a, a + b)
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-sm"><span>{judul}</span><b>{teksPct(pa)}</b></div>
      <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${judul}: ${namaA} ${teksPct(pa)}`}>
        <div className="bg-success" style={{ width: `${pa ?? 0}%` }} />
        <div className="flex-1 bg-danger/70" />
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground"><span>{namaA} {teksAngka(a)}</span><span>{namaB} {teksAngka(b)}</span></div>
    </div>
  )
}

function Peringkat({ toko, target }: { toko: Toko[]; target: number | null }) {
  const baris = toko.map((t) => ({ ...t, kete: pct(Number(t.ontime), Number(t.selesai)) })).filter((t) => t.kete !== null).sort((x, y) => (x.kete as number) - (y.kete as number)).slice(0, 8)
  if (!baris.length) return <p className="py-6 text-sm text-muted-foreground">Belum ada data toko.</p>
  const lo = Math.max(0, Math.floor(Math.min(...baris.map((t) => t.kete as number)) - 5))
  return (
    <ul className="mt-2 space-y-2">
      {baris.map((t) => {
        const k = t.kete as number
        const bawah = target !== null && k < target
        return (
          <li key={t.ds_id ?? `lain|${t.kode_toko}`} className="text-sm" title={`${t.ds_nama}: ${teksAngka(Number(t.selesai))} pesanan`}>
            <div className="flex justify-between gap-2"><span className="truncate">{t.ds_nama}</span><b className={bawah ? 'text-danger' : ''}>{teksPct(k)}</b></div>
            <div className="h-2 rounded-full bg-muted"><div className={`h-2 rounded-full ${bawah ? 'bg-danger' : 'bg-success'}`} style={{ width: `${Math.max(((k - lo) / (100 - lo)) * 100, 3)}%` }} /></div>
          </li>
        )
      })}
      <li className="text-[11px] text-muted-foreground">Skala batang {lo}–100%{target !== null && `; merah = di bawah target ${teksPct(target)}`}.</li>
    </ul>
  )
}

function KehadiranHarian({ bo }: { bo: Bo[] }) {
  const f: Tren[] = trenFulfillment(bo), m: Tren[] = trenMasuk(bo)
  const semua = [...f, ...m].map((t) => t.nilai).filter((v): v is number => v !== null)
  const lo = Math.max(0, Math.floor(Math.min(...semua, 100) - 5))
  return (
    <div className="mt-3">
      <div className="relative h-36" role="img" aria-label="Grafik harian fulfillment rider dan tepat waktu masuk">
        <Garis n={bo.length} lo={lo} hi={100} seri={[{ kelas: 'stroke-primary', nilai: f.map((t) => t.nilai) }, { kelas: 'stroke-success', nilai: m.map((t) => t.nilai) }]} />
        <span className="absolute left-1 top-0 rounded bg-card/80 px-1 text-[10px] text-muted-foreground">100%</span>
        <span className="absolute bottom-0 left-1 rounded bg-card/80 px-1 text-[10px] text-muted-foreground">{lo}%</span>
      </div>
      <SumbuTanggal tgl={bo.map((b) => b.tanggal)} />
      <p className="mt-1 text-[11px] text-muted-foreground"><span className="text-primary">━</span> Fulfillment rider · <span className="text-success">━</span> Tepat waktu masuk. Skala {lo}–100%.</p>
    </div>
  )
}

// Tabel harian Data Dash: cek per hari berapa rider yang dibutuhkan, yang bekerja, yang hadir, dan yang masuk tepat waktu
function TabelKehadiran({ bo }: { bo: Bo[] }) {
  const anda = useAnda()
  const baris = useMemo(() => [...bo].reverse(), [bo]) // hari terbaru di atas
  const pg = usePage(baris, [bo.length])
  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><b>Kehadiran rider per hari (rincian)</b><Sumber s="dash" /></div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="tbl">
          <thead><tr><th>Tanggal</th><th>{anda ? 'Rider dibutuhkan' : 'Budget'}</th><th>Bekerja</th><th>Fulfillment</th><th>Hadir</th><th>Tepat waktu masuk</th><th>% Tepat waktu</th></tr></thead>
          <tbody>
            {pg.rows.map((r) => (
              <tr key={r.tanggal}>
                <td className="whitespace-nowrap">{tanggal(r.tanggal)}</td>
                <td>{teksAngka(Number(r.kebutuhan))}</td>
                <td>{teksAngka(Number(r.terpenuhi))}</td>
                <td>{teksPct(pct(Number(r.terpenuhi), Number(r.kebutuhan)))}</td>
                <td>{teksAngka(Number(r.hadir))}</td>
                <td>{teksAngka(Number(r.tepat))}</td>
                <td>{teksPct(pct(Number(r.tepat), Number(r.hadir)))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination {...pg} />
      <p className="text-[11px] text-muted-foreground">Bekerja dibatasi sebesar kebutuhan per shift (kelebihan rider tidak menambah). Hari yang belum berjalan tidak dihitung.</p>
    </div>
  )
}

type Urut = 'ds_nama' | 'selesai' | 'kete' | 'late' | 'pod' | 'rider_hari' | 'per_rider'
function TabelToko({ toko, target, klien, onPilih }: { toko: Toko[]; target: number | null; klien: string; onPilih: (dsId: string) => void }) {
  const anda = useAnda()
  const kolomRider = anda ? 'Hari kerja rider' : 'Rider-hari'
  const [urut, setUrut] = useState<Urut>('selesai')
  const [naik, setNaik] = useState(false)
  const baris = useMemo(() => toko.map((t) => ({
    ...t, kete: pct(Number(t.ontime), Number(t.selesai)), pod: pct(Number(t.pod_sesuai), Number(t.selesai)), per_rider: Number(t.rider_hari) ? Number(t.selesai) / Number(t.rider_hari) : null,
  })), [toko])
  const terurut = useMemo(() => [...baris].sort((x, y) => {
    const a = x[urut], c = y[urut]
    const d = typeof a === 'string' || typeof c === 'string' ? String(a ?? '').localeCompare(String(c ?? '')) : (Number(a ?? -1) - Number(c ?? -1))
    return naik ? d : -d
  }), [baris, urut, naik])
  const pg = usePage(terurut, [urut, naik, toko.length])
  const Th = ({ k, children }: { k: Urut; children: string }) => (
    <th><button className="inline-flex items-center gap-1 font-semibold" onClick={() => { if (k === urut) setNaik(!naik); else { setUrut(k); setNaik(k === 'ds_nama') } }} aria-label={`Urutkan menurut ${children}`}>{children}{urut === k && <span aria-hidden>{naik ? '▲' : '▼'}</span>}</button></th>
  )
  const unduh = () => download(`performance-toko-${klien}.csv`, toCsv(terurut.map((t) => ({
    Toko: t.ds_nama, 'Kode toko': t.kode_toko ?? '', 'Pesanan selesai': t.selesai, 'Ketepatan antar (%)': t.kete === null ? '' : t.kete.toFixed(1), Late: t.late,
    'POD sesuai (%)': t.pod === null ? '' : t.pod.toFixed(1), [kolomRider]: t.rider_hari, 'Pesanan per rider per hari': t.per_rider === null ? '' : t.per_rider.toFixed(1),
  }))))
  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><b>Performance per toko</b><div className="flex items-center gap-2"><Sumber s="klien" /><button className="btn2" onClick={unduh}><Download size={14} />Unduh CSV</button></div></div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="tbl">
          <thead><tr><Th k="ds_nama">Toko</Th><Th k="selesai">Pesanan</Th><Th k="kete">Ketepatan antar</Th><Th k="late">Late</Th><Th k="pod">POD sesuai</Th><Th k="rider_hari">{kolomRider}</Th><Th k="per_rider">Per rider/hari</Th></tr></thead>
          <tbody>
            {pg.rows.map((t) => (
              <tr key={t.ds_id ?? `lain|${t.kode_toko}`} onClick={() => t.ds_id && onPilih(t.ds_id)} onKeyDown={(e) => { if (e.key === 'Enter' && t.ds_id) onPilih(t.ds_id) }} tabIndex={0} className={t.ds_id ? 'cursor-pointer hover:bg-muted/50' : ''} title={t.ds_id ? 'Klik untuk melihat rincian toko ini' : 'Toko lain: belum punya DS, ikut dihitung di total'}>
                <td>{t.ds_nama}{t.kode_toko && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{t.kode_toko}</span>}{!t.ds_id && <span className="ml-2 badge bg-muted text-muted-foreground">Toko lain</span>}</td>
                <td>{teksAngka(Number(t.selesai))}</td>
                <td className={target !== null && t.kete !== null && t.kete < target ? 'font-semibold text-danger' : ''}>{teksPct(t.kete)}</td>
                <td>{teksAngka(Number(t.late))}</td>
                <td>{teksPct(t.pod)}</td>
                <td>{teksAngka(Number(t.rider_hari))}</td>
                <td>{teksDesimal(t.per_rider)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination {...pg} />
    </div>
  )
}
