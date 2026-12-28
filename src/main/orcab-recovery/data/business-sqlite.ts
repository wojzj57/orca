import { LAST_STATUS_SCHEMA_VERSION } from '../../agent-hooks/server/persistence/last-status-saved-rows'
import { BOT_ITEMS_MIGRATIONS } from '../../bots/items/bot-items-schema'
import { itemColumns } from '../../bots/items/bot-items-rows'
import {
  JOURNAL_DOMAIN_SCHEMA_VERSION,
  journalLegacyRequiredTables
} from '../../native-chat/agent-session-journal/database/journal-schema-contract'
import { SCHEMA_VERSION as ORCHESTRATION_VERSION } from '../../runtime/orchestration/db/contract-constants'
import { writeFloorAfter } from '../../sqlite/sqlite-schema-write-floor'
import Database from '../../sqlite/sync-database'
import { PROFILE_STATE_DATABASE_FILE_NAME } from '../../../shared/orca-profiles/profile-state-storage-paths'
import type { BusinessDatabase, DatabaseStore } from './inventory-classification'

function requireSchema(valid: boolean): void {
  if (!valid) {
    throw new Error('Unsupported or damaged business database')
  }
}

function hasTable(db: Database, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)
}

/** The transaction has already bound its anonymous staging file to a verified copy by hash. */
export function stagedStore(path: string): DatabaseStore | undefined {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    const matches: DatabaseStore[] = []
    if (hasTable(db, 'profile_state_meta')) {
      matches.push(PROFILE_STATE_DATABASE_FILE_NAME)
    }
    if (hasTable(db, 'item_events')) {
      matches.push('bot-items.sqlite')
    }
    if (hasTable(db, 'bot_work')) {
      matches.push('bot-work.sqlite')
    }
    if (hasTable(db, 'dispatch_contexts')) {
      matches.push('orchestration.db')
    }
    if (hasTable(db, 'journal_chat_state')) {
      matches.push('agent-session-domain.db')
    }
    if (hasTable(db, 'journal_sessions')) {
      matches.push('agent-session-journal.db')
    }
    if (hasTable(db, 'identities')) {
      matches.push('agent-hooks/agent-identities.db')
    }
    if (hasTable(db, 'rows') && hasTable(db, 'meta')) {
      const version = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value
      if (version === String(LAST_STATUS_SCHEMA_VERSION)) {
        matches.push('agent-hooks/last-status.db')
      }
      if (version === '1') {
        matches.push('mobile-notification-dismissals.db')
      }
    }
    return matches.length === 1 ? matches[0] : undefined
  } finally {
    db.close()
  }
}

