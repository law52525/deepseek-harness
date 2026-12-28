import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveMacOSAppUpdateFeed, verifyMacOSAppUpdateConfig, writeMacOSAppUpdateConfig } from '../scripts/macos-app-update-config.mjs'

const RELEASE = {
  DSH_DESKTOP_APP_ID: 'com.example.desktop',
  DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.com',
  DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.com'] }),
  DSH_DESKTOP_TARGET_PLATFORM: 'darwin',
  DSH_DESKTOP_TARGET_ARCH: 'arm64',
  DSH_DESKTOP_MACOS_SIGNING_IDENTITY: 'Example Company (TEAMID1234)',
  DSH_DESKTOP_MACOS_TEAM_ID: 'TEAMID1234',
  APPLE_API_KEY: '/private/credentials/AuthKey_TEST123456.p8',
  APPLE_API_KEY_ID: 'TEST123456',
  APPLE_API_ISSUER: '11111111-2222-3333-4444-555555555555',
  DOWNLOAD_TEST_ORIGIN: 'https://desktop-updates.example.com',
  DOWNLOAD_TEST_RELEASE_ID: '0123456789abcdef0123456789abcdef',
} as const

const PRODUCTION_RELEASE = {
  DSH_DESKTOP_APP_ID: 'com.example.desktop',
  DSH_DESKTOP_AUTO_UPDATE_ENV: 'production',
  DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'https://policy.example.com',
  DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: '{}',
  DSH_DESKTOP_TARGET_PLATFORM: 'darwin',
  DSH_DESKTOP_TARGET_ARCH: 'arm64',
  DSH_DESKTOP_MACOS_SIGNING_IDENTITY: 'Example Company (TEAMID1234)',
  DSH_DESKTOP_MACOS_TEAM_ID: 'TEAMID1234',
  APPLE_API_KEY: '/private/credentials/AuthKey_TEST123456.p8',
  APPLE_API_KEY_ID: 'TEST123456',
  APPLE_API_ISSUER: '11111111-2222-3333-4444-555555555555',
} as const

const WORK_PRODUCT = {
  DSH_DESKTOP_PRODUCT_APP_ID: 'com.wandox.harness',
  DSH_DESKTOP_PACKAGE_NAME: 'wandox-harness',
  DSH_DESKTOP_PROFILE_NAME: 'wandox-desktop',
  DSH_DESKTOP_EXTRA_BUNDLES: 'dsh-wandox',
  DSH_DESKTOP_PRODUCT_VERSION: '5.0.0',
  DSH_DESKTOP_PRODUCT_NAME: 'Wandox Work',
  DSH_DESKTOP_PROTOCOL_SCHEME: 'wandox',
  DSH_DESKTOP_ARTIFACT_PREFIX: 'wandox-work',
  DSH_DESKTOP_IN_APP_AUTH: JSON.stringify({
    origins: ['https://sso-v2.ecgtool.com'],
    callbackPrefix: 'https://sso-v2.ecgtool.com/dingtalk-redirect',
    forwardPath: '/wandox/sso/callback',
  }),
  DSH_DESKTOP_WELCOME_API_KEY: '0',
} as const

function brandDirectory(): string {
  const brand = mkdtempSync(join(tmpdir(), 'wandox-brand-'))
  for (const name of ['icon-macos.png', 'icon-windows.png', 'tray-windows.ico', 'welcome-brand.svg', 'uninstaller-sidebar.bmp']) {
    writeFileSync(join(brand, name), 'x')
  }
  return brand
}

