/** Resolve the Desktop auto-update channel and its Tencent COS destination. */

import { valid } from 'semver'

/** Environment variable that selects the Desktop update deployment. */
export const DESKTOP_AUTO_UPDATE_ENV = 'DSH_DESKTOP_AUTO_UPDATE_ENV'

const DEFAULT_PROD_ORIGIN = 'https://download.deepseek.com'
const DEFAULT_KEY_PREFIX = 'dsh-desk'
const KEY_PREFIX_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u

/**
 * Resolve the channel embedded in the installer; omitted local settings default to stable.
 * @param {NodeJS.ProcessEnv} env Packaging or upload settings.
 * @returns {'nightly' | 'stable' | 'develop'} Validated channel.
 */
export function resolveDesktopUpdateChannel(env) {
  const channel = env.DSH_DESKTOP_UPDATE_CHANNEL || 'stable'
  if (channel !== 'nightly' && channel !== 'stable' && channel !== 'develop') throw new Error('desktop auto-update: invalid update channel')
  return channel
}

const UPDATE_ENVIRONMENTS = {
  test: {
    originEnvName: 'DOWNLOAD_TEST_ORIGIN',
    defaultOrigin: undefined,
    keyPrefixEnvName: 'DOWNLOAD_KEY_PREFIX_TEST',
    bucketEnvName: 'DOWNLOAD_TEST_COS_BUCKET',
    secretIdEnvName: 'DOWNLOAD_TEST_COS_SECRET_ID',
    secretKeyEnvName: 'DOWNLOAD_TEST_COS_SECRET_KEY',
  },
  production: {
    originEnvName: 'DOWNLOAD_PROD_ORIGIN',
    defaultOrigin: DEFAULT_PROD_ORIGIN,
    keyPrefixEnvName: 'DOWNLOAD_KEY_PREFIX_PROD',
    bucketEnvName: 'DOWNLOAD_PROD_COS_BUCKET',
    secretIdEnvName: 'DOWNLOAD_PROD_COS_SECRET_ID',
    secretKeyEnvName: 'DOWNLOAD_PROD_COS_SECRET_KEY',
  },
}

const UPDATE_TARGETS = new Set(['mac-arm64', 'mac-x64', 'win-x64', 'win-arm64', 'linux-x64'])

/**
 * Name the fixed installer object shared by uploading and cache refresh.
 * @param {'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64'} target Supported Desktop target.
 * @returns {string} Fixed download filename.
 */
export function desktopLatestInstallerFilename(target) {
  if (!UPDATE_TARGETS.has(target)) throw new Error(`desktop upload: unsupported target ${target}`)
  if (target === 'linux-x64') return 'dsh-latest-linux-x64.AppImage'
  const [os, arch] = target.split('-')
  const windows = os === 'win'
  return `dsh-latest-${windows ? 'windows' : 'macos'}-${arch}.${windows ? 'exe' : 'dmg'}`
}

/**
 * Resolve the production website installer URL shared by approval, upload and purge.
 * @param {'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64'} target Supported Desktop target.
 * @param {string} origin Publication origin; omitted keeps the official production origin.
 * @returns {string} Fixed production download URL.
 */
export function desktopWebsiteInstallerUrl(target, origin = UPDATE_ENVIRONMENTS.production.defaultOrigin) {
  return `${origin}/desktop/${desktopLatestInstallerFilename(target)}`
}

/**
 * Resolve the update deployment, defaulting local release work to test.
 * @param {NodeJS.ProcessEnv} env - Packaging or upload environment.
 * @returns {'test' | 'production'} Validated deployment name.
 */
export function resolveDesktopAutoUpdateEnvironment(env) {
  const value = env[DESKTOP_AUTO_UPDATE_ENV]?.trim() || 'test'
  if (value !== 'test' && value !== 'production') {
    throw new Error(`desktop auto-update: ${DESKTOP_AUTO_UPDATE_ENV} must be "test" or "production"`)
  }
  return value
}

