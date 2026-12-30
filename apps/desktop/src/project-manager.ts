/** Desktop profile initialization and native recovery. */

import {
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  closeSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  DESKTOP_HOST_PACKAGE,
  desktopCorePackageOverrides,
  verifyDesktopCorePackageSet,
} from './core-package-set.ts'
import type { DesktopPaths } from './paths.ts'
import { resolveDesktopExtraBundles } from './product-config.ts'
import type { DesktopRelease } from './release.ts'
import { readDesktopRuntime } from './runtime-tree.ts'
import {
  ensureDesktopManagedProfileMark,
  initProfile,
  readProfileManifest,
  writeProfileBundles,
  removeLinkProjections,
  sanitizeProfile,
} from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES, type ProfileTemplate } from '@deepseek-ai/dsh-official-bundles'

const PROJECT_NAME = '@deepseek-ai/dsh-desktop-runtime'
const DSH_PACKAGE = '@deepseek-ai/dsh'
const CORE_BUILD_PACKAGE = '@deepseek-ai/dsh-subprocess-local'
const PRODUCT_BUNDLES_MARKER = '.desktop-product-bundles.json'
const WEB_PROFILE = PROFILE_TEMPLATES.web as ProfileTemplate
const DESKTOP_BUNDLES = [...WEB_PROFILE.bundles, DESKTOP_HOST_PACKAGE]

/**
 * Resolve product bundles: the shipped web profile, the private Desktop Host, and extra bundles written at packaging time.
 * Packaged Electron overwrites process env from extraMetadata before this runs; unpackaged development still reads the live environment.
 * @param extra - Extra bundle names; defaults to the packaging configuration.
 * @returns Bundle names used to create and recover the desktop profile.
 */
