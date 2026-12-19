// 액자 페이지(/frame) 전용 서비스 워커. 정전 뒤 인터넷 없이도 페이지가 뜨도록 화면 파일만 저장.
// API 와 사진은 관여하지 않음. 저장소는 웹앱 캐시와 별개(로그아웃 시 삭제 대상 아님).

const CACHE = 'cgm-frame-shell'
const PAGE = '/frame'
const NETWORK_WAIT_MS = 5000

function assetsOf(html) {
  return [...new Set(html.match(/\/assets\/[^"'\s<>?#]+/g) || [])]
}

// 응답과 본문. 진짜 액자 페이지가 아니면(오류, 로그인 화면으로 이동, 공유기 안내) html 은 null.
async function readPage(res) {
  const copy = res.clone()
  if (!res.ok || res.redirected) return { res, copy, html: null }
  const html = await res.clone().text()
  const real = html.includes('id="frame"') && assetsOf(html).length > 0
  return { res, copy, html: real ? html : null }
}

// 딸린 파일을 모두 받은 뒤에만 페이지 교체. 하나라도 실패하면 이전 저장본 유지.
// 새 워커와 옛 워커가 겹치는 동안에도 한 번에 하나씩.
function save({ copy, html }) {
  return navigator.locks.request(CACHE, async () => {
    const cache = await caches.open(CACHE)
    const assets = assetsOf(html)
    const files = await Promise.all(
      assets.map(async (url) => {
        if (await cache.match(url, { ignoreVary: true })) return null
        const res = await fetch(url)
        const type = res.headers.get('Content-Type') || ''
        if (!res.ok || res.redirected || type.includes('text/html')) {
          throw new Error(`frame asset: ${url}`)
        }
        return { url, res }
      }),
    )
    for (const file of files) if (file) await cache.put(file.url, file.res)
    const saved = await cache.match(PAGE, { ignoreVary: true })
    const previous = saved ? await saved.text() : ''
    await cache.put(PAGE, copy)
    if (previous === html) return
    // 페이지 교체가 끝난 뒤 삭제. 중간에 꺼져도 저장본은 온전.
    // 직전 페이지의 파일은 남김. 5초 지연으로 방금 그 페이지를 열었을 수 있음.
    const used = new Set([PAGE, ...assets, ...assetsOf(previous)])
    for (const req of await cache.keys()) {
      if (!used.has(new URL(req.url).pathname)) await cache.delete(req)
    }
  })
}

// 네트워크 우선. 실패, 5초 지연, 액자 페이지가 아닌 응답이면 저장본.
async function openPage(event) {
  const network = fetch(event.request).then(readPage)
  // 늦게 온 응답도 저장본 갱신에 사용.
  event.waitUntil(
    network
      .then((page) => (page.html ? save(page) : undefined))
      .catch(() => undefined),
  )
  const first = await Promise.race([
    network.catch(() => null),
    new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT_MS, null)),
  ])
  if (first && first.html) return first.res
  const cache = await caches.open(CACHE)
  const saved = await cache.match(PAGE, { ignoreVary: true })
  return saved || (await network).res
}

async function openAsset(request) {
  const cache = await caches.open(CACHE)
  const saved = await cache.match(request, { ignoreVary: true })
  return saved || fetch(request)
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      await self.skipWaiting()
      try {
        const page = await readPage(await fetch(PAGE))
        if (page.html) await save(page)
      } catch {
        // 이전 저장본 유지. 다음에 페이지를 열 때 다시 저장.
      }
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (request.mode === 'navigate' && url.pathname === PAGE) {
    event.respondWith(openPage(event))
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(openAsset(request))
  }
})
