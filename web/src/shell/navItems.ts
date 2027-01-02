import IconBabyFill from '~icons/material-symbols/child-care-rounded'
import IconBaby from '~icons/material-symbols/child-care-outline-rounded'
import IconHomeFill from '~icons/material-symbols/home-rounded'
import IconHome from '~icons/material-symbols/home-outline-rounded'
import IconGatherFill from '~icons/material-symbols/photo-library-rounded'
import IconGather from '~icons/material-symbols/photo-library-outline-rounded'
import IconSettingsFill from '~icons/material-symbols/settings-rounded'
import IconSettings from '~icons/material-symbols/settings-outline-rounded'
import type { ComponentType, SVGProps } from 'react'
import { useTranslation } from 'react-i18next'
import { gatherView, type GatherPath } from '@/gather/lastView'

type Icon = ComponentType<SVGProps<SVGSVGElement>>

export interface NavItem {
  to: '/' | GatherPath | '/babies' | '/settings'
  label: string
  // 선택 = 채움, 나머지 = 외곽선.
  icon: Icon
  activeIcon: Icon
  // 선택 기준 주소. 하위 주소 포함.
  paths: readonly string[]
}

// 하단 탭, 사이드바 공용. 역할 무관. 모아보기는 마지막으로 본 화면을 엶.
export function useNavItems(pathname: string): NavItem[] {
  const { t } = useTranslation()
  return [
    {
      to: '/',
      label: t('nav.home'),
      icon: IconHome,
      activeIcon: IconHomeFill,
      paths: ['/', '/days', '/notifications', '/stories'],
    },
    {
      to: gatherView(pathname),
      label: t('nav.gather'),
      icon: IconGather,
      activeIcon: IconGatherFill,
      paths: ['/dates', '/calendar', '/albums'],
    },
    {
      to: '/babies',
      label: t('nav.babies'),
      icon: IconBaby,
      activeIcon: IconBabyFill,
      paths: ['/babies', '/milestones'],
    },
    {
      to: '/settings',
      label: t('nav.me'),
      icon: IconSettings,
      activeIcon: IconSettingsFill,
      // 가족 화면은 설정 탭 우리 집 소속.
      paths: ['/settings', '/family'],
    },
  ]
}

export function isNavActive(item: NavItem, pathname: string): boolean {
  return item.paths.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}
