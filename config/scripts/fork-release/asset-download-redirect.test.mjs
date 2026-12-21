import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  FORK_REPOSITORY,
  assertTrustedAssetRedirect,
  createReleaseApi
} from './fork-release-policy.mjs'
import { verifyDraftAssetContents } from './publish-fork-release.mjs'

const COMMIT = '351fa105773b0c0473e065fc5194af32d6c4bdd7'
const TAG = 'v1.4.214-a1'
const UNTAGGED = 'untagged-3037ff45b3310f9a73d9'
const INSTALLER = 'orca-windows-setup.exe'
const ASSET_ID = 915246590
const ASSET_API_URL = `https://api.github.com/repos/${FORK_REPOSITORY}/releases/assets/${ASSET_ID}`
const PAYLOAD = Buffer.from('orca-production-asset-download-redirect-fixture')
const SHA256 = createHash('sha256').update(PAYLOAD).digest('hex')
const BYTES = PAYLOAD.length

function release() {
  return {
    id: 491028548,
    tag_name: TAG,
    target_commitish: COMMIT,
    draft: true,
    prerelease: true,
    html_url: `https://github.com/${FORK_REPOSITORY}/releases/tag/${UNTAGGED}`,
    url: `https://api.github.com/repos/${FORK_REPOSITORY}/releases/491028548`,
    assets: [
      {
        id: ASSET_ID,
        name: INSTALLER,
        state: 'uploaded',
        size: BYTES,
        digest: `sha256:${SHA256}`,
        url: ASSET_API_URL,
        browser_download_url: `https://github.com/${FORK_REPOSITORY}/releases/download/${UNTAGGED}/${INSTALLER}`
      }
    ]
  }
}

/** Run the production download function against real undici responses from a loopback server.
 * Trusted GitHub hosts are mapped to loopback by the fetch shim; production URL validation still sees the official URLs. */
