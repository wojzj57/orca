import { CNB_HOST } from './cnb-repository'

const AUTHORIZATION_ORIGIN = `https://${CNB_HOST}`
const AUTHORIZATION_PATH = '/oauth2/device/verify'

export function parseCnbAuthorizationUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 256 || /[^\x21-\x7e]/.test(value)) {
    return null
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const code = url.searchParams.get('user_code')
  if (
    url.origin !== AUTHORIZATION_ORIGIN ||
    url.pathname !== AUTHORIZATION_PATH ||
    url.username ||
    url.password ||
    url.hash ||
    url.searchParams.size !== 1 ||
    !code ||
    !/^[A-Za-z0-9-]{4,32}$/.test(code)
  ) {
    return null
  }
  return `${AUTHORIZATION_ORIGIN}${AUTHORIZATION_PATH}?user_code=${code}`
}
