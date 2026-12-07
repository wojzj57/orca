import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Repo } from '../../shared/repository/repo-types'
import { gongfengCheckoutPaths } from './gongfeng-checkout-paths'
import { selectNativeGongfengExecutable } from './gongfeng-executable'

it('allows installations in registered folders and excludes Git checkouts', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'orca-gongfeng-discovery-'))
  try {
    const installation = join(folder, 'bin')
    const executable = join(
      installation,
      process.platform === 'win32' ? 'gongfeng.exe' : 'gongfeng'
    )
    await mkdir(installation)
    await writeFile(executable, '', { mode: 0o700 })

    const registration: Repo = {
      id: 'local-folder',
      path: folder,
      displayName: 'Local folder',
      badgeColor: '',
      addedAt: 0
    }
    const discover = async (repos: Repo[]) => {
      const roots = await gongfengCheckoutPaths({
        getRepos: () => repos,
        getAllWorktreeMeta: () => ({}),
        getAllWorktreeMetaForHost: () => ({})
      })
      return selectNativeGongfengExecutable(roots, installation)
    }
    const folderRegistration: Repo = { ...registration, kind: 'folder' }

    await expect(discover([folderRegistration])).resolves.toBe(await realpath(executable))
    await expect(discover([registration])).rejects.toMatchObject({ code: 'cli-missing' })
    await expect(
      discover([{ ...folderRegistration, hadGitWorktreeCatalog: true }])
    ).rejects.toMatchObject({
      code: 'cli-missing'
    })

    await mkdir(join(installation, '.git'))
    await expect(discover([folderRegistration])).rejects.toMatchObject({ code: 'cli-missing' })
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
