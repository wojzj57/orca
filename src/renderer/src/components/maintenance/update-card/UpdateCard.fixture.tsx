import { defineFixture } from '../../../component-fixtures/component-fixture'
import { useAppStore } from '../../../store/index'
import { NotificationCardStack } from '../../notifications/NotificationCardStack'
import { UpdateCard } from './UpdateCard'

const unsignedReleaseStatus = {
  state: 'error',
  message: 'Orca 1.4.313-b10 is available.',
  messageCode: 'forkUnsignedOfficialRelease',
  messageParams: { version: '1.4.313-b10' },
  version: '1.4.313-b10',
  forkReleaseUrl: 'https://github.com/wojzj57/orca/releases/tag/v1.4.313-b10',
  retryable: false
} as const

const card = (): React.JSX.Element => (
  <div className="h-[868px]">
    <NotificationCardStack>
      <UpdateCard />
    </NotificationCardStack>
  </div>
)

export const forkUnsignedRelease = defineFixture({
  width: 1280,
  store: {
    updateStatus: unsignedReleaseStatus,
    updateChangelog: null,
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  render: card
})

export const forkUnsignedReleaseEn = defineFixture({
  width: 1280,
  setup: () => {
    useAppStore.setState((state) => ({
      settings: { ...state.settings!, uiLanguage: 'en' }
    }))
  },
  store: {
    updateStatus: unsignedReleaseStatus,
    updateChangelog: null,
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  render: card
})

export const forkUnsignedReleaseZh = defineFixture({
  width: 1280,
  setup: () => {
    useAppStore.setState((state) => ({
      settings: { ...state.settings!, uiLanguage: 'zh' }
    }))
  },
  store: {
    updateStatus: unsignedReleaseStatus,
    updateChangelog: null,
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  render: card
})

export const forkUnsignedReleaseClick = defineFixture({
  width: 1280,
  store: {
    updateStatus: unsignedReleaseStatus,
    updateChangelog: null,
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  interact: async (frame) => {
    const calls: string[] = []
    const shellApi: { openUrl: (url: string) => Promise<void> } = window.api.shell
    shellApi.openUrl = (url: string) => {
      calls.push(`shell:${url}`)
      return Promise.resolve()
    }
    const updaterApi: { openForkRelease: () => Promise<void> } = window.api.updater
    updaterApi.openForkRelease = () => {
      calls.push('updater:openForkRelease')
      return Promise.resolve()
    }
    const button = [...frame.querySelectorAll('button')].find((node) =>
      /打开发布页|Open release page/.test(node.textContent ?? '')
    )
    if (!button) {
      throw new Error('manual release button missing')
    }
    button.click()
    await Promise.resolve()
    const badge = document.createElement('div')
    badge.id = 'fork-click-evidence'
    badge.textContent = calls.join(',')
    badge.style.cssText =
      'position:fixed;top:8px;left:8px;padding:6px 10px;font:12px monospace;background:#eef;color:#111;border:1px solid #99a;z-index:99999'
    document.body.appendChild(badge)
    if (calls.length !== 1 || calls[0] !== 'updater:openForkRelease') {
      throw new Error(`unexpected open calls: ${calls.join(',')}`)
    }
  },
  render: card
})

export const available = defineFixture({
  width: 1280,
  store: {
    updateStatus: { state: 'available', version: '1.4.246', changelog: null },
    updateChangelog: null,
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  render: card
})
