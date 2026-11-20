/** Absolute paths verified for the packaged computer-use driver. */
export interface ComputerUsePackageVerification {
  readonly packageDir: string
  readonly platformDir: string
  readonly library: string
  readonly runtimeModule: string
}

/** Platform package that npm installs for a target. */
export function computerUsePlatformPackage(platform: string, arch: string): { name: string, library: string }

/** Directory that holds the unpacked dsh runtime inside a packaged app. */
export function computerUseUnpackedRoot(resourcesDir: string): string

/** Assert the unpacked `@trycua` tree is complete and the patched callers resolve into it. */
export function verifyComputerUsePackage(
  resourcesDir: string,
  target: { platform: string, arch: string },
): ComputerUsePackageVerification

/** Electron executable of a packaged app. */
export function packagedElectronExecutable(appPath: string): string

/** Load the driver inside the packaged Electron (`ELECTRON_RUN_AS_NODE`) and list its tools. */
export function runComputerUseImportCheck(
  appPath: string,
  options?: { resourcesDir?: string, timeoutMs?: number },
): { tools: number, names: string, output: string }

/** The three entrypoints that each resolve the same native library. */
export const COMPUTER_USE_CALLER_URL_FILES: string[]

/** D-30 patch: packaged callers must resolve the unpacked copy of the platform package. */
export const COMPUTER_USE_CALLER_URL_PATCH: string

export const COMPUTER_USE_PACKAGE: string
