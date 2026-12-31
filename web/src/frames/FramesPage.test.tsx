import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Frame, Role } from '@/api/types'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import {
  albumFixture,
  apiError,
  babyFixture,
  emptyFeedRoutes,
  settingsFixture,
  userFixture,
} from '@/test/fixtures'
import { renderApp } from '@/test/router'

const ALBUM = '00000000-0000-4000-8000-0000000000a1'
const BABY1 = '00000000-0000-4000-8000-0000000000b1'
const BABY2 = '00000000-0000-4000-8000-0000000000b2'

beforeEach(() => {
  initI18n('ko')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function frameFixture(over: Partial<Frame> = {}): Frame {
  return {
    id: '00000000-0000-4000-8000-0000000000f1',
    name: '거실 액자',
    created_at: '2026-12-01T00:00:00Z',
    last_seen_at: '2026-12-18T03:00:00Z',
    settings: {
      scope: 'all',
      baby_ids: [],
      album_id: null,
      interval_seconds: 30,
      night_enabled: false,
      night_start: '22:00',
      night_end: '07:00',
      show_info: true,
      blur_fill: true,
      show_videos: false,
    },
    ...over,
  }
}

function renderFrames(
  frames: Frame[],
  extra: Parameters<typeof mockFetch>[0] = {},
  role: Role = 'owner',
) {
  mockFetch({
    ...emptyFeedRoutes,
    'GET /api/auth/me': () => json(200, { user: userFixture(role) }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/frames': () => json(200, { frames }),
    'GET /api/babies': () =>
      json(200, [
        babyFixture({ id: BABY1, name: '하늘' }),
        babyFixture({ id: BABY2, name: '바다', sort_order: 1 }),
      ]),
    'GET /api/albums': () => json(200, [albumFixture(ALBUM)]),
    ...extra,
  })
  return renderApp('/settings/frames')
}

async function open(user: ReturnType<typeof renderFrames>['user']) {
  await user.click(await screen.findByRole('button', { name: /거실 액자/ }))
}

// 등록 폼과 편집 폼에 같은 라벨이 있어 버튼이 속한 폼으로 구분.
function formOf(button: string) {
  const form = screen.getByRole('button', { name: button }).closest('form')
  if (!form) throw new Error(`no form for ${button}`)
  return within(form)
}

describe('frames connect', () => {
  it('shows_address_and_empty_state', async () => {
    renderFrames([])
    expect(await screen.findByText(ko.frames.empty)).toBeInTheDocument()
    expect(screen.getByLabelText(ko.frames.address)).toHaveValue(
      `${window.location.origin}/frame`,
    )
  })

  it('submit_needs_six_digits_and_name', async () => {
    const { user } = renderFrames([])
    const code = await screen.findByLabelText(ko.frames.code)
    const connect = screen.getByRole('button', { name: ko.frames.connect })
    expect(connect).toBeDisabled()
    await user.type(code, '48291')
    await user.type(screen.getByLabelText(ko.frames.name), '안방')
    expect(connect).toBeDisabled()
    await user.type(code, '3')
    expect(connect).toBeEnabled()
    await user.clear(screen.getByLabelText(ko.frames.name))
    expect(connect).toBeDisabled()
  })

  it('connects_with_pasted_code_and_clears_form', async () => {
    const bodies: unknown[] = []
    const created = frameFixture({ name: '안방' })
    const { user } = renderFrames([], {
      'POST /api/frames': async (req) => {
        bodies.push(await req.json())
        return json(201, created)
      },
    })
    const code = await screen.findByLabelText(ko.frames.code)
    expect(code).toHaveAttribute('inputmode', 'numeric')
    await user.click(code)
    await user.paste('482 913')
    await user.type(screen.getByLabelText(ko.frames.name), '안방')
    await user.click(screen.getByRole('button', { name: ko.frames.connect }))
    await waitFor(() => {
      expect(bodies).toEqual([
        {
          code: '482913',
          name: '안방',
          scope: 'all',
          baby_ids: [],
          album_id: null,
        },
      ])
    })
    expect(await screen.findByRole('button', { name: /안방/ })).toBeVisible()
    expect(screen.getByLabelText(ko.frames.code)).toHaveValue('')
    expect(screen.getByLabelText(ko.frames.name)).toHaveValue('')
  })

  it('keeps_input_and_shows_error_on_wrong_code', async () => {
    const { user } = renderFrames([], {
      'POST /api/frames': () => apiError(404, 'frame.codeNotFound'),
    })
    await user.type(await screen.findByLabelText(ko.frames.code), '111222')
    await user.type(screen.getByLabelText(ko.frames.name), '안방')
    await user.click(screen.getByRole('button', { name: ko.frames.connect }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      ko.errors.frame.codeNotFound,
    )
    expect(screen.getByLabelText(ko.frames.code)).toHaveValue('111222')
    expect(screen.getByLabelText(ko.frames.name)).toHaveValue('안방')
  })

  function renderConnect() {
    const bodies: unknown[] = []
    const { user } = renderFrames([], {
      'POST /api/frames': async (req) => {
        bodies.push(await req.json())
        return json(201, frameFixture({ name: '안방' }))
      },
    })
    return { user, bodies }
  }

  async function fill(user: ReturnType<typeof renderFrames>['user']) {
    await user.type(await screen.findByLabelText(ko.frames.code), '482913')
    await user.type(screen.getByLabelText(ko.frames.name), '안방')
  }

  it('connect_sends_default_scope', async () => {
    const { user, bodies } = renderConnect()
    await fill(user)
    expect(screen.getByLabelText(ko.frames.scope)).toHaveValue('all')
    await user.click(screen.getByRole('button', { name: ko.frames.connect }))
    await waitFor(() => {
      expect(bodies).toEqual([
        {
          code: '482913',
          name: '안방',
          scope: 'all',
          baby_ids: [],
          album_id: null,
        },
      ])
    })
  })

  it('connect_sends_picked_babies', async () => {
    const { user, bodies } = renderConnect()
    await fill(user)
    const connect = screen.getByRole('button', { name: ko.frames.connect })
    expect(connect).toBeEnabled()
    await user.selectOptions(
      screen.getByLabelText(ko.frames.scope),
      ko.frames.scopeBabies,
    )
    expect(connect).toBeDisabled()
    await user.click(await screen.findByRole('checkbox', { name: '하늘' }))
    expect(connect).toBeEnabled()
    await user.click(connect)
    await waitFor(() => {
      expect(bodies).toMatchObject([
        { scope: 'babies', baby_ids: [BABY1], album_id: null },
      ])
    })
    await waitFor(() => {
      expect(screen.getByLabelText(ko.frames.scope)).toHaveValue('all')
    })
    // 다음 등록에 앞서 고른 아기가 남지 않음.
    await user.selectOptions(
      screen.getByLabelText(ko.frames.scope),
      ko.frames.scopeBabies,
    )
    expect(screen.getByRole('checkbox', { name: '하늘' })).not.toBeChecked()
  })

  it('connect_sends_only_values_of_chosen_scope', async () => {
    const { user, bodies } = renderConnect()
    await fill(user)
    const scope = screen.getByLabelText(ko.frames.scope)
    await user.selectOptions(scope, ko.frames.scopeBabies)
    await user.click(await screen.findByRole('checkbox', { name: '하늘' }))
    await user.selectOptions(scope, ko.frames.scopeAlbum)
    const connect = screen.getByRole('button', { name: ko.frames.connect })
    expect(connect).toBeDisabled()
    await screen.findByRole('option', { name: '첫 제주 여행' })
    await user.selectOptions(
      screen.getByLabelText(ko.frames.album),
      '첫 제주 여행',
    )
    await user.click(connect)
    await waitFor(() => {
      expect(bodies).toMatchObject([
        { scope: 'album', baby_ids: [], album_id: ALBUM },
      ])
    })
  })

  it('connect_scope_error_keeps_input', async () => {
    const { user } = renderFrames([], {
      'POST /api/frames': () => apiError(400, 'frame.settingsInvalid'),
    })
    await fill(user)
    await user.selectOptions(
      screen.getByLabelText(ko.frames.scope),
      ko.frames.scopeBabies,
    )
    await user.click(await screen.findByRole('checkbox', { name: '하늘' }))
    await user.click(screen.getByRole('button', { name: ko.frames.connect }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      ko.errors.frame.settingsInvalid,
    )
    expect(screen.getByLabelText(ko.frames.code)).toHaveValue('482913')
    expect(screen.getByLabelText(ko.frames.name)).toHaveValue('안방')
    expect(screen.getByLabelText(ko.frames.scope)).toHaveValue('babies')
    expect(screen.getByRole('checkbox', { name: '하늘' })).toBeChecked()
  })
})

describe('frame list and editor', () => {
  it('shows_last_seen_on_row', async () => {
    renderFrames([frameFixture()])
    const row = await screen.findByRole('button', { name: /거실 액자/ })
    expect(row).toHaveTextContent('마지막 사용')
    expect(row).toHaveAttribute('aria-expanded', 'false')
  })

  it('saves_changed_settings_and_disables_save_after', async () => {
    const bodies: unknown[] = []
    const frame = frameFixture()
    const { user } = renderFrames([frame], {
      'PATCH /api/frames/00000000-0000-4000-8000-0000000000f1': async (req) => {
        const body = (await req.json()) as { settings: Frame['settings'] }
        bodies.push(body)
        return json(200, { ...frame, settings: body.settings })
      },
    })
    await open(user)
    const save = screen.getByRole('button', { name: ko.common.save })
    expect(save).toBeDisabled()
    await user.selectOptions(
      screen.getByLabelText(ko.frames.interval),
      ko.frames.interval300,
    )
    await user.selectOptions(
      formOf(ko.common.save).getByLabelText(ko.frames.scope),
      ko.frames.scopeAlbum,
    )
    await user.selectOptions(
      screen.getByLabelText(ko.frames.album),
      '첫 제주 여행',
    )
    await user.click(screen.getByRole('switch', { name: ko.frames.night }))
    await user.click(save)
    await waitFor(() => {
      expect(bodies).toEqual([
        {
          settings: {
            scope: 'album',
            baby_ids: [],
            album_id: ALBUM,
            interval_seconds: 300,
            night_enabled: true,
            night_start: '22:00',
            night_end: '07:00',
            show_info: true,
            blur_fill: true,
            show_videos: false,
          },
        },
      ])
    })
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: ko.common.save }),
      ).toBeDisabled()
    })
  })

  it('blur_fill_switch_saves', async () => {
    const bodies: unknown[] = []
    const frame = frameFixture()
    const { user } = renderFrames([frame], {
      'PATCH /api/frames/00000000-0000-4000-8000-0000000000f1': async (req) => {
        const body = (await req.json()) as { settings: Frame['settings'] }
        bodies.push(body.settings)
        return json(200, { ...frame, settings: body.settings })
      },
    })
    await open(user)
    const blur = screen.getByRole('switch', { name: ko.frames.blurFill })
    expect(blur).toBeChecked()
    await user.click(blur)
    await user.click(screen.getByRole('button', { name: ko.common.save }))
    await waitFor(() => {
      expect(bodies).toMatchObject([{ blur_fill: false, show_info: true }])
    })
  })

  it('show_videos_switch_saves', async () => {
    const bodies: unknown[] = []
    const frame = frameFixture()
    const { user } = renderFrames([frame], {
      'PATCH /api/frames/00000000-0000-4000-8000-0000000000f1': async (req) => {
        const body = (await req.json()) as { settings: Frame['settings'] }
        bodies.push(body.settings)
        return json(200, { ...frame, settings: body.settings })
      },
    })
    await open(user)
    const videos = screen.getByRole('switch', { name: ko.frames.showVideos })
    expect(videos).not.toBeChecked()
    expect(videos).toHaveAccessibleDescription(ko.frames.showVideosHint)
    await user.click(videos)
    await user.click(screen.getByRole('button', { name: ko.common.save }))
    await waitFor(() => {
      expect(bodies).toMatchObject([{ show_videos: true, blur_fill: true }])
    })
  })

  it('saves_only_name_when_only_name_changed', async () => {
    const bodies: unknown[] = []
    const frame = frameFixture({
      settings: { ...frameFixture().settings, scope: 'album', album_id: null },
    })
    const { user } = renderFrames([frame], {
      'PATCH /api/frames/00000000-0000-4000-8000-0000000000f1': async (req) => {
        const body = (await req.json()) as { name: string }
        bodies.push(body)
        return json(200, { ...frame, name: body.name })
      },
    })
    await open(user)
    const name = screen.getByLabelText(ko.frames.nameEdit)
    await user.clear(name)
    await user.type(name, '안방 액자')
    await user.click(screen.getByRole('button', { name: ko.common.save }))
    await waitFor(() => {
      expect(bodies).toEqual([{ name: '안방 액자' }])
    })
  })

  it('blocks_save_when_babies_scope_has_no_baby', async () => {
    const { user } = renderFrames([frameFixture()])
    await open(user)
    await user.selectOptions(
      formOf(ko.common.save).getByLabelText(ko.frames.scope),
      ko.frames.scopeBabies,
    )
    const save = screen.getByRole('button', { name: ko.common.save })
    expect(save).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: '하늘' }))
    expect(save).toBeEnabled()
    await user.click(screen.getByRole('checkbox', { name: '하늘' }))
    expect(save).toBeDisabled()
  })

  it('babies_scope_sends_baby_ids', async () => {
    const bodies: unknown[] = []
    const frame = frameFixture()
    const { user } = renderFrames([frame], {
      'PATCH /api/frames/00000000-0000-4000-8000-0000000000f1': async (req) => {
        const body = (await req.json()) as { settings: Frame['settings'] }
        bodies.push(body.settings)
        return json(200, { ...frame, settings: body.settings })
      },
    })
    await open(user)
    await user.selectOptions(
      formOf(ko.common.save).getByLabelText(ko.frames.scope),
      ko.frames.scopeBabies,
    )
    await user.click(screen.getByRole('checkbox', { name: '바다' }))
    await user.click(screen.getByRole('button', { name: ko.common.save }))
    await waitFor(() => {
      expect(bodies).toMatchObject([
        { scope: 'babies', baby_ids: [BABY2], album_id: null },
      ])
    })
  })

  it('disconnect_needs_confirmation', async () => {
    let deleted = 0
    const { user } = renderFrames([frameFixture()], {
      'DELETE /api/frames/00000000-0000-4000-8000-0000000000f1': () => {
        deleted += 1
        return json(204, null)
      },
    })
    await open(user)
    await user.click(screen.getByRole('button', { name: ko.frames.disconnect }))
    let dialog = await screen.findByRole('alertdialog')
    await user.click(
      within(dialog).getByRole('button', { name: ko.common.cancel }),
    )
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull()
    })
    expect(deleted).toBe(0)
    await user.click(screen.getByRole('button', { name: ko.frames.disconnect }))
    dialog = await screen.findByRole('alertdialog')
    await user.click(
      within(dialog).getByRole('button', { name: ko.frames.disconnect }),
    )
    await waitFor(() => {
      expect(deleted).toBe(1)
    })
    expect(await screen.findByText(ko.frames.empty)).toBeInTheDocument()
  })

  it.each([
    ['album', { scope: 'album', album_id: null, baby_ids: [] }],
    ['babies', { scope: 'babies', album_id: null, baby_ids: [] }],
  ] as const)('flags_deleted_target_%s', async (_n, over) => {
    const { user } = renderFrames([
      frameFixture({
        settings: { ...frameFixture().settings, ...over, baby_ids: [] },
      }),
    ])
    const row = await screen.findByRole('button', { name: /거실 액자/ })
    expect(row).toHaveTextContent(ko.frames.needsPick)
    await user.click(row)
    expect(screen.getAllByText(ko.frames.needsPick)).toHaveLength(1)
  })

  it('no_flag_for_healthy_frame', async () => {
    renderFrames([frameFixture()])
    await screen.findByRole('button', { name: /거실 액자/ })
    expect(screen.queryByText(ko.frames.needsPick)).toBeNull()
  })
})

