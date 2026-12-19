import { frameText } from './text'

// 연결 코드 화면. 세 자리씩 띄워 표시.
export function codeScreen(code: string, locale: string): HTMLElement {
  const t = frameText(locale)
  const el = document.createElement('div')
  el.className = 'message'
  const title = document.createElement('p')
  title.className = 'title'
  title.textContent = t.pairingTitle
  const digits = document.createElement('p')
  digits.className = 'code'
  for (const part of [code.slice(0, 3), code.slice(3)]) {
    const span = document.createElement('span')
    span.textContent = part
    digits.append(span)
  }
  const guide = document.createElement('p')
  guide.className = 'guide'
  guide.textContent = t.pairingGuide
  el.append(title, digits, guide)
  return el
}

// 대기 중인 액자가 한도에 찬 동안의 화면.
export function waitingScreen(locale: string): HTMLElement {
  const el = document.createElement('div')
  el.className = 'message'
  el.textContent = frameText(locale).waitingLine
  return el
}

// 서버에 처음 닿기 전 화면. 바로 연결되면 안 보이도록 CSS 로 늦게 나타남.
export function connectingScreen(locale: string): HTMLElement {
  const el = document.createElement('div')
  el.className = 'message late'
  el.textContent = frameText(locale).connecting
  return el
}
