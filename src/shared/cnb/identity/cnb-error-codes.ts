/** Fixed, non-secret error codes for CNB RPC responses, logs, and UI. Never include tokens. */

export const CNB_ERROR_CODES = [
  'cnb_invalid_arguments',
  'cnb_invalid_repository',
  'cnb_project_not_found',
  'cnb_project_changed',
  'cnb_cli_missing',
  'cnb_cli_not_executable',
  'cnb_cli_incompatible',
  'cnb_cli_unverified',
  'cnb_cli_unreachable',
  'cnb_cli_runtime_too_old',
  'cnb_cli_hash_mismatch',
  'cnb_login_required',
  'cnb_login_in_progress',
  'cnb_authentication_failed',
  'cnb_forbidden',
  'cnb_not_found',
  'cnb_rate_limited',
  'cnb_transport_failed',
  'cnb_timeout',
  'cnb_cancelled',
  'cnb_format_error',
  'cnb_output_limit',
  'cnb_result_unconfirmed',
  'cnb_guest_stop_unverified',
  'cnb_target_unavailable',
  'cnb_scope_identity_changed',
  'cnb_operation_failed'
] as const

export type CnbErrorCode = (typeof CNB_ERROR_CODES)[number]

export type CnbError = {
  code: CnbErrorCode
  /** Non-secret context only: HTTP status, host, repo path, capability name. */
  context?: {
    httpStatus?: number
    host?: string
    repository?: string
    capability?: string
  }
}

/** Map a verified-envelope HTTP status to a fixed code. */
export function cnbErrorCodeForHttpStatus(status: number): CnbErrorCode {
  switch (status) {
    case 401:
      return 'cnb_authentication_failed'
    case 403:
      return 'cnb_forbidden'
    case 404:
      return 'cnb_not_found'
    case 429:
      return 'cnb_rate_limited'
    default:
      return status >= 500 ? 'cnb_transport_failed' : 'cnb_operation_failed'
  }
}

export function cnbHttpStatusIsSuccess(status: number): boolean {
  return status >= 200 && status < 300
}
