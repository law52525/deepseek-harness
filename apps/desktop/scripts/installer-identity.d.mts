/** Official product name used when no branded packaging identity is configured. */
export const DEFAULT_INSTALLER_PRODUCT_NAME: string

/** Official report filename prefix used when no branded packaging identity is configured. */
export const DEFAULT_INSTALLER_REPORT_SLUG: string

/**
 * Derive the filesystem-safe report prefix from a product display name.
 * @param productName - Installer product display name.
 * @returns Prefix used for uninstall report filenames.
 */
export function resolveInstallerReportSlug(productName: string): string

/**
 * Render the generated C++ header compiled into window-frame.dll.
 * @param productName - Installer product display name.
 * @returns ASCII-only header defining product name and report prefix macros.
 */
export function renderInstallerIdentityHeader(productName: string): string

/**
 * Render the generated NSIS include consumed by installer.nsh and uninstall.nsh.
 * @param productName - Installer product display name.
 * @returns NSIS source defining product name and report prefix constants.
 */
export function renderInstallerIdentityNsh(productName: string): string