describe('frame editor edge cases', () => {
  const ID = '00000000-0000-4000-8000-0000000000f1'
  const nightFrame = () =>
    frameFixture({
      settings: { ...frameFixture().settings, night_enabled: true },
    })

  it('empty_time_with_night_off_is_not_a_change', async () => {
    const { user } = renderFrames([frameFixture()])
    await open(user)
    const night = screen.getByRole('switch', { name: ko.frames.night })
    await user.click(night)
    await user.clear(screen.getByLabelText(ko.frames.nightStart))
    await user.click(night)
    expect(screen.getByRole('button', { name: ko.common.save })).toBeDisabled()
    await user.click(night)
    expect(screen.getByLabelText(ko.frames.nightStart)).toHaveValue('22:00')
  })

  it('empty_time_is_not_sent_when_night_turned_off', async () => {
    const bodies: unknown[] = []
    const frame = nightFrame()
    const { user } = renderFrames([frame], {
      [`PATCH /api/frames/${ID}`]: async (req) => {
        const body = (await req.json()) as { settings: Frame['settings'] }
        bodies.push(body.settings)
        return json(200, { ...frame, settings: body.settings })
      },
    })
    await open(user)
    await user.clear(screen.getByLabelText(ko.frames.nightStart))
    await user.click(screen.getByRole('switch', { name: ko.frames.night }))
    await user.click(screen.getByRole('button', { name: ko.common.save }))
    await waitFor(() => {
      expect(bodies).toMatchObject([
        { night_enabled: false, night_start: '22:00', night_end: '07:00' },
      ])
    })
  })

  it('empty_time_with_night_on_blocks_save', async () => {
    const { user } = renderFrames([nightFrame()])
    await open(user)
    await user.clear(screen.getByLabelText(ko.frames.nightEnd))
    await user.selectOptions(
      screen.getByLabelText(ko.frames.interval),
      ko.frames.interval300,
    )
    expect(screen.getByRole('button', { name: ko.common.save })).toBeDisabled()
  })

  it('save_not_found_refreshes_list_and_tells_why', async () => {
    let gets = 0
    const frame = frameFixture()
    const { user } = renderFrames([frame], {
      'GET /api/frames': () => {
        gets += 1
        return json(200, { frames: gets === 1 ? [frame] : [] })
      },
      [`PATCH /api/frames/${ID}`]: () => apiError(404, 'frame.notFound'),
    })
    await open(user)
    await user.selectOptions(
      screen.getByLabelText(ko.frames.interval),
      ko.frames.interval300,
    )
    await user.click(screen.getByRole('button', { name: ko.common.save }))
    expect(await screen.findByText(ko.frames.empty)).toBeInTheDocument()
    expect(
      await screen.findByText(ko.errors.frame.notFound),
    ).toBeInTheDocument()
  })

  it('delete_not_found_closes_dialog_and_drops_row', async () => {
    let gets = 0
    const frame = frameFixture()
    const { user } = renderFrames([frame], {
      'GET /api/frames': () => {
        gets += 1
        return json(200, { frames: gets === 1 ? [frame] : [] })
      },
      [`DELETE /api/frames/${ID}`]: () => apiError(404, 'frame.notFound'),
    })
    await open(user)
    await user.click(screen.getByRole('button', { name: ko.frames.disconnect }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(
      within(dialog).getByRole('button', { name: ko.frames.disconnect }),
    )
    expect(await screen.findByText(ko.frames.empty)).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it.each([
    ['babies', 'GET /api/babies', ko.frames.scopeBabies, ko.frames.noBabies],
    ['albums', 'GET /api/albums', ko.frames.scopeAlbum, ko.frames.noAlbums],
  ])('empty_%s_shows_line', async (_n, route, scope, line) => {
    const { user } = renderFrames([frameFixture()], {
      [route]: () => json(200, []),
    })
    await open(user)
    await user.selectOptions(
      formOf(ko.common.save).getByLabelText(ko.frames.scope),
      scope,
    )
    expect(await screen.findByText(line)).toBeInTheDocument()
  })

  it.each([
    ['babies', 'GET /api/babies', ko.frames.scopeBabies, ko.frames.noBabies],
    ['albums', 'GET /api/albums', ko.frames.scopeAlbum, ko.frames.noAlbums],
  ])('failed_%s_shows_error_not_empty_line', async (_n, route, scope, line) => {
    const { user } = renderFrames([frameFixture()], {
      [route]: () => apiError(500, 'internal'),
    })
    await open(user)
    await user.selectOptions(
      formOf(ko.common.save).getByLabelText(ko.frames.scope),
      scope,
    )
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText(line)).toBeNull()
  })

  it('loading_lists_show_no_empty_line', async () => {
    const { user } = renderFrames([frameFixture()], {
      'GET /api/babies': () => new Promise<Response>(() => undefined),
    })
    await open(user)
    await user.selectOptions(
      formOf(ko.common.save).getByLabelText(ko.frames.scope),
      ko.frames.scopeBabies,
    )
    expect(screen.queryByText(ko.frames.noBabies)).toBeNull()
  })

  it('connect_refetches_when_list_not_loaded', async () => {
    let gets = 0
    const created = frameFixture({ name: '안방' })
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => {
      release = r
    })
    const { user } = renderFrames([], {
      'GET /api/frames': async () => {
        gets += 1
        if (gets === 1) await gate
        return json(200, { frames: [created] })
      },
      'POST /api/frames': () => json(201, created),
    })
    await user.type(await screen.findByLabelText(ko.frames.code), '482913')
    await user.type(screen.getByLabelText(ko.frames.name), '안방')
    await user.click(screen.getByRole('button', { name: ko.frames.connect }))
    await waitFor(() => {
      expect(gets).toBe(2)
    })
    release()
    expect(await screen.findByRole('button', { name: /안방/ })).toBeVisible()
    expect(screen.getAllByRole('button', { name: /안방/ })).toHaveLength(1)
  })
})

describe('frames access', () => {
  it('guardian_manages_frames', async () => {
    renderFrames([frameFixture()], {}, 'guardian')
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: `${ko.me.home} ${ko.me.frames}`,
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: ko.frames.connect }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('button', { name: /거실 액자/ }),
    ).toBeInTheDocument()
  })

  it('family_is_redirected', async () => {
    const { router, queryClient } = renderFrames(
      [],
      {
        'GET /api/auth/status': () =>
          json(200, { signup_open: false, oidc: null }),
      },
      'family',
    )
    await screen.findByRole('heading', { name: ko.me.account })
    expect(router.state.location.pathname).toBe('/settings')
    // 설정 화면의 조회가 테스트 밖으로 넘어가지 않게.
    await waitFor(() => {
      expect(queryClient.isFetching()).toBe(0)
    })
  })
})
