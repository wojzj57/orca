import { translateMain } from '../i18n/main-i18n'

export function labeledAppMenuRole(
  role: Electron.MenuItemConstructorOptions['role'],
  key: string,
  fallback: string,
  options?: Record<string, string>
): Electron.MenuItemConstructorOptions {
  return { role, label: translateMain(key, fallback, options) }
}
