import { constants } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { parseWslUncPath, toWindowsWslDrivePath } from '../../shared/file-access/wsl-paths'
import {
  stripWin32LongPathPrefix,
  wslDistroWindowsPathAccess
} from '../../shared/file-access/windows-path-access'
import {
  outsideGongfengCheckouts,
  outsideRegisteredGongfengCheckouts
} from './gongfeng-checkout-paths'
import { GongfengError } from './gongfeng-error'

async function trustedLocations(paths: string[], roots: Set<string>): Promise<boolean> {
  for (const path of new Set(paths)) {
    if (!(await outsideGongfengCheckouts(path, roots))) {
      return false
    }
  }
  return true
}

export async function selectNativeGongfengExecutable(
  roots: Set<string>,
  searchPath = process.env.PATH ?? ''
): Promise<string> {
  const windows = process.platform === 'win32'
  const name = windows ? 'gongfeng.exe' : 'gongfeng'
  for (const part of searchPath.split(delimiter)) {
    const directory = windows ? stripWin32LongPathPrefix(part.replace(/^"(.*)"$/, '$1')) : part
    if (
      !isAbsolute(directory) ||
      (windows && (!/^(?:[a-z]:[\\/]|\\\\)/i.test(directory) || parseWslUncPath(directory)))
    ) {
      continue
    }
    const candidate = join(directory, name)
    try {
      const program = await realpath(candidate)
      if (windows && !program.toLowerCase().endsWith('.exe')) {
        continue
      }
      await access(program, constants.X_OK)
      if (
        (await stat(program)).isFile() &&
        (await trustedLocations([candidate, join(await realpath(directory), name), program], roots))
      ) {
        return program
      }
    } catch {
      // An inaccessible PATH entry cannot supply the executable.
    }
  }
  throw new GongfengError('cli-missing')
}

// Inspect each guest PATH entry without running candidates. wslpath respects custom drive mounts.
const WSL_CANDIDATES = [
  'windows_path() {',
  '  if [ -x /usr/bin/wslpath ]; then /usr/bin/wslpath -w "$1"; return; fi',
  // A minimal guest may lack wslpath. Its root filesystem still has an unambiguous UNC spelling.
  '  device=$(/usr/bin/stat -Lc %d /) && [ "$device" = "$(/usr/bin/stat -Lc %d -- "${1%/*}/.")" ] && [ "$device" = "$(/usr/bin/stat -Lc %d -- "$1")" ]',
  '}',
  'outside_checkout() {',
  '  ancestor=${1%/*}',
  '  while :; do',
  '    [ -x "${ancestor:-/}" ] && [ ! -e "$ancestor/.git" ] && [ ! -L "$ancestor/.git" ] || return 1',
  '    [ -n "$ancestor" ] || return 0',
  '    ancestor=${ancestor%/*}',
  '  done',
  '}',
  'remaining=$1:',
  'while [ -n "$remaining" ]; do',
  '  dir=${remaining%%:*}; remaining=${remaining#*:}',
  '  case "$dir" in /*) ;; *) continue ;; esac',
  '  candidate=${dir%/}/gongfeng',
  '  [ -f "$candidate" ] && [ -x "$candidate" ] || continue',
  '  program=$(/usr/bin/readlink -f -- "$candidate") || continue',
  '  parent=$(/usr/bin/readlink -f -- "$dir") || continue',
  '  outside_checkout "$candidate" && outside_checkout "${parent%/}/gongfeng" && outside_checkout "$program" || continue',
  '  case "$(/usr/bin/od -An -tx1 -N4 -- "$program")" in *"7f 45 4c 46") ;; *) continue ;; esac',
  '  physical=${parent%/}/gongfeng',
  '  target=$(windows_path "$program") && entry=$(windows_path "$candidate") && original=$(windows_path "$physical") || continue',
  '  printf "%s\\0" "$program" "$target" "$candidate" "$entry" "$physical" "$original"',
  'done'
].join('\n')

export async function selectWslGongfengExecutable(
  distro: string,
  searchPath: string,
  roots: Set<string>,
  inspect: (argv: string[]) => Promise<string>
): Promise<string> {
  const payload = await inspect(['/bin/sh', '-c', WSL_CANDIDATES, 'gongfeng-discovery', searchPath])
  const fields = payload.split('\0')
  if (fields.pop() !== '' || fields.length % 6 !== 0) {
    throw new GongfengError('invalid-response')
  }
  const guest = wslDistroWindowsPathAccess(distro)
  for (let index = 0; index < fields.length; index += 6) {
    const trusted = [0, 2, 4].every((offset) => {
      const path = fields[index + offset]!
      const unc = guest.toWindows(path)
      const windows = fields[index + offset + 1] || toWindowsWslDrivePath(path) || unc
      return (
        unc &&
        windows &&
        !/[\r\n]/.test(path) &&
        outsideRegisteredGongfengCheckouts(unc, roots) &&
        outsideRegisteredGongfengCheckouts(windows, roots)
      )
    })
    if (trusted) {
      return fields[index]!
    }
  }
  throw new GongfengError('cli-missing')
}