/**
 * Resolve one supported platform and architecture to its update directory.
 * @param {NodeJS.Platform} platform - Target Node.js platform.
 * @param {string} arch - Target Node.js architecture.
 * @returns {'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64'} Update target directory.
 */
export function resolveDesktopAutoUpdateTarget(platform, arch) {
  const os = platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : platform
  const target = `${os}-${arch}`
  if (!UPDATE_TARGETS.has(target)) {
    throw new Error(`desktop auto-update: unsupported target ${target}`)
  }
  return target
}

/**
 * Return the local completion record filename for one packaged target.
 * @param {'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64'} target - Supported release target.
 * @returns {string} Filename stored beside electron-builder artifacts.
 */
export function desktopBuildRecordFilename(target) {
  if (!UPDATE_TARGETS.has(target)) {
    throw new Error(`desktop auto-update: unsupported target ${target}`)
  }
  return `${target}-release.json`
}

/**
 * Return the electron-builder channel metadata filename for an application version.
 * @param {string} version - Desktop semantic version.
 * @param {NodeJS.Platform} platform - Target platform.
 * @param {'nightly' | 'stable' | 'develop'} channel - Selected channel; omitted means stable.
 * @returns {string} Channel metadata filename emitted for the target.
 */
export function desktopUpdateMetadataFilename(version, platform, channel = 'stable') {
  if (valid(version) === null) {
    throw new Error(`desktop auto-update: invalid Desktop version ${JSON.stringify(version)}`)
  }
  if (platform !== 'darwin' && platform !== 'win32' && platform !== 'linux') {
    throw new Error(`desktop auto-update: unsupported metadata platform ${platform}`)
  }
  resolveDesktopUpdateChannel({ DSH_DESKTOP_UPDATE_CHANNEL: channel })
  return `${channel}${{ darwin: '-mac', linux: '-linux', win32: '' }[platform]}.yml`
}

/**
 * Read one required release setting without accepting whitespace-only values.
 * @param {NodeJS.ProcessEnv} env - Packaging or upload environment.
 * @param {string} name - Environment variable to read.
 * @returns {string} Trimmed setting.
 */
export function requiredEnvironmentValue(env, name) {
  const value = env[name]?.trim()
  if (value === undefined || value === '') {
    throw new Error(`desktop auto-update: ${name} must be set to a non-empty value`)
  }
  return value
}

/**
 * Normalize an HTTPS origin and reject paths or credentials.
 * @param {string} value - Candidate origin.
 * @param {string} name - Environment variable used in diagnostics.
 * @returns {string} Normalized HTTPS origin without a trailing slash.
 */
function httpsOrigin(value, name) {
  let parsed
  try {
    parsed = new URL(value)
  }
  catch {
    throw new Error(`desktop auto-update: ${name} must be an absolute HTTPS origin`)
  }
  if (parsed.protocol !== 'https:'
    || parsed.username !== ''
    || parsed.password !== ''
    || parsed.pathname !== '/'
    || parsed.search !== ''
    || parsed.hash !== '') {
    throw new Error(`desktop auto-update: ${name} must be an absolute HTTPS origin without a path, credentials, query, or fragment`)
  }
  return parsed.origin
}

/**
 * Resolve a feed-key prefix token. Unset keeps the official `dsh-desk` directory.
 * @param {NodeJS.ProcessEnv} env - Packaging or upload environment.
 * @param {string} name - Environment variable to read.
 * @returns {string} Single path segment used before `/feeds` and `/bin`.
 */
function keyPrefixToken(env, name) {
  const value = env[name]?.trim()
  if (value === undefined || value === '') return DEFAULT_KEY_PREFIX
  if (!KEY_PREFIX_PATTERN.test(value)) {
    throw new Error(`desktop auto-update: ${name} must be a single path segment`)
  }
  return value
}

