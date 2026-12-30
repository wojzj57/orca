import { useState, type ReactNode, type TouchEvent } from 'react'
import { Bell, BellOff, Check, Clock, Undo2, SquareArrowOutUpRight, Trash2 } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { SnoozeMenuItems } from '../snooze/SnoozeMenuItems'
import type { SidebarThread } from '../thread-record'
import { shownThreadTitle } from './thread-list-title'
  // Only activity events carry read state, including a running turn. A snoozed thread shows none.
  const markable =
    !archived &&
    snooze !== 'snoozed' &&
    !thread.saved &&
    (thread.unread || thread.latestEvent !== null)
  return (
    <ContextMenu open={open} onOpenChange={changeOpen}>
      <ContextMenuTrigger
        asChild
        onTouchStart={keepTouchFromHoverCard}
        onTouchEnd={(event) => {
          // The tap synthesized after a long press would open the row and dismiss its menu.
          if (open && event.cancelable) {
            event.preventDefault()
          }
        }}
        onKeyDown={(event) => {
          if (
            event.key !== 'F10' ||
            !event.shiftKey ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
          ) {
            return
          }
          event.preventDefault()
          if (event.repeat || open) {
            return
          }
          const { left, bottom } = event.currentTarget.getBoundingClientRect()
          event.currentTarget.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              button: 2,
              clientX: left,
              clientY: bottom
            })
          )
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent onTouchStart={keepTouchFromHoverCard}>
        {openThreadItems}
        {!thread.plainTerminal ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem variant="destructive" onSelect={select(() => actions.remove(thread))}>
              <Trash2 />
              {t('threads.delete', 'Delete thread')}
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}
