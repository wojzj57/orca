import type SyncDatabase from '../sqlite/sync-database'

const DDL = `CREATE TABLE IF NOT EXISTS item_slack_intents (
  item_uid TEXT NOT NULL, cycle INTEGER NOT NULL, account_id TEXT NOT NULL, host_id TEXT NOT NULL,
  bot_id TEXT NOT NULL, root_chat_id TEXT NOT NULL, source TEXT NOT NULL, external_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('open', 'terminal')), desired_event INTEGER NOT NULL, revision INTEGER NOT NULL,
  terminal_reason TEXT CHECK(terminal_reason IS NULL OR terminal_reason IN ('answered', 'continue_in_orca', 'done', 'canceled', 'moved_on')),
  acked_revision INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (item_uid, cycle)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_item_slack_intents_dirty ON item_slack_intents(item_uid, cycle) WHERE item_uid != '' AND revision > acked_revision;
CREATE INDEX IF NOT EXISTS idx_item_slack_intents_open ON item_slack_intents(item_uid, cycle) WHERE item_uid != '' AND state = 'open';`
export const SLACK_INTENT_COLUMNS =
  '(item_uid, cycle, account_id, host_id, bot_id, root_chat_id, source, external_id, state, desired_event, revision, terminal_reason, acked_revision, updated_at)'
export const SLACK_INTENT_CHECKPOINT_UPSERT = `INSERT INTO item_slack_intents ${SLACK_INTENT_COLUMNS} VALUES ('', 0, '', '', '', '', 'slack', '', 'terminal', ?, 0, NULL, 0, ?) ON CONFLICT(item_uid, cycle) DO UPDATE SET desired_event = MAX(item_slack_intents.desired_event, excluded.desired_event), updated_at = excluded.updated_at`

/** Non-floor-raising table creation for current schema only; initializes checkpoint to current tip. */
export function ensureItemSlackIntentsTable(db: SyncDatabase, now = Date.now()): void {
  db.exec(DDL)
  if (!db.prepare("SELECT 1 FROM item_slack_intents WHERE item_uid = '' AND cycle = 0").get()) {
    const tip = Number(
      db.prepare('SELECT COALESCE(MAX(id), 0) AS tip FROM item_events').get()?.tip ?? 0
    )
    db.prepare(SLACK_INTENT_CHECKPOINT_UPSERT).run(tip, now)
  }
}
