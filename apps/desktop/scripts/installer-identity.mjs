/** Product identity rendered into the native Windows installer helper and NSIS uninstaller. */

/** Official product name used when no branded packaging identity is configured. */
export const DEFAULT_INSTALLER_PRODUCT_NAME = 'DeepSeek Harness'

/** Official report filename prefix used when no branded packaging identity is configured. */
export const DEFAULT_INSTALLER_REPORT_SLUG = 'DeepSeek-Harness'

/**
 * Derive the filesystem-safe report prefix from a product display name.
 * @param {string} productName - Installer product display name.
 * @returns {string} Prefix used for uninstall report filenames.
 */
export function resolveInstallerReportSlug(productName) {
  const slug = productName.trim().replace(/\s+/gu, '-').replace(/[\\/:*?"<>|\u0000-\u001f]+/gu, '-')
  if (slug === '' || slug === '.' || slug === '..') {
    throw new Error('installer identity: product name must produce a file-name report prefix')
  }
  return slug
}

/** @param {string} value - Wide string literal content. @returns {string} ASCII-only C++ wide literal. */
function wideLiteral(value) {
  let result = 'L"'
  for (const character of value) {
    const code = character.codePointAt(0)
    if (character === '\\') result += '\\\\'
    else if (character === '"') result += '\\"'
    else if (code >= 0x20 && code <= 0x7e) result += character
    else if (code <= 0xffff) result += `\\u${code.toString(16).padStart(4, '0')}`
    else {
      const offset = code - 0x10000
      result += `\\u${(0xd800 + (offset >> 10)).toString(16).padStart(4, '0')}`
      result += `\\u${(0xdc00 + (offset & 0x3ff)).toString(16).padStart(4, '0')}`
    }
  }
  return `${result}"`
}

/** @param {string} value - NSIS string literal content. @returns {string} Escaped NSIS text. */
function nsisLiteral(value) {
  return value.replace(/\$|"|\r|\n/gu, character => ({ '$': '$$', '"': '$\\"', '\r': '$\\r', '\n': '$\\n' })[character])
}

/**
 * Render the generated C++ header compiled into window-frame.dll.
 * @param {string} productName - Installer product display name.
 * @returns {string} ASCII-only header defining product name and report prefix macros.
 */
export function renderInstallerIdentityHeader(productName) {
  return [
    '// Generated installer product identity; do not edit.',
    '#pragma once',
    `#define DSH_INSTALLER_PRODUCT_NAME_W ${wideLiteral(productName)}`,
    `#define DSH_INSTALLER_REPORT_SLUG_W ${wideLiteral(resolveInstallerReportSlug(productName))}`,
    '',
  ].join('\n')
}

/**
 * Render the generated NSIS include consumed by installer.nsh and uninstall.nsh.
 * @param {string} productName - Installer product display name.
 * @returns {string} NSIS source defining product name and report prefix constants.
 */
export function renderInstallerIdentityNsh(productName) {
  return [
    '; Generated installer product identity; do not edit.',
    `!define DSH_INSTALLER_PRODUCT_NAME "${nsisLiteral(productName)}"`,
    `!define DSH_INSTALLER_REPORT_SLUG "${nsisLiteral(resolveInstallerReportSlug(productName))}"`,
    '',
  ].join('\n')
}
