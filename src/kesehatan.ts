// Penilaian status halaman System Health. Murni (tanpa import) supaya mudah diuji; bahannya hasil rpc kesehatan_sistem (migrasi 0100).
//
// Jadwal tarikan BO paling jarang tiap 15 menit (tiap 5 menit di jam sibuk), jadi:
//   lebih dari 20 menit tanpa tarikan berhasil = ada tarikan yang terlewat  -> perlu perhatian
//   lebih dari 45 menit (tiga tarikan berturut-turut terlewat)              -> bermasalah
// Umur dihitung dari jam server (sekarang), bukan jam perangkat, supaya jam perangkat yang salah tidak menimbulkan alarm palsu.

export const BATAS_PERHATIAN_MENIT = 20
export const BATAS_MASALAH_MENIT = 45

export type Kesehatan = {
  sekarang: string
  tarikan: {
    terakhir_berhasil: string | null
    terakhir: { waktu: string; sumber: 'cron' | 'manual'; status: 'berhasil' | 'gagal'; baris: number | null; pesan: string | null } | null
    berhasil_24j: number
    gagal_24j: number
    galat_terbaru: { waktu: string; sumber: 'cron' | 'manual'; pesan: string | null }[]
  }
  ds_sepi: { id: string; nama: string }[]
  wa: {
    terkirim_24j: number
    gagal_24j: number
    terakhir_terkirim: string | null
    gagal_terbaru: { waktu: string; sesi: string; ds_nama: string | null; respons: string | null }[]
  }
}

export type Status = 'sehat' | 'perhatian' | 'masalah'

export const umurMenit = (sekarang: string, waktu: string | null) => (waktu ? Math.max(0, Math.floor((Date.parse(sekarang) - Date.parse(waktu)) / 60000)) : null)

// Alasan tiap status ikut dikembalikan supaya halaman bisa menjelaskan kenapa badge-nya tidak hijau
export function nilaiKesehatan(k: Kesehatan): { status: Status; alasan: string[] } {
  const masalah: string[] = []
  const perhatian: string[] = []
  const umur = umurMenit(k.sekarang, k.tarikan.terakhir_berhasil)
  if (k.tarikan.terakhir?.status === 'gagal') masalah.push('Tarikan BO terakhir gagal')
  if (umur === null) perhatian.push('Belum ada riwayat tarikan BO')
  else if (umur > BATAS_MASALAH_MENIT) masalah.push(`Tarikan BO terakhir yang berhasil ${umur} menit lalu`)
  else if (umur > BATAS_PERHATIAN_MENIT) perhatian.push(`Tarikan BO terakhir yang berhasil ${umur} menit lalu`)
  if (k.ds_sepi.length) perhatian.push(`${k.ds_sepi.length} DS tanpa clock-in 3 hari terakhir`)
  if (k.wa.gagal_24j) perhatian.push(`${k.wa.gagal_24j} pesan WhatsApp gagal dalam 24 jam`)
  return { status: masalah.length ? 'masalah' : perhatian.length ? 'perhatian' : 'sehat', alasan: [...masalah, ...perhatian] }
}
