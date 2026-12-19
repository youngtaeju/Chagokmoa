import './frame.css'
import { startFrame } from './app'

const root = document.getElementById('frame')
if (root) {
  startFrame(root, {
    reload: () => {
      location.reload()
    },
  })
}

// 인터넷 없이 켜져도 페이지가 뜨도록 저장. http 접속 등 미지원이면 저장 없이 동작.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('/frame-sw.js', { scope: '/frame' })
    .catch(() => undefined)
}
