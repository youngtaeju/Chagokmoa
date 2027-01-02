import fs from 'node:fs'
import path from 'node:path'
import i18next from 'i18next'
import { beforeAll, describe, expect, it } from 'vitest'
import { ApiError } from '@/api/errors'
import en from '@/locales/en.json'
import ko from '@/locales/ko.json'
import { errorMessage, initI18n, pickLocale } from './index'

function has(obj: unknown, dotted: string): boolean {
  let cur: unknown = obj
  for (const part of dotted.split('.')) {
    if (typeof cur !== 'object' || cur === null || !(part in cur)) return false
    cur = (cur as Record<string, unknown>)[part]
  }
  return typeof cur === 'string'
}

function flatten(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null
      ? flatten(v as Record<string, unknown>, `${prefix}${k}.`)
      : [`${prefix}${k}`],
  )
}

function rsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name)
    if (d.isDirectory()) return rsFiles(p)
    return p.endsWith('.rs') ? [p] : []
  })
}

describe('i18n', () => {
  beforeAll(() => {
    initI18n('ko')
  })

  it('pick_locale', () => {
    expect(pickLocale('en', 'ko-KR')).toBe('en')
    expect(pickLocale(null, 'ko-KR')).toBe('ko')
    expect(pickLocale(null, 'fr')).toBe('en')
    expect(pickLocale('xx', 'ko')).toBe('ko')
  })

  it('error_message_fallback', () => {
    const t = i18next.t.bind(i18next)
    expect(errorMessage(t, new ApiError(404, 'asset.notFound', {}))).toBe(
      ko.errors.asset.notFound,
    )
    expect(errorMessage(t, new ApiError(500, 'foo.bar', {}))).toBe(
      ko.errors.unknown,
    )
    expect(errorMessage(t, new Error('x'))).toBe(ko.errors.unknown)
  })

  it('every_server_error_key_is_translated', () => {
    const re =
      /"((?:asset|auth|babies|backup|day|invite|request|server|settings|story|upload|users)\.[a-zA-Z]+)"/g
    const keys = new Set<string>()
    for (const f of rsFiles(
      path.resolve(import.meta.dirname, '../../../server/src'),
    )) {
      for (const m of fs.readFileSync(f, 'utf8').matchAll(re))
        keys.add(m[1] ?? '')
    }
    expect(keys.size).toBeGreaterThan(40)
    for (const [name, loc] of [
      ['ko', ko],
      ['en', en],
    ] as const) {
      const missing = [...keys].filter((k) => !has(loc.errors, k))
      expect(missing, `${name} 누락 키`).toEqual([])
    }
  })

  it('html_lang_follows_language', async () => {
    await i18next.changeLanguage('en')
    expect(document.documentElement.lang).toBe('en')
    await i18next.changeLanguage('ko')
    expect(document.documentElement.lang).toBe('ko')
  })

  // 스펙 §3.6. toast() 로 띄우는 완료 문구 전부.
  it('toast_copy_is_haeyo', () => {
    const toastKeys = [
      'common.copied',
      'viewer.avatarSet',
      'viewer.trashed',
      'viewer.restored',
      'upload.restored',
      'trash.restored',
      'trash.permanentDone',
      'trash.emptied_one',
      'trash.emptied_other',
      'members.roleChanged',
      'members.suspended',
      'members.unsuspended',
      'members.inviteCreated',
      'members.revoked',
      'settings.profileSaved',
      'settings.passwordChanged',
      'settings.sessionRevoked',
      'settings.instanceSaved',
      'pwa.updateAvailable',
      'backup.enabled',
      'backup.runStarted',
      'backup.settingsSaved',
      'backup.remoteSaved',
      'backup.remoteDeleted',
    ]
    const value = (key: string): unknown =>
      key
        .split('.')
        .reduce<unknown>(
          (cur, part) =>
            typeof cur === 'object' && cur !== null
              ? (cur as Record<string, unknown>)[part]
              : undefined,
          ko,
        )
    const notHaeyo = toastKeys.filter((k) => {
      const v = value(k)
      return typeof v !== 'string' || !v.endsWith('요')
    })
    expect(notHaeyo).toEqual([])
  })

  it('ko_en_have_same_keys', () => {
    // 복수형(_one/_other)은 언어별 카테고리가 다르고 조사(_batchim/_unknown)는 ko 에만 필요해 기본 키로 합쳐 비교.
    const base = (keys: string[]) =>
      [
        ...new Set(
          keys.map((k) => k.replace(/_(one|other|batchim|unknown)$/, '')),
        ),
      ].sort()
    expect(base(flatten(en))).toEqual(base(flatten(ko)))
  })

  // 조사를 고르는 문장은 기본, _batchim, _unknown 셋이 한 벌.
  it('ko_josa_keys_complete', () => {
    const keys = new Set(flatten(ko))
    // josa context 로 부르는 문장. 둘 다 빠지면 키만 봐서는 모르므로 직접 적음.
    const called = [
      'feed.uploadedBy',
      'feed.recordedBy',
      'notifications.uploadOne',
      'notifications.uploadMany',
      'notifications.commentMyPhoto',
      'notifications.commentPhoto',
      'notifications.commentStory',
      'notifications.mention',
      'notifications.story',
      'notifications.milestone',
    ]
    const found = [...keys]
      .filter((k) => /_(batchim|unknown)$/.test(k))
      .map((k) => k.replace(/_(batchim|unknown)$/, ''))
    // 새로 더한 문장도 목록에 적게.
    expect([...new Set(found)].filter((k) => !called.includes(k))).toEqual([])
    const missing = called
      .flatMap((k) => [k, `${k}_batchim`, `${k}_unknown`])
      .filter((k) => !keys.has(k))
    expect(missing).toEqual([])
  })
})
