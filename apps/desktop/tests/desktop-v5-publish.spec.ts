import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { desktopReleasesRoot, retainDesktopCi } from '../scripts/retain-desktop-ci.ts'
import { prepareDesktopPublication } from '../scripts/publish-desktop-ci.ts'
import { verifyRetainedDesktopRelease } from '@deepseek-ai/dsh-desktop-publisher/desktop-release-store.ts'

const sha512 = (contents: string) => createHash('sha512').update(contents).digest('base64')

function productOverlay(preset: 'test' | 'production', productName = 'Wandox Work'): string {
  return [
    `DSH_DESKTOP_PRODUCT_NAME=${productName}`,
    'DSH_DESKTOP_PRODUCT_VERSION=5.0.0',
    'DSH_DESKTOP_ARTIFACT_PREFIX=wandox-work',
    `DSH_DESKTOP_AUTO_UPDATE_ENV=${preset}`,
    'DOWNLOAD_PROD_ORIGIN=https://download.wandox.com',
    'DOWNLOAD_KEY_PREFIX_PROD=v5',
    'DOWNLOAD_KEY_PREFIX_TEST=v5-test',
    'DOWNLOAD_TEST_ORIGIN=https://download.wandox.com',
    'DOWNLOAD_TEST_RELEASE_ID=',
    'DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN=https://ai-api.wandox.com',
    'DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN=https://test-ai-api.wandox.com',
    'DSH_DESKTOP_MANDATORY_UPDATE_TEST_AUTH=anonymous',
    'DSH_DESKTOP_MANDATORY_UPDATE_PATH=/wandox-work/api/v0/check_client_update',
    'DSH_DESKTOP_MANDATORY_UPDATE_CONFIG={}',
    '',
  ].join('\n')
}

it.each(['test', 'production'] as const)('retains and plans a %s v5 package with product version, prefix, and feed', async (preset) => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-v5-publish-'))
  try {
    const app = join(root, 'checkout')
    const config = join(root, 'packaging')
    const target = 'mac-arm64'
    const artifacts = join(app, '.desktop-build', 'targets', target, 'artifacts')
    await mkdir(artifacts, { recursive: true })
    await mkdir(join(config, 'presets'), { recursive: true })
    await mkdir(join(config, 'publishing'))
    await writeFile(join(app, 'package.json'), JSON.stringify({ version: '0.4.0-rc.1' }))
    await writeFile(join(config, `presets/${preset}.env`), [
      `DSH_DESKTOP_AUTO_UPDATE_ENV=${preset}`,
      ...(preset === 'test' ? ['DOWNLOAD_TEST_RELEASE_ID='] : []),
      '',
    ].join('\n'))
    const prefix = preset === 'test' ? 'v5-test' : 'v5'
    const productEnv = join(config, 'product.env')
    await writeFile(productEnv, productOverlay(preset))
    const origin = 'https://download.wandox.com'
    await writeFile(join(config, `publishing/${preset}.json`), JSON.stringify({
      bucket: 'fixture-1250000000', origin, credentialsFile: join(root, 'absent-credentials.json'),
    }))
    const version = preset === 'test' ? '5.0.0-test.20261228.1' : '5.0.0'
    const base = `wandox-work-${version}-${target}`
    const commit = 'b'.repeat(40)
    const zip = 'v5 update zip fixture'
    const dmg = 'v5 disk image fixture'
    await writeFile(join(artifacts, `${base}.zip`), zip)
    await writeFile(join(artifacts, `${base}.zip.blockmap`), 'blockmap')
    await writeFile(join(artifacts, `${base}.dmg`), dmg)
    const publicUrl = `${origin}/${prefix}/feeds/${target}/`
    await writeFile(join(artifacts, `${target}-release.json`), JSON.stringify({
      schemaVersion: 1, target, environment: preset, channel: 'stable', version, commit, dirty: false, publicUrl,
    }))
    await writeFile(join(artifacts, 'stable-mac.yml'), JSON.stringify({
      version, path: `${base}.zip`, files: [{ url: `${base}.zip`, size: Buffer.byteLength(zip), sha512: sha512(zip) }],
    }))
    const env = {
      DSH_PACKAGING_CONFIG_DIR: config, DSH_PACKAGING_PRESET: preset, DSH_DESKTOP_PRODUCT_ENV: productEnv,
      DSH_DESKTOP_TARGET_PLATFORM: 'darwin', DSH_DESKTOP_TARGET_ARCH: 'arm64',
      PACKAGE_SOURCE_REF: 'master', PACKAGE_SOURCE_SHA: commit, PACKAGE_VERSION: version,
      PACKAGE_SIGNING: 'signed', PACKAGE_SKIP_NOTARIZATION: 'false',
      GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', GITHUB_REPOSITORY: 'owner/repository',
      GITHUB_SHA: commit, RUNNER_NAME: 'dedicated', GITHUB_STEP_SUMMARY: join(root, 'summary.md'),
      DESKTOP_PUBLISH_RUNNERS: JSON.stringify({ dedicated: { label: 'dsh-dedicated', target: [target] } }),
    }
    const retained = await retainDesktopCi(env, app)
    const manifest = await verifyRetainedDesktopRelease(desktopReleasesRoot(env), '123', '2')
    expect(manifest.source).toMatchObject({
      productVersion: '5.0.0', version, artifactPrefix: 'wandox-work', productName: 'Wandox Work', preset,
      updateOrigin: origin, updateKeyPrefix: prefix, testReleaseId: null,
    })
    expect(manifest.files.map(file => file.name)).toEqual([
      `${base}.dmg`, `${base}.zip`, `${base}.zip.blockmap`, `${target}-release.json`, 'stable-mac.yml',
    ])
    expect(await readFile(join(retained, `${base}.dmg`), 'utf8')).toBe(dmg)
    await expect(retainDesktopCi({ ...env, DSH_DESKTOP_UNSIGNED_UPDATES: '1' }, app)).rejects.toThrow('unsigned updates require Windows')
    const verified: { productName: string; qualification: string }[] = []
    const prepared = await prepareDesktopPublication({
      ...env,
      DESKTOP_PUBLISH_STABLE: 'true',
      DESKTOP_PUBLISH_ROUTE: JSON.stringify({
        sourceRef: 'master', channel: 'stable', runId: '123', attempt: '2', commit,
        runnerName: 'dedicated', target, preset, deploymentEnvironment: preset === 'test' ? 'desktop-test' : 'desktop-production',
      }),
    }, async (_directory, verifiedManifest, _config, productName) => {
      verified.push({ productName: productName ?? '', qualification: verifiedManifest.source.qualification })
      expect(productName).toBe('Wandox Work')
      expect(verifiedManifest.files.map(file => file.name)).toContain(`${base}.zip`)
    })
    expect(verified).toEqual([{ productName: 'Wandox Work', qualification: 'notarized' }])
    const plan = prepared.plan!
    expect(plan.publicUrl).toBe(publicUrl)
    expect(plan.version).toBe(version)
    expect(plan.artifacts.map(file => file.key)).toEqual([
      `${prefix}/bin/${target}/stable/${base}.dmg`,
      `${prefix}/bin/${target}/stable/${base}.zip`,
      `${prefix}/bin/${target}/stable/${base}.zip.blockmap`,
      `${prefix}/feeds/${target}/stable-mac.yml`,
    ])
    expect(plan.artifacts.at(-1)?.contents).toContain(`${origin}/${prefix}/bin/${target}/stable/${base}.zip`)

    const mismatchedProductEnv = join(config, 'mismatched-product.env')
    await writeFile(mismatchedProductEnv, productOverlay(preset, 'Wandox Work Test'))
    await expect(prepareDesktopPublication({
      ...env,
      DSH_DESKTOP_PRODUCT_ENV: mismatchedProductEnv,
      DESKTOP_PUBLISH_STABLE: 'true',
      DESKTOP_PUBLISH_ROUTE: JSON.stringify({
        sourceRef: 'master', channel: 'stable', runId: '123', attempt: '2', commit,
        runnerName: 'dedicated', target, preset, deploymentEnvironment: preset === 'test' ? 'desktop-test' : 'desktop-production',
      }),
    }, async () => {})).rejects.toThrow('product name Wandox Work Test differs from retained package name Wandox Work')
  } finally { await rm(root, { recursive: true, force: true }) }
})