async function withServer(handler, run) {
  const requests = []
  const server = createServer((req, res) => {
    requests.push({
      url: req.url,
      method: req.method,
      headers: { ...req.headers },
      host: req.headers.host
    })
    handler(req, res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const fetchImpl = (url, options) => {
    const parsed = new URL(url)
    const headers = { ...options?.headers, 'x-orca-original-host': parsed.host }
    return fetch(`http://127.0.0.1:${port}${parsed.pathname}${parsed.search}`, {
      ...options,
      headers
    })
  }
  try {
    return await run({ fetchImpl, requests, port })
  } finally {
    server.close()
  }
}

function octetStream(res, body = PAYLOAD, status = 200, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'application/octet-stream', ...extra })
  res.end(body)
}

describe('production asset download: documented 200 and 302', () => {
  it('streams a 200 response through the real fetch stack and hashes it without buffering a second copy', async () => {
    await withServer(
      (_req, res) => octetStream(res),
      async ({ fetchImpl, requests }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        const result = await verifyDraftAssetContents(api, release(), release().assets[0], {
          digest: SHA256,
          bytes: BYTES
        })
        expect(result).toEqual({ bytes: BYTES, sha256: SHA256 })
        expect(requests).toHaveLength(1)
        expect(requests[0].method).toBe('GET')
        expect(requests[0].headers.accept).toBe('application/octet-stream')
        expect(requests[0].headers.authorization).toBe('Bearer unused-test-token')
      }
    )
  })
  it('fails closed on error responses and on content whose size or digest differs', async () => {
    await withServer(
      (_req, res) => octetStream(res, Buffer.from('short')),
      async ({ fetchImpl }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        await expect(
          verifyDraftAssetContents(api, release(), release().assets[0], {
            digest: SHA256,
            bytes: BYTES
          })
        ).rejects.toThrow(/bytes, expected/)
      }
    )
    await withServer(
      (_req, res) => octetStream(res, Buffer.alloc(BYTES, 0x5a)),
      async ({ fetchImpl }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        await expect(
          verifyDraftAssetContents(api, release(), release().assets[0], {
            digest: SHA256,
            bytes: BYTES
          })
        ).rejects.toThrow(/digest does not match build evidence/)
      }
    )
    for (const status of [401, 403, 404, 500]) {
      await withServer(
        (_req, res) => octetStream(res, Buffer.alloc(0), status),
        async ({ fetchImpl }) => {
          const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
          await expect(
            verifyDraftAssetContents(api, release(), release().assets[0], {
              digest: SHA256,
              bytes: BYTES
            })
          ).rejects.toThrow(new RegExp(`download failed \\(${status}\\)`))
        }
      )
    }
  })
  it('follows one trusted GitHub 302 without forwarding credentials or cookies', async () => {
    await withServer(
      (req, res) => {
        if (req.headers['x-orca-original-host'] === 'api.github.com') {
          return res
            .writeHead(302, {
              Location: `https://objects.githubusercontent.com/${FORK_REPOSITORY}/releases/download/${UNTAGGED}/${INSTALLER}`
            })
            .end()
        }
        return octetStream(res)
      },
      async ({ fetchImpl, requests }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        const result = await verifyDraftAssetContents(api, release(), release().assets[0], {
          digest: SHA256,
          bytes: BYTES
        })
        expect(result).toEqual({ bytes: BYTES, sha256: SHA256 })
        expect(requests).toHaveLength(2)
        // Only the first hop (api.github.com asset URL) carries auth; the redirect hop carries none.
        expect(requests[0].headers.authorization).toBe('Bearer unused-test-token')
        expect(requests[1].headers.authorization).toBeUndefined()
        expect(requests[1].headers.cookie).toBeUndefined()
        expect(requests[1].headers['x-github-api-version']).toBeUndefined()
        expect(requests[1].headers.accept).toBe('application/octet-stream')
      }
    )
  })
  it('rejects an untrusted redirect target and extra redirect hops before any second request', async () => {
    const untrusted = [
      'https://evil.example/orca-windows-setup.exe',
      'http://objects.githubusercontent.com/wojzj57/orca/releases/download/x/orca-windows-setup.exe',
      'https://objects.githubusercontent.com/other/orca/releases/download/x/orca-windows-setup.exe',
      'https://objects.githubusercontent.com.evil.example/x',
      'https://user:pass@objects.githubusercontent.com/wojzj57/orca/releases/download/x/orca-windows-setup.exe',
      '/relative/path',
      ''
    ]
    for (const location of untrusted) {
      await withServer(
        (_req, res) => res.writeHead(302, { Location: location }).end(),
        async ({ fetchImpl, requests }) => {
          const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
          await expect(
            verifyDraftAssetContents(api, release(), release().assets[0], {
              digest: SHA256,
              bytes: BYTES
            })
          ).rejects.toThrow(/redirect target/)
          expect(requests).toHaveLength(1)
        }
      )
    }
    await withServer(
      (_req, res) =>
        res
          .writeHead(302, {
            Location: `https://objects.githubusercontent.com/${FORK_REPOSITORY}/releases/download/${UNTAGGED}/${INSTALLER}`
          })
          .end(),
      async ({ fetchImpl, requests }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        await expect(
          verifyDraftAssetContents(api, release(), release().assets[0], {
            digest: SHA256,
            bytes: BYTES
          })
        ).rejects.toThrow(/redirect could not be followed safely/)
        expect(requests).toHaveLength(2)
      }
    )
    expect(() =>
      assertTrustedAssetRedirect(
        `https://objects.githubusercontent.com/${FORK_REPOSITORY}/releases/download/${UNTAGGED}/${INSTALLER}`
      )
    ).not.toThrow()
  })
  it('rejects a redirect from the second hop (no implicit follow) and a 302 on a published release', async () => {
    await withServer(
      (req, res) =>
        req.headers['x-orca-original-host'] === 'api.github.com'
          ? res
              .writeHead(302, {
                Location: `https://objects.githubusercontent.com/${FORK_REPOSITORY}/releases/download/${UNTAGGED}/${INSTALLER}`
              })
              .end()
          : res.writeHead(302, { Location: 'https://github.com/wojzj57/orca/x' }).end(),
      async ({ fetchImpl, requests }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        await expect(
          verifyDraftAssetContents(api, release(), release().assets[0], {
            digest: SHA256,
            bytes: BYTES
          })
        ).rejects.toThrow(/redirect could not be followed safely/)
        expect(requests).toHaveLength(2)
      }
    )
    const published = release()
    published.draft = false
    published.html_url = `https://github.com/${FORK_REPOSITORY}/releases/tag/${TAG}`
    published.assets[0].browser_download_url = `https://github.com/${FORK_REPOSITORY}/releases/download/${TAG}/${INSTALLER}`
    await withServer(
      (_req, res) => octetStream(res),
      async ({ fetchImpl, requests }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        await expect(
          api.downloadReleaseAsset({ release: published, asset: published.assets[0] })
        ).rejects.toThrow(/unexpected draft download URL/)
        expect(requests).toHaveLength(0)
      }
    )
  })
  it('is idempotent: repeated verification of the same asset does not change the digest or bytes', async () => {
    await withServer(
      (_req, res) => octetStream(res),
      async ({ fetchImpl, requests }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        const first = await verifyDraftAssetContents(api, release(), release().assets[0], {
          digest: SHA256,
          bytes: BYTES
        })
        const second = await verifyDraftAssetContents(api, release(), release().assets[0], {
          digest: SHA256,
          bytes: BYTES
        })
        expect(second).toEqual(first)
        expect(requests).toHaveLength(2)
      }
    )
  })
})

describe('observed GitHub release-assets redirect shape', () => {
  // Desensitized synthetic sample: same host, this repository's numeric ID and placeholder query fields.
  // This mirrors a public browser endpoint observation, not a private draft API measurement.
  const REAL_SHAPE_LOCATION =
    'https://release-assets.githubusercontent.com/github-production-release-asset/1473168722/synthetic-asset-id?X-Amz-Algorithm=SYNTHETIC&X-Amz-Credential=PLACEHOLDER&sig=REDACTED'

  it('accepts the host/id-prefix path shape with query parameters but rejects a wrong or empty id', () => {
    expect(() => assertTrustedAssetRedirect(REAL_SHAPE_LOCATION)).not.toThrow()
    expect(() =>
      assertTrustedAssetRedirect(
        'https://release-assets.githubusercontent.com/github-production-release-asset/999/synthetic-asset-id'
      )
    ).toThrow(/not a GitHub release asset location/)
    expect(() =>
      assertTrustedAssetRedirect(
        'https://release-assets.githubusercontent.com/github-production-release-asset/1473168722/'
      )
    ).toThrow(/not a GitHub release asset location/)
    expect(() =>
      assertTrustedAssetRedirect(
        'https://release-assets.githubusercontent.com/github-production-release-asset/1473168722/a/b'
      )
    ).toThrow(/not a GitHub release asset location/)
  })
  it('rejects arbitrary subdomains, userinfo, non-standard ports and other repository paths', () => {
    const rejected = [
      'https://release-assets.githubusercontent.com.evil.example/github-production-release-asset/1473168722/x',
      'https://two.level.githubusercontent.com/github-production-release-asset/1473168722/x',
      'https://user:pass@release-assets.githubusercontent.com/github-production-release-asset/1473168722/x',
      'https://release-assets.githubusercontent.com:8443/github-production-release-asset/1473168722/x',
      'https://release-assets.githubusercontent.com/other-prefix/1473168722/x',
      'https://github.com/other/orca/releases/download/v1.4.214-a1/orca-windows-setup.exe',
      'http://release-assets.githubusercontent.com/github-production-release-asset/1473168722/x'
    ]
    for (const location of rejected) {
      expect(() => assertTrustedAssetRedirect(location)).toThrow(/redirect target/)
    }
  })
  it('downloads through the production chain for the real-shaped 302 and never forwards credentials', async () => {
    await withServer(
      (req, res) =>
        req.headers['x-orca-original-host'] === 'api.github.com'
          ? res.writeHead(302, { Location: REAL_SHAPE_LOCATION }).end()
          : octetStream(res),
      async ({ fetchImpl, requests }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        const result = await verifyDraftAssetContents(api, release(), release().assets[0], {
          digest: SHA256,
          bytes: BYTES
        })
        expect(result).toEqual({ bytes: BYTES, sha256: SHA256 })
        expect(requests).toHaveLength(2)
        expect(requests[0].headers.authorization).toBe('Bearer unused-test-token')
        expect(requests[1].headers.authorization).toBeUndefined()
        expect(requests[1].headers.cookie).toBeUndefined()
      }
    )
  })
  it('does not leak signed query parameters into errors when the real-shaped target is untrusted', async () => {
    const rejected = REAL_SHAPE_LOCATION.replace('1473168722', '999')
    await withServer(
      (_req, res) => res.writeHead(302, { Location: rejected }).end(),
      async ({ fetchImpl, requests }) => {
        const api = createReleaseApi({ fetchImpl, token: 'unused-test-token' })
        try {
          await verifyDraftAssetContents(api, release(), release().assets[0], {
            digest: SHA256,
            bytes: BYTES
          })
          throw new Error('Expected rejection')
        } catch (error) {
          expect(error.message).not.toMatch(/X-Amz|Signature|sig=|synthetic-asset-id|999/)
          expect(error.message).toMatch(/not a GitHub release asset location/)
        }
        expect(requests).toHaveLength(1)
      }
    )
  })
})
