import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopRetainedManifest, DesktopRetainedSource } from '@deepseek-ai/dsh-desktop-publisher/desktop-release-store.ts'
import type { DesktopPublishConfig } from '@deepseek-ai/dsh-desktop-publisher/desktop-publish-config.ts'

const mocks = vi.hoisted(() => ({
  execFileSync: vi.fn(),
  verifyMacOSDiskImage: vi.fn(),
  verifyMacOSNotarizedApplication: vi.fn(),
}))

vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFileSync: mocks.execFileSync,
}))
vi.mock('../scripts/verify-macos-signature.mjs', () => ({
  verifyMacOSDiskImage: mocks.verifyMacOSDiskImage,
  verifyMacOSNotarizedApplication: mocks.verifyMacOSNotarizedApplication,
}))

import { verifyRetainedDesktopSignatures } from '../scripts/verify-retained-desktop.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

function manifest(target: 'win-x64' | 'mac-arm64', qualification: DesktopRetainedSource['qualification']): DesktopRetainedManifest {
  return {
    schemaVersion: 1,
    source: {
      repository: 'owner/repository', runId: '1', attempt: '1', commit: 'a'.repeat(40),
      workflowCommit: 'a'.repeat(40), sourceRef: 'master', channel: 'stable', runnerName: 'runner',
      target, preset: 'test', productVersion: '5.0.0', version: '5.0.0', artifactPrefix: 'wandox-work',
      productName: 'Wandox Work', testReleaseId: null, qualification,
    },
    files: target.startsWith('win-')
      ? [{ name: 'app.exe', size: 1, sha512: 'unused' }]
      : [{ name: 'app.dmg', size: 1, sha512: 'unused' }, { name: 'app.zip', size: 1, sha512: 'unused' }],
  }
}

function config(overrides: Partial<DesktopPublishConfig> = {}): DesktopPublishConfig {
  return { bucket: 'fixture-1250000000', origin: 'https://download.wandox.com', credentialsFile: '/tmp/absent.json', ...overrides }
}

it('verifies the macOS archive application using the explicit product name', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  vi.stubEnv('DSH_DESKTOP_PRODUCT_NAME', 'Wrong Env Name')
  mocks.execFileSync.mockImplementation((command: unknown) => command === '/usr/bin/unzip' ? 'Wandox Work.app/Contents/Info.plist\n' : '')
  const directory = await mkdtemp(join(tmpdir(), 'verify-retained-desktop-'))
  try {
    await verifyRetainedDesktopSignatures(directory, manifest('mac-arm64', 'notarized'),
      config({ macOS: { signingIdentity: 'Example Company (TEAMID1234)', teamId: 'TEAMID1234' } }), 'Wandox Work')
    expect(mocks.verifyMacOSDiskImage).toHaveBeenCalledOnce()
    expect(mocks.verifyMacOSNotarizedApplication).toHaveBeenCalledOnce()
    const appPath = mocks.verifyMacOSNotarizedApplication.mock.calls[0]![0] as string
    expect(appPath).toMatch(/Wandox Work\.app$/u)
    expect(appPath).not.toContain('Wrong Env Name')
    expect(appPath).not.toContain('DeepSeek Harness')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('still requires a signer configuration and Windows platform for signed Windows packages', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  await expect(verifyRetainedDesktopSignatures('/tmp/fixture', manifest('win-x64', 'signed'), config(), 'Wandox Work'))
    .rejects.toThrow('signed Windows package and signer configuration required on Windows')
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  await expect(verifyRetainedDesktopSignatures('/tmp/fixture', manifest('win-x64', 'signed'),
    config({ windows: { certificateThumbprint: 'a'.repeat(40) } }), 'Wandox Work'))
    .rejects.toThrow('signed Windows package and signer configuration required on Windows')
  expect(mocks.execFileSync).not.toHaveBeenCalled()
})

it('accepts an explicit unsigned-updates Windows package without Authenticode verification', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  await expect(verifyRetainedDesktopSignatures('/tmp/fixture', manifest('win-x64', 'unsigned-updates'), config(), 'Wandox Work'))
    .resolves.toBeUndefined()
  expect(mocks.execFileSync).not.toHaveBeenCalled()
  expect(mocks.verifyMacOSNotarizedApplication).not.toHaveBeenCalled()
})

it('rejects debug unsigned packages and unsigned-updates outside Windows during verification', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  await expect(verifyRetainedDesktopSignatures('/tmp/fixture', manifest('win-x64', 'unsigned'), config(), 'Wandox Work'))
    .rejects.toThrow('signed Windows package and signer configuration required on Windows')
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  await expect(verifyRetainedDesktopSignatures('/tmp/fixture', manifest('win-x64', 'unsigned-updates'), config(), 'Wandox Work'))
    .rejects.toThrow('signed Windows package and signer configuration required on Windows')
  expect(mocks.execFileSync).not.toHaveBeenCalled()
})
