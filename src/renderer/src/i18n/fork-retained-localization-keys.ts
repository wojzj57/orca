// Fork-retained translation keys. Upstream v1.4.323 removed or rewrote the call sites that
// named these keys; D4 requires keeping the fork copy. The extraction verifier counts key
// literals anywhere under src as naming evidence, so this list registers each retained key
// without changing the verifier, CI gates, catalogs or release policy.
// Per-key rationale: docs/fork/decisions.md (D9).
export const FORK_RETAINED_LOCALIZATION_KEYS = [
  'settings.shortcuts.validation.digitIndex', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.validation.exampleChord', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.validation.modOrPlatform', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.validation.needModifier', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.validation.needNonModifier', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.actions.tab.newAgentNamed', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.actions.tab.newAgent', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.filters.all', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.filters.modified', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.filters.conflicts', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.shortcuts.conflict', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.bots.connectorPeopleCount', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'settings.bots.connectorOnlyYou', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agent.skill.cli.prerequisite.79371593b0', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agent.skill.cli.prerequisite.e99d7dc36f', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agent.skill.cli.prerequisite.2db0bd7515', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agent.skill.cli.prerequisite.8d6eedf97e', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agent.skill.cli.prerequisite.0f116999f1', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agent.skill.cli.prerequisite.15cbedc3e3', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agent.skill.cli.prerequisite.windowsPathUnknown', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agent.skill.cli.prerequisite.refreshCliRegistration', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.local.file.manager.label.85cc2c844c', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.local.file.manager.label.57b632c0bd', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agentSkillCliPrerequisite.registrationToastDescription', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.lib.agentSkillCliPrerequisite.registrationToastTitle', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.NativeChatResumeOnRestartModal.workspaceSelectedCount', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.terminal.pane.TerminalContextMenu.39809d152f', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.terminal.pane.TerminalContextMenu.clearPaneTitle', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.status.bar.UsageRosterPanel.resetsNow', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.status.bar.InlineUsageBars.now', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.status.bar.InlineUsageBars.resetsNow', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.sidebar.newExternalWorktreesInboxActions.a11c2f6d89', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.sidebar.workspaceKanbanStatusLane.newWorkspaceInStatus', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.settings.RuntimeEnvironmentsPane.9a91c4a0eb', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.settings.RuntimeEnvironmentsPane.86ed75bec8', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.settings.RuntimeEnvironmentsPane.62ac182a27', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.settings.RuntimeEnvironmentsPane.c8791efc45', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.settings.RuntimeEnvironmentsPane.5120beaac6', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.settings.agent-awake-copy.lidNoteWindows', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.settings.agent-awake-copy.lidNoteMac', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.settings.agent-awake-copy.lidNoteDefault', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.right.sidebar.ChecksPanel.b6ce28da5b', // upstream-only: equivalent fork receipt copy (D3); no lost behavior
  'auto.components.right.sidebar.ChecksPanel.cf9e69f3be', // upstream-only: equivalent fork receipt copy (D3); no lost behavior
  'auto.components.right.sidebar.ChecksPanel.192e686e57', // upstream-only: equivalent fork receipt copy (D3); no lost behavior
  'auto.components.right.sidebar.SourceControl.493f963029', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.comparingAgainstRef', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.commitsAheadShort_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.commitsAheadShort_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.right.sidebar.source.control.compare.summary.commitsAhead_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.right.sidebar.source.control.compare.summary.commitsAhead_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.monitoring', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stopAll', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countShellCommandOne', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countAgents_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countAgents_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countShell_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countShell_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countMonitors_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countMonitors_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countWorkflows_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countWorkflows_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countTasks_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.countTasks_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.headerTotal_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.headerTotal_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateWorkingCount_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateWorkingCount_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateMonitoringCount_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateMonitoringCount_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateWaitingCount_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateWaitingCount_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateBlockedCount_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateBlockedCount_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateDoneCount_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateDoneCount_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateIdleCount_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateIdleCount_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateUnverifiableCount_one', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateUnverifiableCount_other', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.headerTotal', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateBlockedCount', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateDoneCount', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateIdleCount', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateMonitoringCount', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateUnverifiableCount', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateWaitingCount', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.backgroundTasks.stateWorkingCount', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.question.answered', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.question.previous', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'components.native-chat.question.nextQuestion', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'sourceControl.gongfengReview04.hostUnavailable', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'sourceControl.gongfengReview04.verifyLink', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'agentCliUpdate.updateFailedFallback', // fork-only: v1.4.323 removed the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.changeInSettings', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.details', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.didntResumeOn_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.didntResumeOn_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.dismiss', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.failedSome_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.failedSome_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.groupNeedsYou_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.groupNeedsYou_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.groupResuming_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.groupResuming_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.groupStopped_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.groupStopped_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.open', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.promptsNotResent', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.resumedAutomatically', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.resumedCount_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.resumedCount_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.resumedMany_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.resumedMany_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.stateNeedsYou', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.stateResumed', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.stateResuming', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.stoppedOn_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.stoppedOn_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.stoppedRestart_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.stoppedRestart_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.stoppedUpdate_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.NativeChatResumeToast.stoppedUpdate_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.automations.AutomationsPage.1e2e41392f', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.automations.AutomationsPage.36f71740a7', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.automations.AutomationsPage.8500baacb4', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.source.control.branch.line.total.chip.daa8e8e59b', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.settings.RepositoryPane.projectRuntimeDescription', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.settings.agents.search.agentRuntimeDescription', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.settings.repository.search.projectRuntimeDescription', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.sidebar.ProjectGroupDeleteDialog.deleteGroupDescription', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.sidebar.ProjectGroupDeleteDialog.moreProjects_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.sidebar.ProjectGroupDeleteDialog.moreProjects_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.terminal.pane.PinnedTabCloseDialog.0d1963f4a6', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.terminal.pane.PinnedTabCloseDialog.dont_ask_again', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.components.terminal.pane.PinnedTabCloseDialog.unsent_notes_description', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.hooks.useComposerState.3db83fc58a', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.hooks.useComposerState.addAttachmentFailed', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.hooks.useComposerState.dropPartiallyAttached', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.hooks.useComposerState.dropPartiallyAttached_one', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.hooks.useComposerState.dropPartiallyAttached_other', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.hooks.useMacosTccPromptNotice.titleOne', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'bots.folders.destination', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'bots.folders.find', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'components.native-chat.subagents.needsYou', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'settings.bots.tidyUp.everyDayAfterLine', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'settings.bots.tidyUp.everySevenDaysAfterLine', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'settings.pages.usageAccounts', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'wslDriveRuntimeAsk.global.unaffected', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'wslMove.orchestrator.distroReplaced', // fork-only: v1.4.324 removed/rewrote the call site; fork copy kept per D4
  'auto.App.5096cbbc86', // fork-only: v1.4.324 Orcab branding replaced the t() call site with ORCA_APP_NAME; fork copy kept per D4
  'sidebar.hoverCard.issue', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'sidebar.hoverCard.madeWithCli', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'sidebar.hoverCard.mergeRequest', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'sidebar.hoverCard.pullRequest', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'sidebar.hoverCard.startedBy', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'sidebar.hoverCard.startedByAutomation', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'sidebar.hoverCard.stopNamedPort', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'sidebar.hoverCard.stopPort', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.store.slices.worktrees.localBaseRefShallowHistoryTitle', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.store.slices.worktrees.localBaseRefShallowHistoryNamed', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.store.slices.worktrees.localBaseRefShallowHistory', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.store.slices.worktrees.localBaseRefRefreshTurnOff', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.store.slices.worktrees.localBaseRefRefreshTurnOffHelp', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.store.slices.worktrees.localBaseRefRefreshTurnOffTooltip', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.resetClaudeLimitTitle', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeUseSingleKindTooltip', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindSessionTitle', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindWeeklyTitle', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindFableTitle', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindFullTitle', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindSession_one', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindSession_other', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindWeekly_one', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindWeekly_other', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindFable_one', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindFable_other', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindFull_one', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetKindFull_other', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetEffectSession', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetEffectWeekly', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetEffectFable', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetEffectFull', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetOptionLeft', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeResetOptionLeftUntil', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeConfirmHostReset', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeConfirmHostResetCount', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeConfirmAccountReset', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeConfirmAccountResetCount', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeConfirmActiveReset', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeConfirmActiveResetCount', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeRetryResetTooltip', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeUseMultiKindTooltip_one', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeUseMultiKindTooltip_other', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeLimitResetsAvailable_one', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.status.bar.StatusBar.claudeLimitResetsAvailable_other', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.shared.useDaemonActions.01d6b7c64e', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.settings.token.source.control.integration.cards.statusConnected', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.settings.token.source.control.integration.cards.statusUnavailable', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.settings.token.source.control.integration.cards.statusNotConfigured', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.settings.token.source.control.integration.cards.statusAuthFailed', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.settings.token.source.control.integration.cards.statusConfigured', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.settings.token.source.control.integration.cards.statusOptionalSetup', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.011f9713fc', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.b6922abb13', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.715d229c86', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.97d8b03cdf', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.pushRecovery.011f9713fc', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.pushRecovery.kindLint', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.SourceControl.pushRecovery.kindHook', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultPanel.resumePastSessions', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionDetails.userRole', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionDetails.agentRole', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionDetails.toolRole', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionDetails.systemRole', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionDetails.sessionRole', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionRow.recoverableBadge', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionRow.messageCount', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionRow.subagentCountSingular', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionRow.subagentCountPlural', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultSessionSubagents.messageCount', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.automations.automation.schedule.label.ba20c92073', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'sessionSearch.panel.indexedHistory', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'emulator.opening.firstUse', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'emulator.opening.firstUseOnServer', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'bots.groups.peerFollowedUp', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'bots.pins.also', // fork-only: v1.4.325 removed/rewrote the call site; fork copy kept per D4
  'auto.components.sidebar.SetupGuideSidebarEntry.b0a7bfc34c', // fork-only: upstream v1.4.327 removed the sidebar checklist entry; fork copy kept per D4
  'auto.components.sidebar.SetupGuideSidebarEntry.88d402b71d', // fork-only: upstream v1.4.327 removed the sidebar checklist entry; fork copy kept per D4
  'auto.components.setup.guide.SetupGuideModal.f3b5ffb2a6', // fork-only: upstream v1.4.327 rewrote the setup guide modal; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultScanProgressStrip.scanning', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'auto.components.right.sidebar.AiVaultScanProgressStrip.checking', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'auto.components.feature.wall.FeatureWallPreview.a666384798', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'auto.components.dashboard.DashboardAgentRow.5ae84475cc', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'auto.components.dashboard.DashboardAgentRow.b06e13fcf7', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'auto.runtime.errors.quickOpenUpdateRequired', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'components.native-chat.goal.attachmentsUnsupported', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'terminal.claudeThemeSyncOffer.accepted', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'terminal.claudeThemeSyncOffer.acceptedDescription', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'accounts.directory.reapply', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'accounts.automaticSwitchReason.onwardMoved', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'agentPicker.openInTerminal', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile01.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile02.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile03.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile04.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile05.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile06.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile07.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile08.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile09.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile10.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile11.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'featureWall.tiles.tile12.title', // fork-only: upstream v1.4.327 removed/rewrote the call site; fork copy kept per D4
  'sidebarPill.restart', // fork-only: upstream v1.4.327 removed the ready pill; fork copy kept per D4
  'browser.import.result.passwordsCount', // fork-only: upstream v1.4.328 removed/rewrote the call site; fork copy kept per D4
  'auto.components.browser.pane.BrowserToolbarMenu.c5f0e4d3b2a1', // fork-only: upstream v1.4.328 removed/rewrote the call site; fork copy kept per D4
  'auto.components.browser.pane.BrowserToolbarMenu.d6a1f5e4c3b2' // fork-only: upstream v1.4.328 removed/rewrote the call site; fork copy kept per D4
] as const
