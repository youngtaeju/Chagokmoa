// 빌드 산출물 검사(pnpm build 마지막 단계). 액자 페이지가 인터넷 없이 뜨는 조건과 웹앱 precache 구분.
import { readFileSync } from 'node:fs'
import path from 'node:path'

const dist = path.resolve(import.meta.dirname, '../dist')
const read = (file) => readFileSync(path.join(dist, file), 'utf8')

const problems = []
const check = (ok, message) => {
  if (!ok) problems.push(message)
}

const html = read('frame.html')
const listed = new Set(
  [...html.matchAll(/\/(assets\/[^"'\s<>?#]+)/g)].map((m) => m[1]),
)
check(!html.includes('rel="manifest"'), 'frame.html 에 매니페스트 링크')
check(
  [...listed].some((f) => /^assets\/frame-.*\.js$/.test(f)),
  'frame.html 에 assets/frame-*.js 없음',
)

// 저장본은 frame.html 에 적힌 파일만 받음. 거기서 다시 부르는 청크도 모두 적혀 있어야 함.
for (const file of listed) {
  if (!file.endsWith('.js')) continue
  const code = read(file)
  check(!/\bimport\s*\(/.test(code), `${file} 에 동적 import`)
  for (const [, name] of code.matchAll(
    /(?:\bfrom|\bimport)\s*["'`]\.\/([^"'`]+)["'`]/g,
  )) {
    check(
      listed.has(`assets/${name}`),
      `${file} 가 부르는 ${name} 이 frame.html 에 없음`,
    )
  }
}

const precached = new Set(
  [...read('sw.js').matchAll(/url:\s*["']([^"']+)["']/g)].map((m) => m[1]),
)
check(precached.has('index.html'), 'sw.js 에서 precache 목록을 읽지 못함')
for (const url of precached) {
  check(
    !/^(frame\.html|frame-sw\.js|assets\/frame-.*)$/.test(url),
    `웹앱 precache 에 액자 전용 파일 ${url}`,
  )
}
for (const file of listed) {
  if (file.startsWith('assets/frame-')) continue
  check(precached.has(file), `함께 쓰는 ${file} 이 웹앱 precache 에 없음`)
}

if (problems.length > 0) {
  console.error(`액자 빌드 검사 실패\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log(`액자 빌드 검사 통과: ${[...listed].join(', ')}`)