/** Check real tables and columns, even on an empty store. Never run a store's writable opener. */
function validateSchema(db: Database, store: BusinessDatabase): void {
  const version = db.pragma('user_version', { simple: true })
  const table = (name: string, columns: string) => {
    requireSchema(hasTable(db, name))
    db.prepare(`SELECT ${columns} FROM ${name} LIMIT 0`).get()
  }
  const jsonRows = (name: string, ...columns: string[]) => {
    const invalid = columns.map((column) => `json_valid(${column}) IS NOT 1`).join(' OR ')
    requireSchema(!db.prepare(`SELECT 1 FROM ${name} WHERE ${invalid} LIMIT 1`).get())
  }
  switch (store) {
    case 'bot-items.sqlite': {
      requireSchema(version === BOT_ITEMS_MIGRATIONS.length)
      const columns = itemColumns(true)
      table('items', columns.item)
      table('item_links', columns.link)
      table('item_events', `${columns.event}, mail, action`)
      table('active_item_links', 'item_uid, kind, ref')
      table('item_slack_intents', 'item_uid, cycle, state, revision, acked_revision')
      table('bot_pr_watches', 'bot_id, pr_subject, item_uid, paused_reason, data')
      table('schema_meta', 'key, value')
      const floor = db.prepare("SELECT value FROM schema_meta WHERE key='write_floor'").get()
      requireSchema(
        floor?.value === writeFloorAfter(BOT_ITEMS_MIGRATIONS, BOT_ITEMS_MIGRATIONS.length)
      )
      jsonRows('items', 'source')
      jsonRows('item_events', 'actor', 'data')
      jsonRows('bot_pr_watches', 'data')
      break
    }
    case 'bot-work.sqlite':
      requireSchema(version === 0)
      table(
        'bot_work',
        'id, bot_id, source, external_id, generation, task_id, dispatch_id, host, asked_in_app, current, created_at, closed_at, close_reason'
      )
      break
    case 'orchestration.db':
      requireSchema(version === ORCHESTRATION_VERSION)
      table('runs', 'id, objective, consumer_generation')
      table('messages', 'id, run_id, delivery_contract, to_handle, read, pointer_enter_pending')
      table('deliveries', 'id, run_id, mailbox_handle, message_ids, status')
      table('tasks', 'id, run_id')
      table('dispatch_contexts', 'id, run_id, task_id')
      if (hasTable(db, 'bot_groups')) {
        table('bot_group_pending', 'operation_id, group_id, context')
      }
      break
    case 'agent-session-domain.db':
      requireSchema(version === JOURNAL_DOMAIN_SCHEMA_VERSION)
      table('agent_session_records', 'session_id, record_json')
      table('agent_session_store_meta', 'key, value')
      table('agent_session_operations', 'operation_key, row_json')
      table('agent_session_tabs', 'tab_id, session_id, position')
      table('agent_session_retired_claim_keys', 'key_id, retired_at')
      table('journal_chat_state', 'session_id, workspace_id, epoch, last_sequence')
      table('journal_events', 'session_id, epoch, sequence, changes_json')
      table('journal_items', 'session_id, epoch, item_id, wire_version, payload_json')
      table('journal_queue_cards', 'session_id, epoch, message_id, state, payload_json')
      table('journal_submission_attempts', 'session_id, epoch, message_id, current, dispatch_state')
      table('journal_connector_replies', 'account, delivery_id, sent_at')
      jsonRows('agent_session_records', 'record_json')
      jsonRows('journal_items', 'payload_json')
      jsonRows('journal_queue_cards', 'payload_json')
      jsonRows('journal_submission_attempts', 'payload_json')
      break
    case 'agent-session-journal.db': {
      const required = journalLegacyRequiredTables(Number(version))
      requireSchema(required.length > 0 && required.every((name) => hasTable(db, name)))
      table('journal_rows', 'session_id, epoch, seq, ts, row_json')
      table('journal_sessions', 'session_id, workspace_id, epoch')
      jsonRows('journal_rows', 'row_json')
      if (hasTable(db, 'agent_session_records')) {
        table('agent_session_records', 'session_id, record_json')
        jsonRows('agent_session_records', 'record_json')
      }
      break
    }
    case 'agent-hooks/agent-identities.db':
      requireSchema(version === 1)
      table('identities', 'orca_session_id, agent, created_at')
      table(
        'provider_links',
        'execution_host, wsl_distro, agent, provider_session_id, locator, orca_session_id'
      )
      break
    case 'agent-hooks/last-status.db':
    case 'mobile-notification-dismissals.db': {
      requireSchema(version === 0)
      table('meta', 'key, value')
      table('rows', 'key, seq, value')
      const schema = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()
      const expected = store === 'agent-hooks/last-status.db' ? LAST_STATUS_SCHEMA_VERSION : 1
      requireSchema(schema?.value === String(expected))
      jsonRows('rows', 'value')
      break
    }
  }
}

export function openBusinessCopy(path: string, store: BusinessDatabase): Database {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    validateSchema(db, store)
    requireSchema(db.pragma('integrity_check', { simple: true }) === 'ok')
    requireSchema(!db.prepare('PRAGMA foreign_key_check').get())
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

/** Only aggregate counts leave the verified copy. */
export function readPendingBusinessRows(path: string, store: BusinessDatabase): number {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    return pendingBusinessRows(db, store)
  } finally {
    db.close()
  }
}

function pendingBusinessRows(db: Database, store: BusinessDatabase): number {
  const count = (table: string, where = '1') => {
    const result = db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get()
    if (typeof result?.n !== 'number') {
      throw new Error('Unreadable queue count')
    }
    return result.n
  }
  const optional = (table: string, where?: string) =>
    hasTable(db, table) ? count(table, where) : 0
  switch (store) {
    case 'bot-items.sqlite':
      return (
        count('item_events', "mail = 'owed'") +
        count(
          'item_slack_intents',
          "item_uid != '' AND (state = 'open' OR revision > acked_revision)"
        )
      )
    case 'bot-work.sqlite':
      return count('bot_work', 'closed_at IS NULL')
    case 'orchestration.db':
      return (
        count(
          'messages',
          "delivery_contract != 'audit_only' AND (read = 0 OR pointer_enter_pending != 0)"
        ) +
        count('deliveries', "status = 'outstanding'") +
        optional('bot_group_pending') +
        optional('bot_group_reply_intents') +
        optional('bot_group_mail_reply_wakes')
      )
    case 'agent-session-domain.db':
      return (
        count('journal_queue_cards', "state NOT IN ('dispatched','withdrawn')") +
        count(
          'journal_submission_attempts',
          "current = 1 AND dispatch_state NOT IN ('accepted','rejected')"
        ) +
        count('journal_connector_replies', 'sent_at IS NULL')
      )
    case 'agent-session-journal.db':
      return optional('queued_messages', "state NOT IN ('dispatched','withdrawn')")
    case 'agent-hooks/agent-identities.db':
    case 'agent-hooks/last-status.db':
    case 'mobile-notification-dismissals.db':
      return 0
  }
}