/**
 * Resolve the public updater URL and object prefixes for one release target.
 * Unset `DOWNLOAD_PROD_ORIGIN` / `DOWNLOAD_KEY_PREFIX_*` keep the official DeepSeek
 * feed. Test `DOWNLOAD_TEST_RELEASE_ID` may be empty, in which case the path has
 * no release-id segment; a missing (unset) value still fails like the official build.
 * @param {NodeJS.ProcessEnv} env - Packaging or upload environment.
 * @param {NodeJS.Platform} platform - Target Node.js platform.
 * @param {string} arch - Target Node.js architecture.
 * @returns {{ environment: 'test' | 'production', channel: 'nightly' | 'stable' | 'develop', target: 'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64', origin: string, publicUrl: string, keyPrefix: string, binaryKeyPrefix: string }} Resolved updater configuration.
 * @throws {Error} When the selected origin is not HTTPS, a set release ID is not 32 hex, or a prefix is invalid.
 */
export function resolveDesktopAutoUpdateConfig(env, platform, arch) {
  const channel = resolveDesktopUpdateChannel(env)
  const environment = resolveDesktopAutoUpdateEnvironment(env)
  const target = resolveDesktopAutoUpdateTarget(platform, arch)
  const deployment = UPDATE_ENVIRONMENTS[environment]
  const { originEnvName } = deployment
  if (originEnvName === undefined) throw new Error('desktop auto-update: selected deployment has no origin')
  const configuredOrigin = env[originEnvName]?.trim()
  const origin = configuredOrigin === undefined || configuredOrigin === ''
    ? deployment.defaultOrigin === undefined
      ? httpsOrigin(requiredEnvironmentValue(env, originEnvName), originEnvName)
      : httpsOrigin(deployment.defaultOrigin, originEnvName)
    : httpsOrigin(configuredOrigin, originEnvName)
  let releasePrefix = keyPrefixToken(env, deployment.keyPrefixEnvName)
  if (environment === 'test') {
    if (env.DOWNLOAD_TEST_RELEASE_ID === undefined) {
      throw new Error('desktop auto-update: DOWNLOAD_TEST_RELEASE_ID must be set')
    }
    const releaseId = env.DOWNLOAD_TEST_RELEASE_ID.trim()
    if (releaseId !== '') {
      if (!/^[a-f0-9]{32}$/u.test(releaseId)) {
        throw new Error('desktop auto-update: DOWNLOAD_TEST_RELEASE_ID must contain 32 lowercase hexadecimal characters')
      }
      releasePrefix += `/${releaseId}`
    }
  }
  const keyPrefix = `${releasePrefix}/feeds/${target}`
  return {
    environment,
    channel,
    target,
    origin,
    keyPrefix,
    binaryKeyPrefix: `${releasePrefix}/bin/${target}${channel === 'nightly' ? '' : `/${channel}`}`,
    publicUrl: `${origin}/${keyPrefix}/`,
  }
}

/**
 * Resolve the public updater URL and private COS destination for one upload target.
 * @param {NodeJS.ProcessEnv} env - Upload environment.
 * @param {NodeJS.Platform} platform - Target Node.js platform.
 * @param {string} arch - Target Node.js architecture.
 * @returns {{ environment: 'test' | 'production', channel: 'nightly' | 'stable' | 'develop', target: 'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64', origin: string, publicUrl: string, keyPrefix: string, binaryKeyPrefix: string, bucket: string, secretIdEnvName: string, secretKeyEnvName: string }} Resolved upload configuration.
 * @throws {Error} When the selected deployment lacks a bucket or valid updater configuration.
 */
export function resolveDesktopUploadConfig(env, platform, arch) {
  const update = resolveDesktopAutoUpdateConfig(env, platform, arch)
  const deployment = UPDATE_ENVIRONMENTS[update.environment]
  return {
    ...update,
    bucket: requiredEnvironmentValue(env, deployment.bucketEnvName),
    secretIdEnvName: deployment.secretIdEnvName,
    secretKeyEnvName: deployment.secretKeyEnvName,
  }
}
