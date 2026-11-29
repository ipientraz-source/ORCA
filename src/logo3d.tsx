// Logo Dash ORCA 3D (Three.js): ikon logo sebagai model 3D asli berlapis (dasar gelap, bingkai cyan, cincin putih dan hitam, iris cyan, pupil)
// ditambah dua cincin orbit tipis. Dimuat malas (lazy) dan hanya dipakai di gaya Glass dan 3D Neumorphism (lihat Logo di lib.tsx).
// Ikut miring ke arah kursor; saat disentuh, lapisan terurai (explode view). Tanpa WebGL: gambar biasa. Gerak dikurangi: satu bingkai diam.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AmbientLight, ACESFilmicToneMapping, CanvasTexture, DirectionalLight, EquirectangularReflectionMapping, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial,
  MeshPhysicalMaterial, MeshStandardMaterial, PerspectiveCamera, PointLight, Scene, Shape, SphereGeometry, SRGBColorSpace, TorusGeometry, WebGLRenderer,
  type BufferGeometry, type Material, type Texture,
} from 'three'

// Kotak dengan sudut melengkung
function kotakBulat(w: number, h: number, r: number) {
  const s = new Shape()
  const x = -w / 2, y = -h / 2
  s.moveTo(x, y + r)
  s.lineTo(x, y + h - r)
  s.quadraticCurveTo(x, y + h, x + r, y + h)
  s.lineTo(x + w - r, y + h)
  s.quadraticCurveTo(x + w, y + h, x + w, y + h - r)
  s.lineTo(x + w, y + r)
  s.quadraticCurveTo(x + w, y, x + w - r, y)
  s.lineTo(x + r, y)
  s.quadraticCurveTo(x, y, x, y + r)
  return s
}

// Oval dengan ekor sirip runcing di kanan atas (ciri logo Orca)
function cincinOrca(rx: number, ry: number, ekor: number) {
  const s = new Shape()
  const seg = 120, sudutEkor = 0.36, lebarEkor = 0.28
  for (let i = 0; i <= seg; i++) {
    const t = (i / seg) * Math.PI * 2
    let px = Math.cos(t) * rx, py = Math.sin(t) * ry
    const d = Math.abs(t - sudutEkor)
    if (ekor > 0 && d < lebarEkor) {
      const u = Math.pow(1 - d / lebarEkor, 2.2)
      px += u * rx * ekor
      py += u * ry * ekor * 0.55
    }
    if (i === 0) s.moveTo(px, py)
    else s.lineTo(px, py)
  }
  return s
}

// Peta lingkungan buatan (langit biru, lantai gelap, dua softbox) supaya material mengilap punya sesuatu untuk dipantulkan
function petaStudio(): Texture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 128
  const g = c.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, 0, 128)
  grad.addColorStop(0, '#ffffff')
  grad.addColorStop(0.35, '#38bdf8')
  grad.addColorStop(0.5, '#0f172a')
  grad.addColorStop(0.75, '#1e3a8a')
  grad.addColorStop(1, '#020617')
  g.fillStyle = grad
  g.fillRect(0, 0, 256, 128)
  g.fillStyle = 'rgba(255,255,255,0.85)'
  g.beginPath(); g.ellipse(70, 30, 35, 12, 0.2, 0, Math.PI * 2); g.fill()
  g.fillStyle = 'rgba(56,217,245,0.7)'
  g.beginPath(); g.ellipse(190, 40, 30, 10, -0.2, 0, Math.PI * 2); g.fill()
  const t = new CanvasTexture(c)
  t.mapping = EquirectangularReflectionMapping
  t.colorSpace = SRGBColorSpace
  return t
}

function bangunIkon(peta: Texture) {
  const buang: { dispose: () => void }[] = []
  const ekstrusi = (shape: Shape, depth: number, bevel: number, segmen: number) => {
    const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSegments: segmen, steps: 1, bevelSize: bevel, bevelThickness: bevel })
    g.center()
    buang.push(g)
    return g
  }
  const mesh = (g: BufferGeometry, m: Material) => { buang.push(m); return new Mesh(g, m) }

  const ikon = new Group()
  const belakang = mesh(ekstrusi(kotakBulat(3.2, 3.2, 0.68), 0.38, 0.08, 6), new MeshPhysicalMaterial({ color: 0x091324, roughness: 0.22, metalness: 0.65, clearcoat: 0.8, clearcoatRoughness: 0.15, envMap: peta }))
  ikon.add(belakang)

  const bingkaiShape = kotakBulat(3.32, 3.32, 0.72)
  bingkaiShape.holes.push(kotakBulat(3.14, 3.14, 0.64))
  const bahanBingkai = new MeshStandardMaterial({ color: 0x45e3ff, emissive: 0x0ea5e9, emissiveIntensity: 0.65, roughness: 0.15, metalness: 0.3, envMap: peta })
  const bingkai = mesh(ekstrusi(bingkaiShape, 0.46, 0.025, 4), bahanBingkai)
  ikon.add(bingkai)

  const mata = new Group()
  mata.rotation.z = 0.28
  const putih = mesh(ekstrusi(cincinOrca(1.16, 0.86, 0.45), 0.16, 0.035, 5), new MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.12, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.08, envMap: peta }))
  putih.position.z = 0.25
  const hitam = mesh(ekstrusi(cincinOrca(1.0, 0.72, 0.42), 0.18, 0.025, 4), new MeshPhysicalMaterial({ color: 0x060911, roughness: 0.15, metalness: 0.85, clearcoat: 1, envMap: peta }))
  hitam.position.z = 0.34
  const bahanIris = new MeshPhysicalMaterial({ color: 0x48e5ff, emissive: 0x0284c7, emissiveIntensity: 0.55, roughness: 0.1, metalness: 0.1, clearcoat: 1, envMap: peta })
  const iris = mesh(ekstrusi(cincinOrca(0.74, 0.52, 0), 0.2, 0.035, 6), bahanIris)
  iris.position.z = 0.43
  const gPupil = new SphereGeometry(0.17, 24, 24)
  gPupil.scale(1, 1, 0.7)
  const pupil = mesh(gPupil, new MeshPhysicalMaterial({ color: 0x03050a, roughness: 0.05, metalness: 0.9, clearcoat: 1, envMap: peta }))
  pupil.position.z = 0.54
  mata.add(putih, hitam, iris, pupil)

  const orbit1 = mesh(new TorusGeometry(2.15, 0.02, 12, 80), new MeshBasicMaterial({ color: 0x38d9f5, transparent: true, opacity: 0.45 }))
  orbit1.rotation.set(1.2, 0.3, 0)
  const orbit2 = mesh(new TorusGeometry(2.45, 0.015, 12, 80), new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22 }))
  orbit2.rotation.set(1.35, -0.25, 0)
  buang.push(orbit1.geometry, orbit2.geometry)
  ikon.add(orbit1, orbit2, mata)

  // posisi Z tiap lapis: [menyatu, terurai]
  const lapis: [Mesh, number, number][] = [[belakang, 0, -0.85], [bingkai, 0, -0.25], [putih, 0.25, 0.65], [hitam, 0.34, 1.25], [iris, 0.43, 1.85], [pupil, 0.54, 2.45]]
  return { ikon, lapis, orbit: [orbit1, orbit2], bahanIris, bahanBingkai, buang }
}

