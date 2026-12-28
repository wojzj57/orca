import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  FORK_BRAND_ARGUMENT,
  ORCAB_APP_NAME,
  FORK_IDENTITY_FILE,
  readForkBrandFromIdentity,
  resolveDisplayAppName
} from '../../../shared/app-lifecycle/identity/fork-brand'

function resolveResourcesPath(): string | null {
  const value = 'resourcesPath' in process ? process.resourcesPath : undefined
  return typeof value === 'string' && value.length > 0 ? value : null
}

let forkBrand: string | null = null

export async function initializeForkBrand(isPackaged: boolean): Promise<void> {
  forkBrand = null
  const resources = resolveResourcesPath()
  if (!isPackaged || process.platform !== 'win32' || process.arch !== 'x64' || !resources) {
    return
  }
  try {
    forkBrand = readForkBrandFromIdentity(await readFile(join(resources, FORK_IDENTITY_FILE)))
  } catch {
    forkBrand = null
  }
}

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
  if (!ownedTitle || (windowKey === mainWindowKey ? !isForkBrand() : ownedTitle === windowKey)) {
    return appName
  }
  return isForkBrand()
    ? `${appName} · ${ownedTitle}`
    : translate('menu.windowTitleFormat', '{{title}} — {{appName}}', { title: ownedTitle, appName })
}
