import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { DESKTOP_RUNTIME_PATCHES } from '../scripts/runtime-patch-policy.ts'
import {
  COMPUTER_USE_CALLER_URL_FILES,
  COMPUTER_USE_CALLER_URL_PATCH,
  computerUsePlatformPackage,
  verifyComputerUsePackage,
} from '../scripts/verify-computer-use-package.mjs'

const PROVIDER = fileURLToPath(new URL('../../../packages/experimental/computer-use-cua-driver-native/package.json', import.meta.url))
/** pnpm links the driver into the provider that declares it; its exports map hides dist internals. */
const DRIVER_DIR = join(dirname(PROVIDER), 'node_modules', '@trycua', 'cua-driver')

/** Evaluate the patched `callerUrl` expression exactly as it ships, with a stand-in for import.meta.url. */
function evaluateCallerUrl(file: string, url: string): string {
  const source = readFileSyncText(join(DRIVER_DIR, 'dist', 'native', file))
  const line = source.split('\n').find(candidate => candidate.includes('callerUrl:'))
  if (line === undefined) throw new Error(`${file}: no callerUrl assignment`)
  const expression = line.slice(line.indexOf('callerUrl:') + 'callerUrl:'.length).trim().replace(/,$/u, '')
  expect(expression).toBe(COMPUTER_USE_CALLER_URL_PATCH.slice('callerUrl: '.length))
  const evaluate = new Function('url', `return ${expression.replaceAll('import.meta.url', 'url')}`) as (value: string) => string
  return evaluate(url)
}

function readFileSyncText(path: string): string {
  return readFileSync(path, 'utf8')
}

const temporary: string[] = []

afterEach(() => {
  for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true })
})

function fixtureRoot(options: { patch?: boolean; platformManifest?: boolean } = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'd30-computer-use-'))
  temporary.push(root)
  const resources = join(root, 'Resources')
  const modules = join(resources, 'app.asar.unpacked', 'dsh', 'node_modules')
  const packageDir = join(modules, '@trycua', 'cua-driver')
  const platformDir = join(modules, '@trycua', 'cua-driver-darwin-arm64')
  mkdirSync(join(packageDir, 'dist', 'native'), { recursive: true })
  mkdirSync(platformDir, { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), '{}\n')
  for (const file of COMPUTER_USE_CALLER_URL_FILES) {
    const caller = options.patch === false ? 'import.meta.url' : "import.meta.url.replace('.asar/', '.asar.unpacked/')"
    writeFileSync(join(packageDir, 'dist', 'native', file), `const libPath = resolveLibPath({\n    callerUrl: ${caller},\n})\n`)
  }
  if (options.platformManifest !== false) writeFileSync(join(platformDir, 'package.json'), '{}\n')
  writeFileSync(join(platformDir, 'cua_driver_node_runtime.node'), '')
  writeFileSync(join(platformDir, 'libcua_driver_sdk.dylib'), '')
  return resources
}

describe('computer-use packaging (D-30)', () => {
  it('ships the patched callerUrl in all three native entrypoints', () => {
    for (const file of COMPUTER_USE_CALLER_URL_FILES) {
      const source = readFileSyncText(join(DRIVER_DIR, 'dist', 'native', file))
      expect(source.split(COMPUTER_USE_CALLER_URL_PATCH)).toHaveLength(2)
      expect(source).not.toContain('callerUrl: import.meta.url,')
    }
  })

  it('rewrites packaged URLs and leaves development paths untouched', () => {
    const packaged = 'file:///Applications/Wandox%20Work.app/Contents/Resources/app.asar/dsh/node_modules/@trycua/cua-driver/dist/native/node-runtime.js'
    const development = 'file:///repo/node_modules/@trycua/cua-driver/dist/native/node-runtime.js'
    for (const file of COMPUTER_USE_CALLER_URL_FILES) {
      expect(evaluateCallerUrl(file, packaged)).toBe(packaged.replace('.asar/', '.asar.unpacked/'))
      expect(evaluateCallerUrl(file, development)).toBe(development)
    }
  })

  it('requires the runtime patch to be shared with the Desktop install', () => {
    expect(DESKTOP_RUNTIME_PATCHES['@trycua/cua-driver@0.28.0']).toMatchObject({ scope: 'shared' })
  })

  it('accepts a complete unpacked tree', () => {
    const verified = verifyComputerUsePackage(fixtureRoot(), { platform: 'darwin', arch: 'arm64' })
    expect(verified.library).toMatch(/libcua_driver_sdk\.dylib$/u)
  })

  it('rejects a tree without the patched callers', () => {
    expect(() => verifyComputerUsePackage(fixtureRoot({ patch: false }), { platform: 'darwin', arch: 'arm64' }))
      .toThrow(/was not patched/u)
  })

  it('rejects a platform package without its manifest', () => {
    expect(() => verifyComputerUsePackage(fixtureRoot({ platformManifest: false }), { platform: 'darwin', arch: 'arm64' }))
      .toThrow(/platform package @trycua\/cua-driver-darwin-arm64 is missing/u)
  })

  it('names the platform package for every supported target', () => {
    expect(computerUsePlatformPackage('darwin', 'arm64').library).toBe('libcua_driver_sdk.dylib')
    expect(computerUsePlatformPackage('win32', 'x64').name).toBe('win32-x64-msvc')
    expect(computerUsePlatformPackage('linux', 'x64').name).toBe('linux-x64-gnu')
    expect(() => computerUsePlatformPackage('darwin', 'ia32')).toThrow(/unsupported target/u)
  })
})
