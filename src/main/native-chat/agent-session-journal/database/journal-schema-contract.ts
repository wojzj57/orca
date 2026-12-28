// Offline readers need the released schema without loading the journal writer and its migrations.
export const JOURNAL_DOMAIN_SCHEMA_VERSION = 2

const HISTORY_TABLES = ['journal_rows', 'journal_sessions']
const RECORD_TABLES = [
  'agent_session_records',
  'agent_session_operations',
  'agent_session_retired_claim_keys',
  'agent_session_tabs',
  'agent_session_store_meta'
]

/**
 * Tables each released version created, frozen: a later schema change never makes a file it did not
 * write damaged. Change it only with JOURNAL_LEGACY_DAMAGE_CHECK, so a recorded skip is checked again.
 */
const RELEASED_TABLES: Readonly<Record<number, readonly string[]>> = {
  3: HISTORY_TABLES,
  4: [...HISTORY_TABLES, ...RECORD_TABLES]
}

/** What a recorded damaged original was judged by; a build that judges differently checks again. */
export const JOURNAL_LEGACY_DAMAGE_CHECK = JSON.stringify(RELEASED_TABLES)

/** The tables a journal of `version` must have; none for a version no release wrote. */
export function journalLegacyRequiredTables(version: number): readonly string[] {
  return RELEASED_TABLES[version] ?? []
}