export function resolveProductBundles(extra: readonly string[] = resolveDesktopExtraBundles()): string[] {
  return [...DESKTOP_BUNDLES, ...extra]
}
const WORKSPACE_SETTINGS = 'nodeLinker: hoisted\nautoInstallPeers: false\n'
function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, undefined, 2)}\n`, { mode: 0o600 })
}

/** Read product bundles already offered to a profile; a missing or unreadable marker reports none. */
function readProductBundlesMarker(projectDir: string): string[] | undefined {
  const path = join(projectDir, PRODUCT_BUNDLES_MARKER)
  if (!existsSync(path)) return undefined
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const provided = (parsed as { provided?: unknown }).provided
    if (!Array.isArray(provided) || !provided.every(name => typeof name === 'string')) return undefined
    return provided
  } catch {
    // Corrupt marker JSON must not block launch; it is treated as absent and rewritten from current extras.
    return undefined
  }
}

/** Atomically record the product bundles already offered to a profile. */
function writeProductBundlesMarker(projectDir: string, provided: readonly string[]): void {
  const path = join(projectDir, PRODUCT_BUNDLES_MARKER)
  const temporary = `${path}.${String(process.pid)}.tmp`
  writeFileSync(temporary, `${JSON.stringify({ provided }, undefined, 2)}\n`, { mode: 0o600 })
  renameSync(temporary, path)
}

/**
 * Insert missing product extra bundles into an existing selection without reordering user entries:
 * each default sits before the first later product bundle, or after the last earlier product bundle.
 */
function insertProductExtras(
  bundles: readonly string[],
  missing: readonly string[],
  productBundles: readonly string[],
): string[] {
  const rank = new Map(productBundles.map((name, index) => [name, index]))
  const result = [...bundles]
  for (const name of missing) {
    const order = rank.get(name)
    if (order === undefined) continue
    const later = result.findIndex((candidate) => {
      const candidateOrder = rank.get(candidate)
      return candidateOrder !== undefined && candidateOrder > order
    })
    if (later >= 0) {
      result.splice(later, 0, name)
      continue
    }
    let earlier = -1
    for (const [position, candidate] of result.entries()) {
      const candidateOrder = rank.get(candidate)
      if (candidateOrder !== undefined && candidateOrder < order) earlier = position
    }
    result.splice(earlier + 1, 0, name)
  }
  return result
}

function workspaceFile(overrides: Readonly<Record<string, string>> = {}): string {
  const entries = Object.entries(overrides).sort(([left], [right]) => left.localeCompare(right))
  const overrideSection = entries.length === 0
    ? ''
    : `overrides:\n${entries.map(([name, spec]) => `  ${JSON.stringify(name)}: ${JSON.stringify(spec)}`).join('\n')}\n`
  if (entries.length === 0) return `packages:\n  - .\n\n${WORKSPACE_SETTINGS}`
  const coreBuildSpec = overrides[CORE_BUILD_PACKAGE]
  const coreBuildKey = coreBuildSpec === undefined
    ? CORE_BUILD_PACKAGE
    : `${CORE_BUILD_PACKAGE}@${coreBuildSpec.replace('file:./', 'file:')}`
  return `packages:\n  - .\n\n${overrideSection}${WORKSPACE_SETTINGS}allowBuilds:\n  node-pty: true\n  koffi: false\n  fs-ext: true\n  ${JSON.stringify(coreBuildKey)}: true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`
}

function migrateProfileSettings(projectDir: string): void {
  const path = join(projectDir, 'pnpm-workspace.yaml')
  if (!existsSync(path)) return
  const legacy = `packages:\n  - .\n\n${WORKSPACE_SETTINGS}strictDepBuilds: true\nallowBuilds:\n  node-pty: true\n  koffi: true\n  fs-ext: true\n  "${CORE_BUILD_PACKAGE}": true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`
  if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') === legacy) {
    writeFileSync(path, workspaceFile())
  }
}

/** Initializes the Desktop profile and disables third-party bundles during recovery. */
export class DesktopProjectManager {
  /**
   * @param paths - Electron-owned package state and reserved desktop profile paths.
   * @param runtime - location of the bundled application runtime.
   */
  constructor(
    readonly paths: DesktopPaths,
    readonly runtime: { readonly dsh: string },
  ) {}

  /**
   * Back up the profile patch and disable third-party bundles without loading application resources.
   * The caller must stop the Host first.
   * @returns Backup path after the locked profile write, or undefined if the patch was absent.
   */
  async disableAllPlugins(): Promise<string | undefined> {
    return this.withLock(() => {
      const backup = sanitizeProfile('dsh', this.paths.profile, resolveProductBundles())
      ensureDesktopManagedProfileMark(this.paths.profile)
      return backup
    })
  }

  /**
   * Load application metadata and prepare the external plugin profile without installing packages.
   */
  async applyRelease(): Promise<void> {
    await this.withLock(() => {
      // Validation only: an unreadable or mismatched runtime descriptor stops preparation before the Host starts.
      readDesktopRuntime(this.runtime.dsh)
      migrateProfileSettings(this.paths.profile)
      createPluginProfile(this.paths.profile)
      removeLinkProjections(this.paths.profile)
    })
  }

  private async withLock<T>(operation: () => T | Promise<T>): Promise<T> {
    mkdirSync(this.paths.profile, { recursive: true, mode: 0o700 })
    const lockPath = join(realpathSync(this.paths.profile), 'lock')
    let descriptor: number
    try {
      descriptor = openSync(lockPath, 'wx', 0o600)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        const lock = lstatSync(lockPath)
        if (lock.isSymbolicLink() || !lock.isFile()) {
          throw new Error('desktop project: profile lock is not a regular file')
        }
        const owner = Number.parseInt(readFileSync(lockPath, 'utf8').trim(), 10)
        let active = !Number.isSafeInteger(owner) || owner <= 0
        if (!active) {
          try {
            process.kill(owner, 0)
            active = true
          } catch (signalError) {
            active = (signalError as NodeJS.ErrnoException).code !== 'ESRCH'
          }
        }
        if (active) throw new Error('desktop project: another profile operation is active')
        unlinkSync(lockPath)
        descriptor = openSync(lockPath, 'wx', 0o600)
      } else {
        throw error
      }
    }
    try {
      writeSync(descriptor, `${String(process.pid)}\n`)
      fsyncSync(descriptor)
      return await operation()
    } finally {
      closeSync(descriptor)
      unlinkSync(lockPath)
    }
  }
}

/** Create build-only project metadata for materializing the signed runtime. */
export function createRuntimeProjectMetadata(projectDir: string, release: DesktopRelease): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const packageSet = verifyDesktopCorePackageSet(projectDir, release.version)
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: desktopCorePackageOverrides(packageSet),
    dsh: { profile: { bundles: resolveProductBundles() } },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(
    join(projectDir, 'pnpm-workspace.yaml'),
    workspaceFile(desktopCorePackageOverrides(packageSet)),
    { mode: 0o600 },
  )
}

/**
 * Create metadata for the unpackaged development project that links the current workspace.
 * @param projectDir - Disposable development profile directory.
 * @param release - Release identity shared by the linked CLI package and Electron shell.
 */
export function createDevelopmentProjectMetadata(projectDir: string, release: DesktopRelease): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: {
      [DSH_PACKAGE]: release.version,
      [DESKTOP_HOST_PACKAGE]: release.version,
    },
    dsh: { profile: { bundles: resolveProductBundles() } },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(join(projectDir, 'pnpm-workspace.yaml'), workspaceFile(), { mode: 0o600 })
}

/** Initialize the desktop profile, retain its private bundle, backfill new product extras once, and mark it Desktop-managed. */
export function createPluginProfile(projectDir: string): void {
  const extras = resolveDesktopExtraBundles()
  const productBundles = resolveProductBundles(extras)
  initProfile(projectDir, productBundles)
  const manifest = readProfileManifest('dsh', projectDir)
  let bundles = manifest.dsh?.profile?.bundles ?? []
  let changed = false
  if (!bundles.includes(DESKTOP_HOST_PACKAGE)) {
    const hostIndex = bundles.findLastIndex(name => WEB_PROFILE.bundles.includes(name)) + 1
    bundles = [...bundles.slice(0, hostIndex), DESKTOP_HOST_PACKAGE, ...bundles.slice(hostIndex)]
    changed = true
  }
  const marker = readProductBundlesMarker(projectDir)
  const provided = new Set(marker ?? [])
  const missing = extras.filter(name => !provided.has(name) && !bundles.includes(name))
  if (missing.length > 0) {
    bundles = insertProductExtras(bundles, missing, productBundles)
    changed = true
  }
  if (changed) writeProfileBundles(projectDir, manifest, bundles)
  if (marker === undefined || extras.some(name => !provided.has(name))) {
    writeProductBundlesMarker(projectDir, [...new Set([...(marker ?? []), ...extras])])
  }
  ensureDesktopManagedProfileMark(projectDir)
}