it.each([true, false])('retains and plans a v5 Windows package with unsigned updates=%s', async (unsignedUpdates) => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-v5-unsigned-publish-'))
  try {
    const app = join(root, 'checkout')
    const config = join(root, 'packaging')
    const target = 'win-x64'
    const preset = 'test' as const
    const artifacts = join(app, '.desktop-build', 'targets', target, 'unsigned-artifacts')
    await mkdir(artifacts, { recursive: true })
    await mkdir(join(config, 'presets'), { recursive: true })
    await mkdir(join(config, 'publishing'))
    await writeFile(join(app, 'package.json'), JSON.stringify({ version: '0.4.0-rc.1' }))
    await writeFile(join(config, `presets/${preset}.env`), `DSH_DESKTOP_AUTO_UPDATE_ENV=${preset}\nDOWNLOAD_TEST_RELEASE_ID=\n`)
    const productEnv = join(config, 'product.env')
    await writeFile(productEnv, productOverlay(preset))
    const origin = 'https://download.wandox.com'
    await writeFile(join(config, `publishing/${preset}.json`), JSON.stringify({
      bucket: 'fixture-1250000000', origin, credentialsFile: join(root, 'absent-credentials.json'),
    }))
    const version = '5.0.0-test.20261228.1'
    const commit = 'b'.repeat(40)
    const prefix = 'v5-test'
    const base = `wandox-work-${version}-${target}`
    const exe = 'v5 unsigned installer fixture'
    const publicUrl = `${origin}/${prefix}/feeds/${target}/`
    await writeFile(join(artifacts, `${base}${unsignedUpdates ? '' : '-unsigned'}.exe`), exe)
    if (unsignedUpdates) {
      await writeFile(join(artifacts, `${base}.exe.blockmap`), 'blockmap')
      await writeFile(join(artifacts, `${target}-release.json`), JSON.stringify({
        schemaVersion: 1, target, environment: preset, channel: 'stable', version, commit, dirty: false, publicUrl,
      }))
      await writeFile(join(artifacts, 'stable.yml'), JSON.stringify({
        version, path: `${base}.exe`, files: [{ url: `${base}.exe`, size: Buffer.byteLength(exe), sha512: sha512(exe) }],
      }))
    }
    const env = {
      DSH_PACKAGING_CONFIG_DIR: config, DSH_PACKAGING_PRESET: preset, DSH_DESKTOP_PRODUCT_ENV: productEnv,
      DSH_DESKTOP_TARGET_PLATFORM: 'win32', DSH_DESKTOP_TARGET_ARCH: 'x64',
      DSH_DESKTOP_UNSIGNED: '1',
      ...(unsignedUpdates ? { DSH_DESKTOP_UNSIGNED_UPDATES: '1' } : {}),
      PACKAGE_SOURCE_REF: 'master', PACKAGE_SOURCE_SHA: commit, PACKAGE_VERSION: version,
      PACKAGE_SIGNING: 'unsigned', PACKAGE_SKIP_NOTARIZATION: 'false',
      GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', GITHUB_REPOSITORY: 'owner/repository',
      GITHUB_SHA: commit, RUNNER_NAME: 'dedicated', GITHUB_STEP_SUMMARY: join(root, 'summary.md'),
      DESKTOP_PUBLISH_RUNNERS: JSON.stringify({ dedicated: { label: 'dsh-dedicated', target: [target] } }),
    }
    const retained = await retainDesktopCi(env, app)
    const manifest = await verifyRetainedDesktopRelease(desktopReleasesRoot(env), '123', '2')
    const route = {
      sourceRef: 'master', channel: 'stable', runId: '123', attempt: '2', commit,
      runnerName: 'dedicated', target, preset, deploymentEnvironment: 'desktop-test',
    }
    if (!unsignedUpdates) {
      expect(manifest.source).toMatchObject({
        qualification: 'unsigned', productName: 'Wandox Work', version, artifactPrefix: 'wandox-work',
      })
      expect(manifest.files.map(file => file.name)).toEqual([`${base}-unsigned.exe`])
      expect(await readFile(join(retained, `${base}-unsigned.exe`), 'utf8')).toBe(exe)
      expect(await readFile(join(root, 'summary.md'), 'utf8')).toContain('不能发布到 test 或 production')
      await expect(prepareDesktopPublication({ ...env, DESKTOP_PUBLISH_STABLE: 'true', DESKTOP_PUBLISH_ROUTE: JSON.stringify(route) }))
        .rejects.toThrow('该包未签名（unsigned）')
      return
    }
    expect(manifest.source).toMatchObject({
      qualification: 'unsigned-updates', productName: 'Wandox Work', version, artifactPrefix: 'wandox-work',
    })
    expect(manifest.files.map(file => file.name)).toEqual([
      `${base}.exe`, `${base}.exe.blockmap`, `${target}-release.json`, 'stable.yml',
    ])
    expect(await readFile(join(retained, `${base}.exe`), 'utf8')).toBe(exe)
    expect(await readFile(join(root, 'summary.md'), 'utf8')).toContain('Publish separately')
    await expect(retainDesktopCi({ ...env, PACKAGE_SIGNING: 'signed' }, app))
      .rejects.toThrow('unsigned updates require unsigned packaging')
    const publishEnv: NodeJS.ProcessEnv = Object.fromEntries(
      Object.entries(env).filter(([key]) => key !== 'DSH_DESKTOP_UNSIGNED' && key !== 'DSH_DESKTOP_UNSIGNED_UPDATES'),
    )
    const verified: { productName: string; qualification: string; windowsConfigured: boolean }[] = []
    const prepared = await prepareDesktopPublication({
      ...publishEnv, DESKTOP_PUBLISH_STABLE: 'true', DESKTOP_PUBLISH_ROUTE: JSON.stringify(route),
    }, async (_directory, verifiedManifest, publishConfig, productName) => {
      verified.push({
        productName: productName ?? '',
        qualification: verifiedManifest.source.qualification,
        windowsConfigured: publishConfig.windows !== undefined,
      })
      expect(productName).toBe('Wandox Work')
    })
    expect(verified).toEqual([{ productName: 'Wandox Work', qualification: 'unsigned-updates', windowsConfigured: false }])
    const plan = prepared.plan!
    expect(plan.publicUrl).toBe(publicUrl)
    expect(plan.version).toBe(version)
    expect(plan.artifacts.map(file => file.key)).toEqual([
      `${prefix}/bin/${target}/stable/${base}.exe`,
      `${prefix}/bin/${target}/stable/${base}.exe.blockmap`,
      `${prefix}/feeds/${target}/stable.yml`,
    ])
    expect(plan.artifacts.at(-1)?.contents).toContain(`${origin}/${prefix}/bin/${target}/stable/${base}.exe`)
  } finally { await rm(root, { recursive: true, force: true }) }
})
