import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

describe('index.html', () => {
  // CSP script-src 'self' 는 인라인 스크립트를 차단.
  it('index_has_no_inline_script', () => {
    const html = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../index.html'),
      'utf8',
    )
    const inline = [...html.matchAll(/<script\b([^>]*)>/gi)].filter(
      (m) => !/\bsrc\s*=/.test(m[1] ?? ''),
    )
    expect(inline).toHaveLength(0)
  })

  it('frame_page_is_plain_noindex_without_inline_script', () => {
    const html = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../frame.html'),
      'utf8',
    )
    const inline = [...html.matchAll(/<script\b([^>]*)>/gi)].filter(
      (m) => !/\bsrc\s*=/.test(m[1] ?? ''),
    )
    expect(inline).toHaveLength(0)
    expect(html).toContain('name="viewport"')
    expect(html).toContain('name="robots" content="noindex"')
    expect(html).not.toContain('manifest')
  })
})
