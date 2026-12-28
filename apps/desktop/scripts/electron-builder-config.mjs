import { readInstallerLocales, renderInstallerStrings } from './installer-locales.mjs'
import { renderInstallerIdentityHeader, renderInstallerIdentityNsh } from './installer-identity.mjs'
import { officePackageDirectories } from '../../../scripts/libreoffice-packages.mjs'
import { sharedTextureAddonNames, verifySharedTextureAddons } from './verify-shared-texture.mjs'
import { X509Certificate } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  resolveDesktopAppId,
  resolveMacOSNotarizationEnvironment,
  resolveMacOSSigningEnvironment,
} from './desktop-release-environment.mjs'
import { notarizeMacOSDiskImageArtifact } from './notarize-macos-disk-images.mjs'
import { verifyMacOSDiskImageSignature, verifyMacOSSignatureAfterSign } from './verify-macos-signature.mjs'
import {
  createWindowsTokenSigner,
  installWindowsNsisBootstrapSigner,
  resolveWindowsUpdatePublisher,
  scrubWindowsSigningEnvironment,
} from './windows-sign.mjs'
import {
  resolveDesktopAutoUpdateConfig,
  resolveDesktopUpdateChannel,
} from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'
import { resolveDesktopBuildCommit } from './desktop-build-commit.mjs'
import { resolveDesktopBuildVersion, resolveDesktopProductVersion } from './desktop-build-version.mjs'
import { resolveDesktopPolicyEnvironment } from './desktop-policy-environment.mjs'
import { desktopArtifactOutput, desktopTargetBuildPaths, desktopTargetPlatform, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { installWindowsDirectoryInstaller } from './windows-directory-installer.mjs'
import { preserveWindowsRuntimeSignature, signWindowsCode } from './windows-runtime-signature.mjs'
import { prepareWindowsAsarUnpack, verifyWindowsAsarUnpack } from './windows-asar-unpack.mjs'
import { recordPackagingEvent } from './packaging-run.mjs'
import {
  resolveMacOSAppUpdateFeed,
  verifyMacOSAppUpdateConfig,
  writeMacOSAppUpdateConfig,
} from './macos-app-update-config.mjs'

const PRODUCT_APP_ID_ENV = 'DSH_DESKTOP_PRODUCT_APP_ID'
const PACKAGE_NAME_ENV = 'DSH_DESKTOP_PACKAGE_NAME'
const PROFILE_NAME_ENV = 'DSH_DESKTOP_PROFILE_NAME'
const EXTRA_BUNDLES_ENV = 'DSH_DESKTOP_EXTRA_BUNDLES'
const PRODUCT_NAME_ENV = 'DSH_DESKTOP_PRODUCT_NAME'
const PROTOCOL_SCHEME_ENV = 'DSH_DESKTOP_PROTOCOL_SCHEME'
const ARTIFACT_PREFIX_ENV = 'DSH_DESKTOP_ARTIFACT_PREFIX'
const BRAND_RESOURCES_ENV = 'DSH_DESKTOP_BRAND_RESOURCES'
const IN_APP_AUTH_ENV = 'DSH_DESKTOP_IN_APP_AUTH'
const WELCOME_API_KEY_ENV = 'DSH_DESKTOP_WELCOME_API_KEY'
const DEFAULT_PRODUCT_NAME = 'DeepSeek Harness'
const DEFAULT_PROTOCOL_SCHEME = 'dsh'
const DEFAULT_ARTIFACT_PREFIX = 'deepseek-harness'
const ARTIFACT_PREFIX_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const PROTOCOL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*$/

function commaSeparatedNames(value) {
  if (value === undefined) return []
  const names = []
  const seen = new Set()
  for (const part of value.split(',')) {
    const name = part.trim()
    if (name === '' || seen.has(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}

function trimmed(env, name) {
  const value = env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

function parseInAppAuthMetadata(env) {
  const raw = trimmed(env, IN_APP_AUTH_ENV)
  if (raw === undefined) return undefined
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`desktop package: ${IN_APP_AUTH_ENV} must be JSON`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)
    || !Array.isArray(parsed.origins) || parsed.origins.length === 0
    || typeof parsed.callbackPrefix !== 'string' || typeof parsed.forwardPath !== 'string') {
    throw new Error(`desktop package: ${IN_APP_AUTH_ENV} must include origins, callbackPrefix, and forwardPath`)
  }
  return {
    origins: parsed.origins.map((item) => {
      if (typeof item !== 'string') {
        throw new Error(`desktop package: ${IN_APP_AUTH_ENV} origins must be https origins`)
      }
      return item.trim()
    }),
    callbackPrefix: parsed.callbackPrefix.trim(),
    forwardPath: parsed.forwardPath.trim(),
  }
}

function resolveProductName(env) {
  return trimmed(env, PRODUCT_NAME_ENV) ?? DEFAULT_PRODUCT_NAME
}

function resolveProtocolScheme(env) {
  const value = trimmed(env, PROTOCOL_SCHEME_ENV)
  if (value === undefined) return DEFAULT_PROTOCOL_SCHEME
  if (!PROTOCOL_SCHEME_PATTERN.test(value)) {
    throw new Error(`desktop package: ${PROTOCOL_SCHEME_ENV} must be a lowercase URI scheme`)
  }
  return value
}

function resolveArtifactPrefix(env) {
  const value = trimmed(env, ARTIFACT_PREFIX_ENV)
  if (value === undefined) return DEFAULT_ARTIFACT_PREFIX
  if (!ARTIFACT_PREFIX_PATTERN.test(value)) {
    throw new Error(`desktop package: ${ARTIFACT_PREFIX_ENV} must be a file-name token`)
  }
  return value
}

function resourcePath(env, official, name) {
  const brand = trimmed(env, BRAND_RESOURCES_ENV)
  return brand === undefined
    ? fileURLToPath(new URL(`../resources/${official}`, import.meta.url))
    : join(brand, name)
}

/**
 * Create electron-builder configuration from one release environment.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {NodeJS.Platform} hostPlatform - Build-host platform used when no explicit target is present.
 * @param {string} hostArch - Build-host architecture used when no explicit target is present.
 * @param {string | undefined} preparedRuntime - Optional isolated dsh runtime directory; omitted uses the target tree.
 * @returns {object} electron-builder configuration.
 */
export function createElectronBuilderConfig(
  env = process.env,
  hostPlatform = process.platform,
  hostArch = process.arch,
  preparedRuntime = undefined,
) {
  const productAppId = env[PRODUCT_APP_ID_ENV]?.trim()
  const appId = resolveDesktopAppId(productAppId === undefined || productAppId === ''
    ? env
    : { ...env, DSH_DESKTOP_APP_ID: productAppId })
  const target = resolveDesktopBuildTarget(env, hostPlatform, hostArch)
  const { platform: resolvedPlatform, arch: resolvedArch } = desktopTargetPlatform(target)
  if (env.DSH_DESKTOP_UNSIGNED !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_UNSIGNED)) {
    throw new Error('desktop package: DSH_DESKTOP_UNSIGNED must be 0 or 1')
  }
  if (env.DSH_DESKTOP_UNSIGNED_UPDATES !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_UNSIGNED_UPDATES)) {
    throw new Error('desktop package: DSH_DESKTOP_UNSIGNED_UPDATES must be 0 or 1')
  }
  const unsigned = env.DSH_DESKTOP_UNSIGNED === '1'
  const unsignedUpdates = env.DSH_DESKTOP_UNSIGNED_UPDATES === '1'
  if (unsignedUpdates && !unsigned) {
    throw new Error('desktop package: DSH_DESKTOP_UNSIGNED_UPDATES=1 is mutually exclusive with signed builds')
  }
  if (unsignedUpdates && resolvedPlatform !== 'win32') {
    throw new Error('desktop package: unsigned updates require Windows')
  }
  const skipNotarization = env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION === '1'
  if (env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION)) {
    throw new Error('desktop package: DSH_DESKTOP_MACOS_SKIP_NOTARIZATION must be 0 or 1')
  }
  if (skipNotarization && (unsigned || resolvedPlatform !== 'darwin')) throw new Error('Skipping notarization requires a signed macOS build')
  const packagesMacOS = resolvedPlatform === 'darwin'
  const packagesWindows = resolvedPlatform === 'win32'
  const policy = !packagesWindows && unsigned ? undefined : resolveDesktopPolicyEnvironment(env)
  if (resolvedPlatform === 'win32') installWindowsDirectoryInstaller()
  const macOSSigning = packagesMacOS && !unsigned ? resolveMacOSSigningEnvironment(env) : undefined
  if (packagesMacOS && !unsigned && !skipNotarization) resolveMacOSNotarizationEnvironment(env)
  const buildPaths = desktopTargetBuildPaths(target, env)
  const output = desktopArtifactOutput(buildPaths, { unsigned, skipNotarization })
  let primaryRuntimeDestination
  let dshDestination
  let windowsCode = []
  const receiverBase = `lib/native/${resolvedPlatform}-${resolvedArch}/frame-forwarding`
  const unpack = [`${receiverBase}.json`, '**/*.{node,dylib,dll,so,exe}', '**/*.so.*', '**/spawn-helper', '**/@deepseek-ai/node-addon-system-linux-x64/bin/landlock-run', '**/@vscode/ripgrep-*/bin/rg',
    `**/node_modules/@deepseek-ai/libreoffice-kit-${resolvedPlatform}-${resolvedArch}/**/*`,
    // LaunchServices needs the complete Computer Use application on disk for the selected architecture.
    '**/node_modules/@deepseek-ai/dsh-cua-macos/native/bin/**/*',
    // Windows starts the Computer Use helper from its publish directory, where the executable reads the
    // configuration files beside it from disk. ASAR entries are invisible to that process.
    '**/node_modules/@deepseek-ai/dsh-cua-windows/native/bin/**/*',
    // The animator reads the files its build leaves beside it from disk: the border shader on macOS, and its
    // configuration file on Windows.
    '**/node_modules/@deepseek-ai/dsh-cua-animations/native/bin/**/*']
  const windowsSigner = packagesWindows && !unsigned
    ? createWindowsTokenSigner({
        certificateFile: env.DSH_DESKTOP_WINDOWS_CER_FILE,
        signTool: env.DSH_DESKTOP_WINDOWS_SIGNTOOL,
        tokenPin: env.DSH_DESKTOP_WINDOWS_TOKEN_PIN,
        keyContainer: env.DSH_DESKTOP_WINDOWS_KEY_CONTAINER,
        preserveSignature: async path => {
          for (const [sourceRoot, destinationRoot] of [[join(buildPaths.runtime, 'primary-runtime'), primaryRuntimeDestination], [buildPaths.dsh, dshDestination]]) {
            if (destinationRoot !== undefined && await preserveWindowsRuntimeSignature(path, {
              sourceRoot, destinationRoot, runDirectory: env.DSH_DESKTOP_PACKAGING_RUN_DIR,
            })) return true
          }
          return false
        },
      })
    : undefined
  if (windowsSigner !== undefined) {
    installWindowsNsisBootstrapSigner({ sign: windowsSigner })
  }
  const keepUnsignedUpdater = unsigned && unsignedUpdates
  const update = unsigned && !keepUnsignedUpdater
    ? undefined
    : resolveDesktopAutoUpdateConfig(env, resolvedPlatform, resolvedArch)
  if (preparedRuntime !== undefined) buildPaths.dsh = preparedRuntime
  // electron-builder merges extraMetadata into the packaged manifest, so a build version here reaches
  // the artifact names, the update feed, and the installed app.getVersion() the updater compares against.
  const declaredVersion = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version
  const productVersion = resolveDesktopProductVersion(env, declaredVersion)
  const buildVersion = resolveDesktopBuildVersion(env, productVersion)
  const packaged = resolveDesktopBuildCommit(env)
  const packageName = env[PACKAGE_NAME_ENV]?.trim()
  const profileName = env[PROFILE_NAME_ENV]?.trim()
  const extraBundles = commaSeparatedNames(env[EXTRA_BUNDLES_ENV])
  const productName = resolveProductName(env)
  const protocolScheme = resolveProtocolScheme(env)
  const artifactPrefix = resolveArtifactPrefix(env)
  const iconMacos = resourcePath(env, 'icon-macos.png', 'icon-macos.png')
  const iconWindows = resourcePath(env, 'icon-windows.png', 'icon-windows.png')
  const trayWindows = resourcePath(env, 'tray-windows.ico', 'tray-windows.ico')
  const brandResources = trimmed(env, BRAND_RESOURCES_ENV)
  const welcomeBrand = brandResources === undefined ? undefined : join(brandResources, 'welcome-brand.svg')
  const rendererFiles = welcomeBrand === undefined
    ? ['renderer/**/*']
    : [
      { from: 'renderer', to: 'renderer', filter: ['**/*', '!assets/welcome-brand.svg'] },
      // `files` FileSet `from` is a directory; mapping a single file path is ignored.
      { from: dirname(welcomeBrand), to: 'renderer/assets', filter: [basename(welcomeBrand)] },
    ]
  const installerSidebar = brandResources === undefined
    ? join(buildPaths.root, 'installer-ui', 'uninstaller-sidebar.bmp')
    : join(brandResources, 'uninstaller-sidebar.bmp')
  const inAppAuth = parseInAppAuthMetadata(env)
  const welcomeApiKey = trimmed(env, WELCOME_API_KEY_ENV)
  return {
    appId,
    protocols: [{ name: productName, schemes: [protocolScheme] }],
    extraMetadata: {
      dshDesktopAppId: appId,
      dshDesktopUpdateChannel: update?.channel ?? resolveDesktopUpdateChannel(env),
      ...(policy === undefined ? {} : { dshMandatoryUpdatePolicy: policy }),
      ...buildVersion === declaredVersion ? {} : { version: buildVersion },
      ...packageName === undefined || packageName === '' ? {} : { name: packageName },
      ...profileName === undefined || profileName === '' || profileName === 'desktop'
        ? {}
        : { dshDesktopProfileName: profileName },
      ...extraBundles.length === 0 ? {} : { dshDesktopExtraBundles: extraBundles },
      ...productName === DEFAULT_PRODUCT_NAME ? {} : { dshDesktopProductName: productName },
      ...protocolScheme === DEFAULT_PROTOCOL_SCHEME ? {} : { dshDesktopProtocolScheme: protocolScheme },
      ...inAppAuth === undefined ? {} : { dshDesktopInAppAuth: inAppAuth },
      ...welcomeApiKey === undefined ? {} : { dshDesktopWelcomeApiKey: welcomeApiKey },
      ...packaged === undefined ? {} : { dshBuildCommit: packaged.commit, dshBuildDirty: packaged.dirty },
    },
    productName,
    // The default copyright uses author.name; this line names the product instead.
    copyright: `Copyright © ${new Date().getFullYear()} \${productName}`,
    // Unsigned builds carry their own suffix so a shared file can never pass for a release artifact;
    // the explicit updater switch removes it so the feed name matches the signed release form.
    artifactName: `${artifactPrefix}-\${version}-\${os}-\${arch}${keepUnsignedUpdater ? '' : output.suffix}.\${ext}`,
    directories: { output: output.directory },
    asar: true,
    electronDist: buildPaths.electron,
    electronFuses: { runAsNode: true },
    beforeBuild: async () => {
      if (resolvedPlatform !== 'win32') return true
      const installerOutput = join(buildPaths.root, 'installer-ui')
      // Native UI compiles the product identity header; NSIS consumes the matching defines for uninstall reports.
      await mkdir(installerOutput, { recursive: true })
      await writeFile(join(installerOutput, 'installer-identity.generated.h'),
        renderInstallerIdentityHeader(productName), 'utf8')
      await writeFile(join(installerOutput, 'installer-identity.nsh'),
        renderInstallerIdentityNsh(productName), 'utf8')
      await promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        fileURLToPath(new URL('./prepare-windows-installer.ps1', import.meta.url)),
        '-OutputDirectory', installerOutput,
        ...brandResources === undefined ? [] : ['-BrandDirectory', brandResources]], {
        env: scrubWindowsSigningEnvironment(env), windowsHide: true,
      })
      await writeFile(join(installerOutput, 'strings.nsh'),
        renderInstallerStrings(readInstallerLocales(), productName), 'utf8')
      if (windowsSigner !== undefined) {
        await windowsSigner({ path: join(installerOutput, 'window-frame.dll'), hash: 'sha256', isNest: false })
      }
      // A falsy result tells electron-builder to omit its production node_modules collection.
      return true
    },
    files: [
      'lib/main.js',
      'lib/operation-report-worker.js',
      'lib/welcome/**/*',
      'lib/preload-app.cjs',
      'lib/preload-mandatory.cjs',
      'lib/preload-platform-account.cjs',
      'lib/preload-update-dialog.cjs',
      'lib/preload-welcome.cjs',
      ...sharedTextureAddonNames(resolvedPlatform).map(name => `lib/native/${resolvedPlatform}-${resolvedArch}/${name}.node`),
      ...(sharedTextureAddonNames(resolvedPlatform).includes('frame-forwarding') ? [`${receiverBase}.json`, `${receiverBase}.LICENSE`] : []),
      'native/shared-texture/win-delay-load.LICENSE',
      ...rendererFiles,
      'package.json',
      '!node_modules/**/*.{js,cjs,mjs,ts,cts,mts,css}.map',
      '!node_modules/**/*.tsbuildinfo',
      { from: buildPaths.dsh, to: 'dsh', filter: ['**/*'] },
      // electron-builder excludes a source directory's root node_modules.
      { from: join(buildPaths.dsh, 'node_modules'), to: 'dsh/node_modules', filter: ['**/*'] },
    ],
    asarUnpack: unpack,
    extraResources: [
      { from: buildPaths.runtime, to: 'runtime' },
      { from: iconWindows, to: 'icon.png' },
      // Windows tray bitmaps; macOS keeps the Dock and ships no menu bar icon.
      ...(packagesWindows ? [{ from: trayWindows, to: 'tray.ico' }] : []),
    ],
    mac: {
      icon: iconMacos,
      category: 'public.app-category.developer-tools',
      // macOS matches the application locale against this bundle, not Electron Framework resources.
      extendInfo: {
        CFBundleLocalizations: ['en', 'zh_CN', 'ja', 'es', 'fr', 'de', 'ru', 'pt'],
        NSMicrophoneUsageDescription: `${productName} uses your microphone to transcribe speech into message drafts.`,
      },
      // Ad-hoc signing keeps the modified Electron executable runnable without a Developer ID.
      identity: unsigned ? '-' : macOSSigning?.signingIdentity,
      forceCodeSigning: !unsigned,
      hardenedRuntime: true,
      entitlements: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      entitlementsInherit: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      // Prepared runtime files retain their signatures; PAK resources are sealed by their enclosing bundle.
      signIgnore: ['/Contents/Resources/app\\.asar\\.unpacked/dsh(?:/|$)', '/Contents/Resources/runtime/primary-runtime(?:/|$)', '\\.pak$'],
      notarize: !unsigned && !skipNotarization,
      target: unsigned ? ['dmg'] : ['dmg', 'zip'],
    },
    dmg: {
      format: 'ULMO',
      sign: !unsigned,
      writeUpdateInfo: false,
    },
    beforePack: async context => {
      await verifySharedTextureAddons(fileURLToPath(new URL('..', import.meta.url)), { platform: resolvedPlatform, arch: resolvedArch })
      const office = await officePackageDirectories(buildPaths.dsh, { platform: resolvedPlatform, arch: resolvedArch })
      const patterns = office.map(directory => `**/${relative(buildPaths.dsh, directory).split(sep).join('/')}/**/*`)
      const existing = context.packager.config.asarUnpack ?? []
      context.packager.config.asarUnpack = [...(typeof existing === 'string' ? [existing] : existing), ...patterns]
      if (packagesWindows) windowsCode = await prepareWindowsAsarUnpack(context, buildPaths.dsh)
      if (windowsSigner !== undefined) {
        primaryRuntimeDestination = join(context.appOutDir, 'resources', 'runtime', 'primary-runtime')
        dshDestination = join(context.appOutDir, 'resources', 'app.asar.unpacked', 'dsh')
      }
      if (policy === undefined) return
      const { resolveDesktopPolicyConfig } = await import('../lib/types/mandatory-update-policy.js')
      resolveDesktopPolicyConfig(policy)
    },
    afterPack: async context => {
      const { verifyDesktopRuntime } = await import('../lib/types/runtime-tree.js')
      const resourcesDir = context.packager.getResourcesDir(context.appOutDir)
      if (resolvedPlatform === 'darwin' && update !== undefined) {
        await writeMacOSAppUpdateConfig(resourcesDir, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          context.packager.appInfo.updaterCacheDirName)
      }
      await verifyDesktopRuntime(buildPaths.dsh, declaredVersion, { platform: resolvedPlatform, arch: resolvedArch })
      // Unsigned Windows builds skip electron-builder's afterSign hook.
      if (packagesWindows && unsigned) await verifyWindowsAsarUnpack(buildPaths.dsh, resourcesDir, windowsCode)
    },
    afterSign: async context => {
      if (windowsSigner !== undefined) {
        await signWindowsCode(context.appOutDir, {
          thumbprint: new X509Certificate(await readFile(env.DSH_DESKTOP_WINDOWS_CER_FILE)).fingerprint.replaceAll(':', ''),
          sign: windowsSigner,
          record: event => recordPackagingEvent(env.DSH_DESKTOP_PACKAGING_RUN_DIR, event),
        })
        await verifyWindowsAsarUnpack(buildPaths.dsh, context.packager.getResourcesDir(context.appOutDir), windowsCode)
      }
      if (context.electronPlatformName !== 'darwin' || unsigned) return
      const appPath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
      if (update !== undefined) {
        await verifyMacOSAppUpdateConfig(appPath, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          context.packager.appInfo.updaterCacheDirName)
      }
      verifyMacOSSignatureAfterSign(context, macOSSigning ?? resolveMacOSSigningEnvironment(env))
    },
    artifactBuildCompleted: artifact => {
      if (unsigned || !artifact.file.endsWith('.dmg')) return
      if (skipNotarization) {
        verifyMacOSDiskImageSignature(artifact.file, macOSSigning ?? resolveMacOSSigningEnvironment(env))
        return
      }
      return notarizeMacOSDiskImageArtifact(
        artifact,
        env,
        macOSSigning ?? resolveMacOSSigningEnvironment(env),
      )
    },
    win: {
      icon: iconWindows,
      forceCodeSigning: !unsigned,
      signtoolOptions: {
        sign: windowsSigner,
        publisherName: windowsSigner === undefined || keepUnsignedUpdater
          ? undefined
          : resolveWindowsUpdatePublisher(env.DSH_DESKTOP_WINDOWS_CER_FILE),
        signingHashAlgorithms: ['sha256'],
      },
      target: ['nsis'],
    },
    // The static AppImage runtime avoids libfuse2. Recheck first launch as a regular user after upgrades.
    ...(resolvedPlatform === 'linux' ? { toolsets: { appimage: '1.0.3' } } : {}),
    linux: {
      syncDesktopName: true,
      executableName: 'deepseek-harness',
      executableArgs: [],
      icon: fileURLToPath(new URL('../resources/icon-windows.png', import.meta.url)),
      category: 'Development',
      target: ['AppImage'],
    },
    nsis: {
      uninstallDisplayName: '${productName}',
      installerSidebar,
      uninstallerSidebar: installerSidebar,
      include: fileURLToPath(new URL('./installer.nsh', import.meta.url)),
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      allowToChangeInstallationDirectory: false,
      installerLanguages: readInstallerLocales().map(locale => locale.id),
      differentialPackage: true,
    },
    detectUpdateChannel: false,
    publish: update === undefined ? null : [{ provider: 'generic', url: update.publicUrl, channel: update.channel }],
  }
}
