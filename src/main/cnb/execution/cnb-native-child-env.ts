import { CNB_API_ENDPOINT } from './cnb-wsl-execution'
import { scrubCnbChildTokenEnv } from '../../../shared/cnb/git/cnb-git-credential-config'

/** Minimal child env that resolves the current OS user's CNB CLI login. */
export function buildCnbChildEnv(options: {
  homeDirectory: string
  runDirectory: string
  platform: NodeJS.Platform
}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    CNB_API_ENDPOINT,
    HOME: options.homeDirectory
  }
  if (options.platform === 'win32') {
    const systemRoot = process.env.SYSTEMROOT ?? 'C:\\Windows'
    env.USERPROFILE = options.homeDirectory
    env.SYSTEMROOT = systemRoot
    env.TEMP = options.runDirectory
    env.TMP = options.runDirectory
    env.PATH = `${systemRoot}\\System32;${systemRoot};${systemRoot}\\System32\\Wbem`
    env.ComSpec = `${systemRoot}\\System32\\cmd.exe`
    env.PATHEXT = '.COM;.EXE;.BAT;.CMD'
  } else {
    env.PATH = '/usr/bin:/bin'
  }
  // Defensive: no higher-priority external CNB token override survives the CNB child boundary.
  // The runtime sets CNB_TOKEN to the CLI's own session token after this call, not here.
  return scrubCnbChildTokenEnv(env)
}
