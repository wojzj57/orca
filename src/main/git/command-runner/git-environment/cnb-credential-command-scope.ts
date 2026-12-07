import {
  classifyGitCommand,
  findGitSubcommandIndex,
  GIT_GLOBAL_OPTIONS_WITH_VALUE
} from '../../../../shared/git/commands/git-command-classification'
import { OFFLINE_GIT_ENV } from './git-process-env'
import { injectCnbGitCredentialEnv } from '../../../cnb/execution/cnb-git-credential-policy'

const LOCAL_CONFIG_ACTIONS = new Set([
  '--get',
  '--get-all',
  '--get-regexp',
  '--get-urlmatch',
  '--list',
  '-l',
  '--add',
  '--replace-all',
  '--unset',
  '--unset-all',
  '--rename-section',
  '--remove-section'
])

const LOCAL_REV_PARSE_FLAGS = new Set([
  '-q',
  '--quiet',
  '--verify',
  '--end-of-options',
  '--symbolic-full-name',
  '--absolute-git-dir',
  '--git-common-dir',
  '--git-dir',
  '--is-bare-repository',
  '--is-inside-git-dir',
  '--is-inside-work-tree',
  '--show-cdup',
  '--show-prefix',
  '--show-toplevel',
  '--path-format=absolute',
  '--path-format=relative'
])

function hasKnownGitGlobalOptions(prefix: readonly string[]): boolean {
  for (let index = 0; index < prefix.length; index += 1) {
    const arg = prefix[index]
    if (GIT_GLOBAL_OPTIONS_WITH_VALUE.has(arg)) {
      index += 1
    } else if (
      arg !== '--no-optional-locks' &&
      arg !== '--no-pager' &&
      arg !== '--literal-pathspecs' &&
      !GIT_GLOBAL_OPTIONS_WITH_VALUE.has(arg.split('=')[0])
    ) {
      return false
    }
  }
  return true
}

function isLocalConfigCommand(args: readonly string[]): boolean {
  return (
    args.some((arg) => LOCAL_CONFIG_ACTIONS.has(arg)) &&
    !args.some((arg) => {
      const flag = arg.split('=')[0]
      return (
        /^-[^-]*e/.test(flag) ||
        (flag.startsWith('--') && ['--blob', '--edit'].some((option) => option.startsWith(flag)))
      )
    })
  )
}

function isRefOnlyQuery(args: readonly string[]): boolean {
  const [format, ...rest] = args
  const knownAtoms = /%\((?:refname|upstream|symref)(?::short)?\)|%\((?:objectname|HEAD)\)/g
  return Boolean(
    format?.startsWith('--format=') &&
    !format.replace(knownAtoms, '').includes('%(') &&
    rest.every((arg) => arg === '--' || !arg.startsWith('-') || /^--count=\d+$/.test(arg))
  )
}

function isLocalRevParse(args: readonly string[]): boolean {
  return (
    args.length > 0 &&
    args.every(
      (arg, index) =>
        args[index - 1] === '--git-path' ||
        (arg === '--git-path' && index < args.length - 1) ||
        LOCAL_REV_PARSE_FLAGS.has(arg) ||
        arg === 'HEAD' ||
        /^refs\/[\w./-]+$/.test(arg)
    )
  )
}

/** Admission's read classification includes commands that lazily fetch missing objects. */
export function needsCnbGitCredentialPolicy(
  args: readonly string[],
  env: NodeJS.ProcessEnv | undefined
): boolean {
  const commandIndex = findGitSubcommandIndex(args)
  if (commandIndex < 0 || !hasKnownGitGlobalOptions(args.slice(0, commandIndex))) {
    return true
  }
  if (
    env?.GIT_ALLOW_PROTOCOL === OFFLINE_GIT_ENV.GIT_ALLOW_PROTOCOL &&
    env?.GIT_NO_LAZY_FETCH === OFFLINE_GIT_ENV.GIT_NO_LAZY_FETCH &&
    classifyGitCommand(args) === 'read'
  ) {
    return false
  }
  const rest = args.slice(commandIndex + 1)
  const [action] = rest
  switch (args[commandIndex]) {
    case 'check-ref-format':
      return false
    case 'config':
      return !isLocalConfigCommand(rest)
    case 'remote':
      return !(
        rest.every((arg) => arg === '-v' || arg === '--verbose') ||
        action === 'get-url' ||
        action === 'set-url' ||
        (action === 'show' && rest[1] === '-n')
      )
    case 'worktree':
      return (
        action !== 'list' ||
        rest.slice(1).some((arg) => !['--porcelain', '-v', '--verbose', '-z'].includes(arg))
      )
    case 'branch':
      return rest.length !== 1 || action !== '--show-current'
    case 'symbolic-ref':
      return (
        rest.at(-1) !== 'HEAD' ||
        rest.slice(0, -1).some((arg) => !['-q', '--quiet', '--short', '--no-recurse'].includes(arg))
      )
    case 'rev-parse':
      return !isLocalRevParse(rest)
    case 'for-each-ref':
      return !isRefOnlyQuery(rest)
    default:
      return true
  }
}

export function cnbGitCommandEnv(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  wslDistro?: string
): NodeJS.ProcessEnv | Promise<NodeJS.ProcessEnv> {
  return needsCnbGitCredentialPolicy(args, env) ? injectCnbGitCredentialEnv(env, wslDistro) : env
}
