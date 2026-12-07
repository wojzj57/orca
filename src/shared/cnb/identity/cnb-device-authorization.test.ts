import { expect, it } from 'vitest'
import { parseCnbAuthorizationUrl } from './cnb-device-authorization'

it('allows only the public CNB device verification endpoint and a single device code', () => {
  const expected = 'https://cnb.cool/oauth2/device/verify?user_code=AB12-CD34'
  expect(parseCnbAuthorizationUrl(expected)).toBe(expected)
  for (const invalid of [
    expected.replace('https:', 'http:'),
    expected.replace('cnb.cool', 'cnb.cool.example.com'),
    expected.replace('cnb.cool', 'other@cnb.cool'),
    expected.replace('/verify', '/auth'),
    `${expected}&user_code=EF56-GH78`,
    `${expected}&next=https://example.com`,
    `${expected}#other`
  ]) {
    expect(parseCnbAuthorizationUrl(invalid)).toBeNull()
  }
})