export default function Logo3D({ ukuran, cadangan }: { ukuran: number; cadangan: ReactNode }) {
  const wadah = useRef<HTMLDivElement>(null)
  const [gagal, setGagal] = useState(false)

  useEffect(() => {
    const el = wadah.current
    if (!el) return
    let renderer: WebGLRenderer
    try { renderer = new WebGLRenderer({ antialias: true, alpha: true }) } catch { setGagal(true); return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    // kanvas dua kali lebih besar dari slot tata letak dan keluar ke segala arah (margin negatif), supaya cincin orbit dan lapisan yang terurai tidak terpotong
    renderer.setSize(ukuran * 2, ukuran * 2)
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.25
    Object.assign(renderer.domElement.style, { position: 'absolute', left: `${-ukuran / 2}px`, top: `${-ukuran / 2}px`, pointerEvents: 'none' })
    el.appendChild(renderer.domElement)

    const scene = new Scene()
    const kamera = new PerspectiveCamera(40, 1, 0.1, 50)
    kamera.position.set(0, 0, 10.1) // ikon ±90% dari slot (ukuran sama dengan logo SVG lama: 36 dan 48 px)
    const peta = petaStudio()
    // intensitas sudah disesuaikan ke pencahayaan fisik Three.js baru (kira-kira pi kali nilai lama)
    scene.add(new AmbientLight(0x4a6fb0, 3.2))
    const utama = new DirectionalLight(0xffffff, 5)
    utama.position.set(7, 9, 10)
    const isi = new PointLight(0x38d9f5, 90, 18, 2)
    isi.position.set(-4.5, 1, 4.5)
    const tepi = new DirectionalLight(0x38d9f5, 3.5)
    tepi.position.set(-5, 6, -8)
    scene.add(utama, isi, tepi)

    const { ikon, lapis, orbit, bahanIris, bahanBingkai, buang } = bangunIkon(peta)
    scene.add(ikon)
    ikon.rotation.set(0.05, -0.12, 0)

    const gerak = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let miringX = 0, miringY = 0, urai = false, id = 0
    const kursor = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      const dx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / 260))
      const dy = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / 260))
      miringY = dx * 0.65
      miringX = dy * 0.5
    }
    const masuk = () => { urai = true }
    const keluar = () => { urai = false }

    const gambar = (t: number) => {
      if (!gerak) { ikon.rotation.set(0.05, -0.12, 0); renderer.render(scene, kamera); return }
      id = requestAnimationFrame(gambar)
      if (!el.offsetParent || document.hidden) return // tersembunyi (mis. bilah HP di layar lebar): jangan gambar
      const s = t / 1000
      ikon.rotation.y += (miringY - 0.1 + Math.sin(s * 0.75) * 0.1 - ikon.rotation.y) * 0.08
      ikon.rotation.x += (miringX + 0.04 + Math.cos(s * 0.65) * 0.04 - ikon.rotation.x) * 0.08
      ikon.position.y = Math.sin(s * 1.5) * 0.08
      bahanIris.emissiveIntensity = 0.5 + Math.sin(s * 3.2) * 0.2
      bahanBingkai.emissiveIntensity = 0.6 + Math.cos(s * 3.2) * 0.2
      orbit[0].rotation.z = s * 0.8
      orbit[1].rotation.z = -s * 0.5
      for (const [m, rapat, jauh] of lapis) m.position.z += ((urai ? jauh : rapat) - m.position.z) * 0.12
      renderer.render(scene, kamera)
    }
    if (gerak) {
      window.addEventListener('pointermove', kursor)
      el.addEventListener('pointerenter', masuk)
      el.addEventListener('pointerleave', keluar)
    }
    id = requestAnimationFrame(gambar)

    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('pointermove', kursor)
      el.removeEventListener('pointerenter', masuk)
      el.removeEventListener('pointerleave', keluar)
      for (const b of buang) b.dispose()
      peta.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [ukuran])

  if (gagal) return <>{cadangan}</>
  return <div ref={wadah} style={{ width: ukuran, height: ukuran }} className="relative shrink-0" role="img" aria-label="Dash ORCA" />
}
