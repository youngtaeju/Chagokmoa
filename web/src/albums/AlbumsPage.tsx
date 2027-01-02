import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import IconAdd from '~icons/material-symbols/add-rounded'
import IconAlbum from '~icons/material-symbols/photo-album-outline-rounded'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api, call } from '@/api/client'
import type { AlbumSummary } from '@/api/types'
import { hasRole, useMe } from '@/auth/session'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/i18n'
import { useBrowserOnline } from '@/pwa/OfflineBanner'
import { thumbUrl } from '@/timeline/media'
import { AlbumNameDialog } from './AlbumNameDialog'
import { albumKey } from './useAlbum'
import { albumsKeyRoot, useAlbums } from './useAlbums'

// 표지(정사각, 없으면 옅은 면 + 아이콘), 이름(두 줄까지), 사진+영상 수.
function AlbumTile({ album }: { album: AlbumSummary }) {
  const { t } = useTranslation()
  const count = album.photo_count + album.video_count
  const cover = album.cover?.status === 'ready' ? album.cover : null
  return (
    <Link
      to="/albums/$id"
      params={{ id: album.id }}
      aria-label={t('albums.tile', { name: album.name, count })}
      className="block rounded-xl"
    >
      <span
        className="relative block aspect-square overflow-hidden rounded-xl bg-accent-soft"
        style={
          cover?.dominant_color
            ? { backgroundColor: cover.dominant_color }
            : undefined
        }
      >
        {cover ? (
          <img
            src={thumbUrl(cover.id)}
            alt=""
            loading="lazy"
            decoding="async"
            className="absolute inset-0 size-full object-cover"
          />
        ) : (
          <IconAlbum
            aria-hidden
            className="absolute inset-0 m-auto size-10 text-accent-ink"
          />
        )}
      </span>
      <span className="mt-2 line-clamp-2 font-bold">{album.name}</span>
      <span className="block text-xs text-muted-foreground tabular-nums">
        {t('albums.count', { count })}
      </span>
    </Link>
  )
}

// 모아보기 앨범. 우리 앨범, 보호자 이상은 끝에 새 앨범 칸.
export function AlbumsPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const albums = useAlbums()
  const canWrite = hasRole(useMe().user, 'guardian')
  const online = useBrowserOnline()
  const [creating, setCreating] = useState(false)

  // 빈 앨범. asset_ids 키를 보내면 넣기 검증(빈 배열 400).
  const create = useMutation({
    mutationFn: (name: string) =>
      call(api.POST('/api/albums', { body: { name } })),
    onSuccess: (album) => {
      qc.setQueryData(albumKey(album.id), album)
      void qc.invalidateQueries({ queryKey: albumsKeyRoot, exact: true })
      setCreating(false)
      void navigate({ to: '/albums/$id', params: { id: album.id } })
    },
  })
  const startCreate = () => {
    create.reset()
    setCreating(true)
  }

  const list = albums.data

  return (
    <div className="pt-4">
      {albums.isLoadingError && (
        <div className="grid justify-items-start gap-3">
          <p className="text-sm">{errorMessage(t, albums.error)}</p>
          <Button variant="outline" onClick={() => void albums.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      )}
      {list && list.length === 0 && !canWrite && (
        <EmptyState icon={IconAlbum} title={t('albums.noAlbums')} />
      )}
      {list && (list.length > 0 || canWrite) && (
        <ul
          aria-label={t('albums.ours')}
          className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4"
        >
          {list.map((a) => (
            <li key={a.id}>
              <AlbumTile album={a} />
            </li>
          ))}
          {canWrite && (
            <li>
              <button
                type="button"
                disabled={!online}
                onClick={startCreate}
                className="block w-full rounded-xl text-left disabled:opacity-50"
              >
                <span className="grid aspect-square place-items-center rounded-xl bg-muted text-muted-foreground">
                  <IconAdd aria-hidden className="size-7" />
                </span>
                <span className="mt-2 block font-bold">{t('albums.new')}</span>
              </button>
            </li>
          )}
        </ul>
      )}
      <AlbumNameDialog
        open={creating}
        onOpenChange={setCreating}
        title={t('albums.new')}
        submitLabel={t('albums.create')}
        pending={create.isPending}
        error={create.error}
        onSubmit={(name) => {
          create.mutate(name)
        }}
      />
    </div>
  )
}