describe('desktop brand identity in electron-builder config', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('keeps official productName, protocol, and artifactName when brand env is unset', async () => {
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    const config = createElectronBuilderConfig({ ...RELEASE }, 'darwin', 'arm64')
    expect(config.productName).toBe('DeepSeek Harness')
    expect(config.protocols).toEqual([{ name: 'DeepSeek Harness', schemes: ['dsh'] }])
    expect(config.artifactName).toBe('deepseek-harness-${version}-${os}-${arch}.${ext}')
    expect(config.extraMetadata.dshDesktopProductName).toBeUndefined()
    expect(config.extraMetadata.dshDesktopProtocolScheme).toBeUndefined()
    expect(config.mac.extendInfo.NSMicrophoneUsageDescription).toContain('DeepSeek Harness')
    expect(config.mac.extendInfo.CFBundleLocalizations).toEqual(['en', 'zh_CN', 'ja', 'es', 'fr', 'de', 'ru', 'pt'])
  })

  it('unpacks the native Computer Use helpers instead of an asar patch', async () => {
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    const config = createElectronBuilderConfig({ ...RELEASE }, 'darwin', 'arm64')
    expect(config.asarUnpack).toEqual(expect.arrayContaining([
      '**/node_modules/@deepseek-ai/dsh-cua-macos/native/bin/**/*',
      '**/node_modules/@deepseek-ai/dsh-cua-windows/native/bin/**/*',
      '**/node_modules/@deepseek-ai/dsh-cua-animations/native/bin/**/*',
    ]))
  })

  it('applies product name, wandox scheme, artifact prefix, and brand resources', async () => {
    const brand = brandDirectory()
    const env = {
      ...RELEASE,
      DSH_DESKTOP_PRODUCT_NAME: 'Wandox Work',
      DSH_DESKTOP_PROTOCOL_SCHEME: 'wandox',
      DSH_DESKTOP_ARTIFACT_PREFIX: 'wandox-work',
      DSH_DESKTOP_BRAND_RESOURCES: brand,
    }
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    const config = createElectronBuilderConfig(env, 'darwin', 'arm64')
    expect(config.productName).toBe('Wandox Work')
    expect(config.protocols).toEqual([{ name: 'Wandox Work', schemes: ['wandox'] }])
    expect(config.artifactName).toBe('wandox-work-${version}-${os}-${arch}.${ext}')
    expect(config.extraMetadata.dshDesktopProductName).toBe('Wandox Work')
    expect(config.extraMetadata.dshDesktopProtocolScheme).toBe('wandox')
    expect(String(config.mac.icon)).toBe(join(brand, 'icon-macos.png'))
    expect(config.files.some((entry: unknown) => typeof entry === 'object' && entry !== null
      && 'from' in entry && (entry as { from: string }).from === brand
      && 'to' in entry && (entry as { to: string }).to === 'renderer/assets'
      && 'filter' in entry && Array.isArray((entry as { filter: string[] }).filter)
      && (entry as { filter: string[] }).filter.includes('welcome-brand.svg'))).toBe(true)
    expect(config.files).not.toContain('renderer/**/*')
    expect(config.mac.extendInfo.NSMicrophoneUsageDescription).toContain('Wandox Work')
  })

  it('resolves the Wandox Work product identity, version, in-app auth, and v5 update feed', async () => {
    const brand = brandDirectory()
    const env = {
      ...PRODUCTION_RELEASE,
      ...WORK_PRODUCT,
      DSH_DESKTOP_BRAND_RESOURCES: brand,
      DOWNLOAD_PROD_ORIGIN: 'https://download.wandox.com',
      DOWNLOAD_KEY_PREFIX_PROD: 'v5',
      DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'https://ai-api.wandox.com',
      DSH_DESKTOP_MANDATORY_UPDATE_PATH: '/wandox-work/api/v0/check_client_update',
      DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedPageOrigins: ['https://download.wandox.com'] }),
    }
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    const config = createElectronBuilderConfig(env, 'darwin', 'arm64')
    expect(config).toMatchObject({
      appId: 'com.wandox.harness',
      productName: 'Wandox Work',
      protocols: [{ name: 'Wandox Work', schemes: ['wandox'] }],
      artifactName: 'wandox-work-${version}-${os}-${arch}.${ext}',
      extraMetadata: {
        dshDesktopAppId: 'com.wandox.harness',
        name: 'wandox-harness',
        version: '5.0.0',
        dshDesktopProfileName: 'wandox-desktop',
        dshDesktopExtraBundles: ['dsh-wandox'],
        dshDesktopProductName: 'Wandox Work',
        dshDesktopProtocolScheme: 'wandox',
        dshDesktopInAppAuth: {
          origins: ['https://sso-v2.ecgtool.com'],
          callbackPrefix: 'https://sso-v2.ecgtool.com/dingtalk-redirect',
          forwardPath: '/wandox/sso/callback',
        },
        dshDesktopWelcomeApiKey: '0',
      },
      publish: [{
        provider: 'generic',
        url: 'https://download.wandox.com/v5/feeds/mac-arm64/',
        channel: 'stable',
      }],
    })
    expect(config.mac.icon).toBe(join(brand, 'icon-macos.png'))
    // The product version never changes the bundled dsh runtime version.
    expect(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version).toBe('0.4.0-rc.1')

    const update = resolveMacOSAppUpdateFeed(config.publish)
    const root = mkdtempSync(join(tmpdir(), 'wandox-update-config-'))
    const resources = join(root, 'Wandox Work.app', 'Contents', 'Resources')
    writeFileSync(join(root, 'placeholder'), '')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(resources, { recursive: true })
    await writeMacOSAppUpdateConfig(resources, update, 'wandox-harness-updater')
    const sealed = readFileSync(join(resources, 'app-update.yml'), 'utf8')
    expect(sealed).toContain('url: https://download.wandox.com/v5/feeds/mac-arm64/')
    expect(sealed).toContain('channel: stable')
    await expect(verifyMacOSAppUpdateConfig(join(root, 'Wandox Work.app'), update, 'wandox-harness-updater'))
      .resolves.toBeUndefined()
  })

  it('routes the test build to v5-test and configures the Work policy path', async () => {
    const env = {
      ...RELEASE,
      ...WORK_PRODUCT,
      DSH_DESKTOP_AUTO_UPDATE_ENV: 'test',
      DOWNLOAD_TEST_ORIGIN: 'https://download.wandox.com',
      DOWNLOAD_TEST_RELEASE_ID: '',
      DOWNLOAD_KEY_PREFIX_TEST: 'v5-test',
      DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://test-ai-api.wandox.com',
      DSH_DESKTOP_MANDATORY_UPDATE_TEST_AUTH: 'anonymous',
      DSH_DESKTOP_MANDATORY_UPDATE_PATH: '/wandox-work/api/v0/check_client_update',
      DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedPageOrigins: ['https://download.wandox.com'] }),
    }
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    const config = createElectronBuilderConfig(env, 'darwin', 'arm64')
    expect(config.publish).toEqual([{
      provider: 'generic',
      url: 'https://download.wandox.com/v5-test/feeds/mac-arm64/',
      channel: 'stable',
    }])
    expect(config.extraMetadata.dshMandatoryUpdatePolicy).toMatchObject({
      origin: 'https://test-ai-api.wandox.com',
      authentication: 'anonymous',
      path: '/wandox-work/api/v0/check_client_update',
    })
  })

  it('keeps the official production feed when new override variables are unset', async () => {
    const env = {
      ...PRODUCTION_RELEASE,
      DSH_DESKTOP_APP_ID: 'com.deepseek.harness',
    }
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    const config = createElectronBuilderConfig(env, 'darwin', 'arm64')
    expect(config.publish).toEqual([{
      provider: 'generic',
      url: 'https://download.deepseek.com/dsh-desk/feeds/mac-arm64/',
      channel: 'stable',
    }])
    expect(config.extraMetadata.version).toBeUndefined()
  })

  it('keeps the Test app identity independent from production', async () => {
    const env = {
      ...PRODUCTION_RELEASE,
      ...WORK_PRODUCT,
      DSH_DESKTOP_PACKAGE_NAME: 'wandox-harness-test',
      DSH_DESKTOP_PRODUCT_APP_ID: 'com.wandox.harness.test',
      DSH_DESKTOP_PRODUCT_NAME: 'Wandox Work Test',
      DSH_DESKTOP_PROTOCOL_SCHEME: 'wandox-test',
      DSH_DESKTOP_ARTIFACT_PREFIX: 'wandox-work-test',
      DOWNLOAD_PROD_ORIGIN: 'https://download.wandox.com',
      DOWNLOAD_KEY_PREFIX_PROD: 'v5',
    }
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    const config = createElectronBuilderConfig(env, 'darwin', 'arm64')
    expect(config).toMatchObject({
      appId: 'com.wandox.harness.test',
      productName: 'Wandox Work Test',
      protocols: [{ name: 'Wandox Work Test', schemes: ['wandox-test'] }],
      artifactName: 'wandox-work-test-${version}-${os}-${arch}.${ext}',
      extraMetadata: { name: 'wandox-harness-test', version: '5.0.0', dshDesktopProductName: 'Wandox Work Test' },
    })
  })

  it('keeps Windows unsigned update semantics while dropping the unsigned suffix', async () => {
    const env = {
      ...PRODUCTION_RELEASE,
      ...WORK_PRODUCT,
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
      DSH_DESKTOP_UNSIGNED: '1',
      DSH_DESKTOP_UNSIGNED_UPDATES: '1',
      DOWNLOAD_PROD_ORIGIN: 'https://download.wandox.com',
      DOWNLOAD_KEY_PREFIX_PROD: 'v5',
      DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'https://ai-api.wandox.com',
      DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: '{}',
    }
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    const config = createElectronBuilderConfig(env, 'win32', 'x64')
    expect(config.artifactName).toBe('wandox-work-${version}-${os}-${arch}.${ext}')
    expect(config.publish).toEqual([{
      provider: 'generic',
      url: 'https://download.wandox.com/v5/feeds/win-x64/',
      channel: 'stable',
    }])
    expect(config.win.signtoolOptions.publisherName).toBeUndefined()
    expect(config.extraMetadata.version).toBe('5.0.0')
  })

  it('rejects unsigned updates for signed or non-Windows builds', async () => {
    const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
    expect(() => createElectronBuilderConfig({
      ...PRODUCTION_RELEASE,
      DSH_DESKTOP_UNSIGNED: '1',
      DSH_DESKTOP_UNSIGNED_UPDATES: '1',
    }, 'darwin', 'arm64')).toThrow('unsigned updates require Windows')
    expect(() => createElectronBuilderConfig({
      ...PRODUCTION_RELEASE,
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
      DSH_DESKTOP_UNSIGNED_UPDATES: '1',
    }, 'win32', 'x64')).toThrow('mutually exclusive with signed builds')
  })
})
