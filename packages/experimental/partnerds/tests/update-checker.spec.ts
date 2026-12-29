/** Anonymous GitHub Releases update checker unit tests: semver, URL validation, caching, and offline resilience. */
import { describe, expect, it, vi } from 'vitest'
import {
  UpdateChecker,
  compareSemver,
  isAllowedGithubUrl,
  isValidGithubRepo,
  parseSemver,
  resolveUpdateCheckConfig,
} from '../src/update-checker.ts'

describe('semver parsing and comparison', () => {
  it('compares major, minor, and patch versions with optional leading v', () => {
    expect(compareSemver('0.3.0', '0.2.0')).toBe(1)
    expect(compareSemver('v0.3.0', '0.2.0')).toBe(1)
    expect(compareSemver('0.2.0', '0.2.0')).toBe(0)
    expect(compareSemver('v0.2.0', '0.2.0')).toBe(0)
    expect(compareSemver('0.1.0', '0.2.0')).toBe(-1)
    expect(compareSemver('0.10.0', '0.2.0')).toBe(1)
    expect(compareSemver('1.0.0', '0.9.9')).toBe(1)
  })

  it('rejects non-semver and pre-release tags', () => {
    for (const invalid of ['', 'latest', '0.2', 'v1.2.3-beta.1', '0.2.0+build', 'abc', '-1.0.0', 'vv0.2.0']) {
      expect(parseSemver(invalid)).toBeNull()
      expect(compareSemver(invalid, '0.2.0')).toBeNull()
    }
  })
})

describe('GitHub URL and repository validation', () => {
  it('accepts only clean https://github.com/ URLs', () => {
    expect(isAllowedGithubUrl('https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.3.0')).toBe(true)
    expect(
      isAllowedGithubUrl('https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.3.0/Partnerds-0.3.0.dmg'),
    ).toBe(true)
    expect(isAllowedGithubUrl('http://github.com/AGourlay-repo/partnerds-public/releases')).toBe(false)
    expect(isAllowedGithubUrl('https://evil-github.com/Partnerds.dmg')).toBe(false)
    expect(isAllowedGithubUrl('https://github.com.evil.example/Partnerds.dmg')).toBe(false)
    expect(isAllowedGithubUrl('https://user:pass@github.com/AGourlay-repo/partnerds-public')).toBe(false)
    expect(isAllowedGithubUrl('javascript:alert(1)')).toBe(false)
    expect(isAllowedGithubUrl('file:///Applications/Partnerds.app')).toBe(false)
  })

  it('validates repo slugs and fails loud when enabled with invalid config', () => {
    expect(isValidGithubRepo('AGourlay-repo/partnerds-public')).toBe(true)
    expect(isValidGithubRepo('invalid')).toBe(false)
    expect(isValidGithubRepo('../escape/repo')).toBe(false)
    expect(resolveUpdateCheckConfig(undefined).enabled).toBe(false)
    expect(() => resolveUpdateCheckConfig({ enabled: true, repo: 'bad', currentVersion: '0.2.0' })).toThrow(/updateCheck\.repo/)
    expect(() => resolveUpdateCheckConfig({
      enabled: true, repo: 'AGourlay-repo/partnerds-public', currentVersion: 'not-semver',
    })).toThrow(/updateCheck\.currentVersion/)
  })
})

describe('UpdateChecker', () => {
  const enabledConfig = resolveUpdateCheckConfig({
    enabled: true,
    repo: 'AGourlay-repo/partnerds-public',
    currentVersion: '0.2.0',
  })

  it('stays completely offline by default when disabled', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const checker = new UpdateChecker(resolveUpdateCheckConfig(undefined), fetchMock)
    const result = await checker.check({ force: true })
    expect(result.status).toBe('disabled')
    expect(result.enabled).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('prefers a valid .dmg asset URL, sends zero auth headers, and caches per session unless forced', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      tag_name: 'v0.3.0',
      html_url: 'https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.3.0',
      published_at: '2026-12-30T00:00:00Z',
      assets: [
        {
          name: 'partnerds-public-source.zip',
          browser_download_url: 'https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.3.0/partnerds-public-source.zip',
        },
        {
          name: 'Partnerds-0.3.0.dmg',
          browser_download_url: 'https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.3.0/Partnerds-0.3.0.dmg',
        },
      ],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    const checker = new UpdateChecker(enabledConfig, fetchMock)
    const first = await checker.check()
    expect(first).toMatchObject({
      enabled: true,
      currentVersion: '0.2.0',
      status: 'update-available',
      latestVersion: '0.3.0',
      downloadUrl: 'https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.3.0/Partnerds-0.3.0.dmg',
      releaseUrl: 'https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.3.0',
      error: null,
    })

    // Request sends only clean Accept and User-Agent headers (no Authorization or personal data).
    const [requestUrl, requestInit] = fetchMock.mock.calls[0] ?? []
    expect(requestUrl).toBe('https://api.github.com/repos/AGourlay-repo/partnerds-public/releases/latest')
    expect(requestInit?.headers).toEqual({
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Partnerds/0.2.0',
    })

    // Cached without force.
    const second = await checker.check()
    expect(second).toBe(first)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Bypasses cache when forced.
    await checker.check({ force: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('falls back to release html_url when no valid .dmg asset is present', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      tag_name: 'v0.3.0',
      html_url: 'https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.3.0',
      assets: [
        { name: 'Partnerds-0.3.0.dmg', browser_download_url: 'https://evil.example/Partnerds-0.3.0.dmg' },
      ],
    }), { status: 200 }))

    const checker = new UpdateChecker(enabledConfig, fetchMock)
    const result = await checker.check()
    expect(result.status).toBe('update-available')
    expect(result.downloadUrl).toBe('https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.3.0')
  })

  it('reports up-to-date when the latest release matches or is older than installed version', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      tag_name: 'v0.2.0',
      html_url: 'https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.2.0',
      assets: [],
    }), { status: 200 }))

    const checker = new UpdateChecker(enabledConfig, fetchMock)
    const result = await checker.check()
    expect(result.status).toBe('up-to-date')
    expect(result.latestVersion).toBe('0.2.0')
  })

  it('returns error status without throwing on offline errors, rate limits, invalid tags, or untrusted URLs', async () => {
    const offlineChecker = new UpdateChecker(enabledConfig, vi.fn(async () => { throw new Error('network offline') }))
    expect((await offlineChecker.check()).status).toBe('error')

    const rateLimitChecker = new UpdateChecker(enabledConfig, vi.fn(async () => new Response('rate limited', { status: 403 })))
    expect((await rateLimitChecker.check()).status).toBe('error')

    const badTagChecker = new UpdateChecker(enabledConfig, vi.fn(async () => new Response(JSON.stringify({
      tag_name: 'nightly-build',
      html_url: 'https://github.com/AGourlay-repo/partnerds-public/releases/tag/nightly-build',
    }), { status: 200 })))
    expect((await badTagChecker.check()).status).toBe('error')

    const badUrlChecker = new UpdateChecker(enabledConfig, vi.fn(async () => new Response(JSON.stringify({
      tag_name: 'v0.3.0',
      html_url: 'https://evil.example/releases/v0.3.0',
      assets: [{ name: 'Partnerds-0.3.0.dmg', browser_download_url: 'https://evil.example/Partnerds.dmg' }],
    }), { status: 200 })))
    expect((await badUrlChecker.check()).status).toBe('error')
  })
})
