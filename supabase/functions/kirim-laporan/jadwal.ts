// Waktu jadwal sebuah pesan terjadwal pada tanggal tertentu, sebagai ISO (WIB = UTC+7). Catatan terkirim SEBELUM waktu ini (kirim manual lebih awal)
// tidak dianggap pengiriman terjadwal, jadi tidak boleh membatalkan pesan otomatisnya. jam berformat 'HH:MM' atau 'HH:MM:SS' (kolom time).
export function sejakJadwal(tanggal: string, jam: string | null | undefined): string | undefined {
  const m = /^(\d{2}):(\d{2})/.exec(jam ?? '')
  return m && /^\d{4}-\d{2}-\d{2}$/.test(tanggal) ? `${tanggal}T${m[1]}:${m[2]}:00+07:00` : undefined
}
