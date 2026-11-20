/**
 * Post-pack verification for the computer-use native driver (D-30).
 *
 * `@trycua/cua-driver` opens its Rust library with dlopen, which Electron's asar
 * redirection does not cover. The packaged tree therefore has to carry the whole
 * `@trycua` scope under `app.asar.unpacked`, and the patched `callerUrl` has to
 * point there. This module checks both on a real packaging output, and can also
 * import the driver inside the packaged Electron to prove it loads.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const COMPUTER_USE_PACKAGE = '@trycua/cua-driver'

/** The three entrypoints that each resolve the same native library. */
export const COMPUTER_USE_CALLER_URL_FILES = [
  'node-runtime.js',
  'cua_driver_sdk-ffi.js',
  'cua_driver_contract-ffi.js',
]

/** D-30 patch: packaged callers must resolve the unpacked copy of the platform package. */
export const COMPUTER_USE_CALLER_URL_PATCH = "callerUrl: import.meta.url.replace('.asar/', '.asar.unpacked/')"

const PLATFORM_PACKAGES = {
  'darwin:arm64': { name: 'darwin-arm64', library: 'libcua_driver_sdk.dylib' },
  'darwin:x64': { name: 'darwin-x64', library: 'libcua_driver_sdk.dylib' },
  'linux:arm64': { name: 'linux-arm64-gnu', library: 'libcua_driver_sdk.so' },
  'linux:x64': { name: 'linux-x64-gnu', library: 'libcua_driver_sdk.so' },
  'win32:arm64': { name: 'win32-arm64-msvc', library: 'cua_driver_sdk.dll' },
  'win32:x64': { name: 'win32-x64-msvc', library: 'cua_driver_sdk.dll' },
}

/**
 * Platform package that npm installs for a target.
 * @param {string} platform Node platform name.
 * @param {string} arch Node architecture name.
 * @returns {{ name: string, library: string }}
 */
export function computerUsePlatformPackage(platform, arch) {
  const entry = PLATFORM_PACKAGES[`${platform}:${arch}`]
  if (entry === undefined) throw new Error(`computer-use package: unsupported target ${platform}-${arch}`)
  return entry
}

/**
 * Directory that holds the unpacked dsh runtime inside a packaged app.
 * @param {string} resourcesDir Electron resources directory of the packaged app.
 * @returns {string}
 */
export function computerUseUnpackedRoot(resourcesDir) {
  return join(resourcesDir, 'app.asar.unpacked', 'dsh', 'node_modules')
}

/**
 * Assert the unpacked @trycua tree is complete and the patched callers resolve into it.
 * @param {string} resourcesDir Electron resources directory of the packaged app.
 * @param {{ platform: string, arch: string }} target Packaging target.
 * @returns {{ packageDir: string, platformDir: string, library: string, runtimeModule: string }}
 */
export function verifyComputerUsePackage(resourcesDir, target) {
  const platformPackage = computerUsePlatformPackage(target.platform, target.arch)
  const modulesDir = computerUseUnpackedRoot(resourcesDir)
  const packageDir = join(modulesDir, ...COMPUTER_USE_PACKAGE.split('/'))
  const platformDir = join(modulesDir, ...`${COMPUTER_USE_PACKAGE}-${platformPackage.name}`.split('/'))
  if (!existsSync(join(packageDir, 'package.json'))) {
    throw new Error(
      `computer-use package: ${COMPUTER_USE_PACKAGE} is missing from app.asar.unpacked (${packageDir}); `
      + 'check the asarUnpack rule "**/node_modules/@trycua/**"',
    )
  }
  if (!existsSync(join(platformDir, 'package.json'))) {
    throw new Error(
      `computer-use package: platform package ${COMPUTER_USE_PACKAGE}-${platformPackage.name} is missing from app.asar.unpacked (${platformDir})`,
    )
  }
  for (const file of ['cua_driver_node_runtime.node', platformPackage.library]) {
    if (!existsSync(join(platformDir, file))) {
      throw new Error(`computer-use package: ${platformPackage.name} is missing ${file} in app.asar.unpacked`)
    }
  }
  for (const file of COMPUTER_USE_CALLER_URL_FILES) {
    const path = join(packageDir, 'dist', 'native', file)
    if (!existsSync(path)) throw new Error(`computer-use package: unpacked patch input is missing (${path})`)
    const source = readFileSync(path, 'utf8')
    if (!source.includes(COMPUTER_USE_CALLER_URL_PATCH)) {
      throw new Error(
        `computer-use package: ${file} was not patched; register @trycua/cua-driver@0.28.0 in pnpm-workspace.yaml `
        + 'patchedDependencies and in scripts/runtime-patch-policy.ts',
      )
    }
  }
  // Resolve the platform package exactly like the patched caller does: from the unpacked file.
  const runtimeModule = join(packageDir, 'dist', 'native', 'node-runtime.js')
  const requireFromRuntime = createRequire(pathToFileURL(runtimeModule))
  const resolvedManifest = requireFromRuntime.resolve(`${COMPUTER_USE_PACKAGE}-${platformPackage.name}/package.json`)
  if (realpathSync(resolvedManifest) !== realpathSync(join(platformDir, 'package.json'))) {
    throw new Error(`computer-use package: platform package resolves outside app.asar.unpacked (${resolvedManifest})`)
  }
  return {
    packageDir,
    platformDir,
    library: join(platformDir, platformPackage.library),
    runtimeModule,
  }
}

