import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { Toaster } from './lib'

// Setelah deploy baru, tab yang masih terbuka memegang nama berkas lama (mis. pustaka unduh PNG/PDF yang dimuat saat diklik) yang sudah tidak ada di server.
// Muat ulang sekali supaya mendapat versi terbaru; penanda sesi mencegah perulangan bila galatnya bukan karena deploy.
window.addEventListener('vite:preloadError', (e) => {
  try {
    if (sessionStorage.getItem('muat-ulang-deploy')) return
    sessionStorage.setItem('muat-ulang-deploy', '1')
  } catch { /* penyimpanan diblokir: tetap coba sekali */ }
  e.preventDefault()
  location.reload()
})

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <Toaster />
  </>,
)
