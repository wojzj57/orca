import { defineFixture } from '../../component-fixtures/component-fixture'
import { ORCAB_APP_NAME, ORCA_APP_NAME } from '../../../../shared/app-lifecycle/identity/fork-brand'
import { TitlebarLeftControls } from './TitlebarLeftControls'
import type { AppChromeLayout } from './use-app-chrome-layout'

function layout(): AppChromeLayout {
  const base = {
    activeView: 'terminal',
    activePendingCreationId: null,
    activeTabCanExpand: false,
    appRailVisible: false,
    appRailWidth: 0,
    botWindowMode: false,
    collapsedSidebarHeaderWidth: 0,
    creationLayoutActive: false,
    showLanding: false,
    isFullScreen: false,
    leftSidebarStyle: {},
    leftTitlebarChromeLayout: {
      isFloating: false,
      isSidebarWidth: false,
      isFullWidth: true
    },
    rightSidebarExplorerView: 'files',
    rightSidebarOpen: false,
    rightSidebarTab: 'explorer',
    shouldMountTerminalWorkbench: true,
    showSidebar: true,
    showRightSidebarControls: false,
    showTitlebarAppName: true,
    showTitlebarExpandButton: false,
    sidebarOpen: true,
    savedSidebarOpen: true,
    sidebarWidth: 260,
    listHiddenByRailPage: false,
    stackedSidebarOpen: true,
    statusBarShown: false,
    terminalWorkbenchVisible: true,
    titlebarLeftControlsRef: { current: null },
    workspaceChromeActive: true,
    workspaceWindowMode: false
  }
  // Fixture-only synthetic layout; real layout comes from useAppChromeLayout in the app.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture supplies only the chrome fields TitlebarLeftControls reads.
  return base as unknown as AppChromeLayout
}

function withBrand(name: string) {
  return () => {
    Object.defineProperty(window.api.app, 'getDisplayAppName', {
      configurable: true,
      value: () => name
    })
  }
}

export const official = defineFixture({
  width: 420,
  setup: withBrand(ORCA_APP_NAME),
  render: () => <TitlebarLeftControls layout={layout()} />
})

export const forkA = defineFixture({
  width: 420,
  setup: withBrand(ORCAB_APP_NAME),
  render: () => <TitlebarLeftControls layout={layout()} />
})
