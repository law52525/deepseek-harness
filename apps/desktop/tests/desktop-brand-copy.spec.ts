import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveDesktopLocale } from '../src/locale.ts'
import { readInstallerLocales, renderInstallerStrings } from '../scripts/installer-locales.mjs'
import { renderInstallerIdentityHeader, renderInstallerIdentityNsh, resolveInstallerReportSlug } from '../scripts/installer-identity.mjs'
import { desktopApplicationMenuTopLevelLabel, resolveDesktopProductName } from '../src/product-config.ts'

const PRODUCT = 'Wandox Work'
const env = { DSH_DESKTOP_PRODUCT_NAME: PRODUCT }

describe('D-19 branded menu / about / quit copy', () => {
  it('renders the application menu labels from the product name', () => {
    const zh = resolveDesktopLocale('zh', env).messages
    const en = resolveDesktopLocale('en', env).messages
    expect(en.aboutMenu).toBe('About Wandox Work')
    expect(en.hideApplication).toBe('Hide Wandox Work')
    expect(en.quitApplication).toBe('Quit Wandox Work')
    expect(zh.aboutMenu).toBe('关于 Wandox Work')
    expect(zh.hideApplication).toBe('隐藏 Wandox Work')
    expect(zh.quitApplication).toBe('退出 Wandox Work')
  })

  it('renders the about panel applicationName and Windows about dialog copy', () => {
    expect(resolveDesktopProductName(env)).toBe('Wandox Work')
    const zh = resolveDesktopLocale('zh', env).messages
    const en = resolveDesktopLocale('en', env).messages
    expect(en.aboutProduct).toBe('Wandox Work')
    expect(zh.aboutProduct).toBe('Wandox Work')
    expect(en.aboutMenu).toBe('About Wandox Work')
    expect(zh.aboutMenu).toBe('关于 Wandox Work')
    expect(en.aboutVersion.replace('{version}', '3.0.0')).toBe('Version V3.0.0')
    expect(zh.aboutVersion.replace('{version}', '3.0.0')).toBe('版本 V3.0.0')
  })

  it('uses the product display name as the Darwin application-menu top-level label', () => {
    expect(desktopApplicationMenuTopLevelLabel('darwin', resolveDesktopProductName({}), 'Application'))
      .toBe('DeepSeek Harness')
    expect(desktopApplicationMenuTopLevelLabel('linux', resolveDesktopProductName(env), 'Application'))
      .toBe('Application')
    expect(desktopApplicationMenuTopLevelLabel('darwin', resolveDesktopProductName(env), 'Application'))
      .toBe('Wandox Work')
  })

  it('keeps official product branding out of the shebang command-manager bundle sources', () => {
    for (const file of ['linux-command.ts', 'command-installation.ts', 'command-manager-entry.ts']) {
      const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
      expect(source, file).not.toMatch(/DeepSeek Harness|DeepSeek/u)
    }
  })

  it('renders the quit confirmation title and body', () => {
    const zh = resolveDesktopLocale('zh', env).messages
    const en = resolveDesktopLocale('en', env).messages
    expect(en.quitTitle).toBe('Quit Wandox Work?')
    expect(zh.quitTitle).toBe('退出 Wandox Work？')
    expect(en.aboutProduct).toBe('Wandox Work')
    expect(zh.aboutProduct).toBe('Wandox Work')
    expect(en.quitActiveAndScheduledTasks).toBe(
      'Running tasks will be interrupted, and scheduled tasks will not run while the app is closed.',
    )
    expect(zh.quitActiveAndScheduledTasks).toBe(
      '当前正在运行的任务将会中断，且应用关闭期间，定时任务不会运行',
    )
  })
})

describe('D-19 branded Windows installer native identity', () => {
  it('renders branded identity files and installer strings without official product names', () => {
    const header = renderInstallerIdentityHeader(PRODUCT)
    const nsh = renderInstallerIdentityNsh(PRODUCT)
    const strings = renderInstallerStrings(readInstallerLocales(), PRODUCT)
    expect(resolveInstallerReportSlug(PRODUCT)).toBe('Wandox-Work')
    expect(header).toContain('DSH_INSTALLER_PRODUCT_NAME_W L"Wandox Work"')
    expect(header).toContain('DSH_INSTALLER_REPORT_SLUG_W L"Wandox-Work"')
    expect(nsh).toContain('!define DSH_INSTALLER_PRODUCT_NAME "Wandox Work"')
    expect(nsh).toContain('!define DSH_INSTALLER_REPORT_SLUG "Wandox-Work"')
    expect(strings).toContain('Wandox Work')
    for (const content of [header, nsh, strings]) {
      expect(content).not.toMatch(/DeepSeek Harness|DeepSeek-Harness/u)
    }
  })

  it('keeps official defaults in rendered installer strings and identity files', () => {
    const header = renderInstallerIdentityHeader('DeepSeek Harness')
    const nsh = renderInstallerIdentityNsh('DeepSeek Harness')
    const strings = renderInstallerStrings(readInstallerLocales())
    expect(header).toContain('DSH_INSTALLER_PRODUCT_NAME_W L"DeepSeek Harness"')
    expect(nsh).toContain('!define DSH_INSTALLER_REPORT_SLUG "DeepSeek-Harness"')
    expect(strings).toContain('DeepSeek Harness')
  })

  it('escapes non-ASCII product names as ASCII wide literals', () => {
    const header = renderInstallerIdentityHeader('文心 Work')
    expect(/^[\x20-\x7e\n\r]*$/u.test(header)).toBe(true)
    expect(header).toContain('\\u6587\\u5fc3')
  })

  it('keeps official product literals out of the native installer runtime sources', () => {
    for (const file of ['installer/restart-banner.h', 'installer/restart-status.h', 'installer/extract-report.h',
      'installer/uninstall-report.h', 'installer/uninstall.nsh', 'scripts/installer.nsh', 'scripts/restart-banner.nsh']) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
      expect(source, file).not.toMatch(/DeepSeek Harness|DeepSeek-Harness/u)
    }
  })
})