/**
 * Electron executable of a packaged app.
 * @param {string} appPath Packaged `.app` directory (or app directory on other platforms).
 * @returns {string}
 */
export function packagedElectronExecutable(appPath) {
  if (appPath.endsWith('.app')) {
    return join(appPath, 'Contents', 'MacOS', basename(appPath, '.app'))
  }
  return join(appPath, process.platform === 'win32' ? `${basename(appPath)}.exe` : basename(appPath))
}

const IMPORT_CHECK_SCRIPT = `const p = process.env.D30_DRIVER_ENTRY
import(p).then(async module => {
  const driver = module.CuaDriver.create(undefined)
  const tools = JSON.parse(await driver.listToolsJson({ signal: new AbortController().signal }))
  console.log('OK tools:', tools.tools.length, tools.tools.slice(0, 3).map(tool => tool.name).join(','))
  await driver.shutdown?.()
}).catch(error => {
  console.log('FAIL', String(error.message).split('\\n')[0])
  process.exitCode = 1
})`

/**
 * Load the driver inside the packaged Electron (`ELECTRON_RUN_AS_NODE`) and list its tools.
 *
 * The entry is the `app.asar` copy on purpose: that is the module the profile imports, so
 * `import.meta.url` starts inside the archive and only the D-30 patch can redirect the native
 * library to `app.asar.unpacked`. The copy under `app.asar.unpacked` cannot be imported directly
 * because its non-native dependencies (`@ubjs/*`) are not unpacked.
 * @param {string} appPath Packaged app directory.
 * @param {{ resourcesDir?: string, timeoutMs?: number }} [options]
 * @returns {{ tools: number, names: string, output: string }}
 */
export function runComputerUseImportCheck(appPath, options = {}) {
  const resourcesDir = options.resourcesDir ?? join(appPath, 'Contents', 'Resources')
  const entry = join(resourcesDir, 'app.asar', 'dsh', 'node_modules', ...COMPUTER_USE_PACKAGE.split('/'), 'dist', 'index.js')
  // Plain Node cannot stat inside an asar archive; the packaged Electron resolves this path itself.
  if (!existsSync(join(resourcesDir, 'app.asar'))) {
    throw new Error(`computer-use package: packaged driver entry is missing (${entry})`)
  }
  const executable = packagedElectronExecutable(appPath)
  if (!existsSync(executable)) throw new Error(`computer-use package: packaged Electron executable is missing (${executable})`)
  const result = spawnSync(executable, ['-e', IMPORT_CHECK_SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', D30_DRIVER_ENTRY: entry },
    timeout: options.timeoutMs ?? 120_000,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  if (result.status !== 0) throw new Error(`computer-use package: importing the packaged driver failed\n${output}`)
  const match = /^OK tools: (\d+) (.*)$/mu.exec(output)
  if (match === null) throw new Error(`computer-use package: unexpected import output\n${output}`)
  const tools = Number(match[1])
  if (tools < 1) throw new Error(`computer-use package: packaged driver listed no tools\n${output}`)
  return { tools, names: match[2], output }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const appPath = process.argv[2]
  if (appPath === undefined) throw new Error('usage: verify-computer-use-package.mjs <app> [platform] [arch]')
  const platform = process.argv[3] ?? (process.platform === 'darwin' ? 'darwin' : process.platform)
  const arch = process.argv[4] ?? process.arch
  const resourcesDir = join(appPath, 'Contents', 'Resources')
  const verified = verifyComputerUsePackage(existsSync(resourcesDir) ? resourcesDir : join(appPath, 'resources'), { platform, arch })
  process.stdout.write(`computer-use package: unpacked ${verified.platformDir}\n`)
  const imported = runComputerUseImportCheck(appPath, { resourcesDir })
  process.stdout.write(`computer-use package: ${imported.output}\n`)
}
