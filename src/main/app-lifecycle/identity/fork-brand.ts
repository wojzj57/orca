import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  FORK_BRAND_ARGUMENT,
  ORCAB_APP_NAME,
  readForkBrandFromResources,
  resolveDisplayAppName
} from '../../../shared/app-lifecycle/identity/fork-brand'

function resolveResourcesPath(): string | null {
  const value = 'resourcesPath' in process ? process.resourcesPath : undefined
  return typeof value === 'string' && value.length > 0 ? value : null
}

function detectForkBrand(): string | null {
  return readForkBrandFromResources({
    platform: process.platform,
    isPackaged: process.env.ORCA_PACKAGED_APP === '1',
    resourcesPath: resolveResourcesPath(),
    readFileSync,
    join
  })
}

const forkBrand = detectForkBrand()

export function getDisplayAppName(): string {
  return resolveDisplayAppName(forkBrand)
}

export function formatDisplayAppNameArgument(): string | null {
  return forkBrand ? FORK_BRAND_ARGUMENT : null
}

export function isForkBrand(): boolean {
  return forkBrand === ORCAB_APP_NAME
}

/** Official '{{title}} — Orca'; fork 'Orcab · {{title}}'. Owned titles and status glyphs are untouched. */
export function formatFullWindowTitle(
  windowKey: string,
  ownedTitle: string,
  mainWindowKey: string,
  translate: (key: string, fallback: string, vars?: Record<string, string>) => string
): string {
  const appName = getDisplayAppName()
  if (windowKey === mainWindowKey || !ownedTitle || ownedTitle === windowKey) {
    return appName
  }
  return isForkBrand()
    ? `${appName} · ${ownedTitle}`
    : translate('menu.windowTitleFormat', '{{title}} — {{appName}}', { title: ownedTitle, appName })
}

/** Preflight records the real Electron packaging state before any brand display code loads. */
export function setPackagedAppBrandFlag(app: { isPackaged: boolean }): void {
  process.env.ORCA_PACKAGED_APP = app.isPackaged ? '1' : '0'
}
