import { SHIPPED_LOCALE_IDS } from '../../../scripts/shipped-locales.ts'
import { describe, expect, it } from 'vitest'
import { DEFAULT_DESKTOP_PRODUCT_NAME } from '../src/product-config.ts'
import { en, formatDesktopMessage, resolveDesktopLocale, resolveDesktopStartupLocale, ja, zh, es, fr, de, ru, pt } from '../src/locale.ts'

describe('desktop locale dictionaries', () => {
  it('uses the same concise Chinese configuration error in the toast and details', () => {
    for (const message of [zh.updateConfigurationRead, zh.updateConfigurationFormat, zh.updateConfigurationChannel]) {
      expect(message).toBe('配置文件异常，更新已暂停')
    }
  })

  it('ships baseline and Japanese keys and falls back for unsupported languages', () => {
    expect(Object.keys(zh)).toEqual(Object.keys(en))
    expect(Object.keys(ja)).toEqual(Object.keys(en))
    expect(resolveDesktopLocale('JA-jp').id).toBe('ja')
    expect(Object.keys(resolveDesktopLocale('JA-jp').messages)).toEqual(Object.keys(ja))
    expect(resolveDesktopLocale('zh-Hans-CN').messages.aboutProduct).toBe(DEFAULT_DESKTOP_PRODUCT_NAME)
    expect(Object.keys(resolveDesktopLocale('zh-Hans-CN').messages)).toEqual(Object.keys(zh))
    expect(resolveDesktopLocale('en-US').messages.aboutProduct).toBe(DEFAULT_DESKTOP_PRODUCT_NAME)
    expect(Object.keys(resolveDesktopLocale('en-US').messages)).toEqual(Object.keys(en))
    expect(resolveDesktopLocale('it-IT').messages.aboutProduct).toBe(DEFAULT_DESKTOP_PRODUCT_NAME)
  })

  it.each([
    ['es', 'es-MX', es], ['fr', 'fr-CA', fr], ['de', 'de-DE', de],
    ['ru', 'ru-RU', ru], ['pt', 'pt-BR', pt],
  ] as const)('resolves %s, preserves placeholders, and honors saved preferences', (id, tag, messages) => {
    expect(resolveDesktopLocale(tag.toUpperCase()).id).toBe(id)
    expect(Object.keys(resolveDesktopLocale(tag.toUpperCase()).messages)).toEqual(Object.keys(messages))
    expect(resolveDesktopStartupLocale(id, ['zh-CN']).id).toBe(id)
    expect(resolveDesktopStartupLocale(null, ['it-IT', tag, 'en-US']).id).toBe(id)
    expect(Object.keys(messages)).toEqual(Object.keys(en))
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      const placeholders = (text: string): string[] => (text.match(/\{\w+\}/gu) ?? []).sort()
      expect(placeholders(messages[key]), key).toEqual(placeholders(en[key]))
    }
  })

  it.each(SHIPPED_LOCALE_IDS)('resolves every shipped language %s without fallback', (id) => {
    expect(resolveDesktopLocale(id).id).toBe(id === 'zh' ? 'zh-CN' : id)
    expect(resolveDesktopStartupLocale(null, [id]).id).toBe(id === 'zh' ? 'zh-CN' : id)
  })

  it('substitutes the configured product name and drops official-model copy in every language', () => {
    const env = { DSH_DESKTOP_PRODUCT_NAME: 'Wandox Work' }
    for (const locale of ['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt']) {
      const branded = resolveDesktopLocale(locale, env).messages
      expect(branded.aboutProduct, locale).toBe('Wandox Work')
      for (const key of ['aboutMenu', 'hideApplication', 'quitApplication', 'openApplication', 'quitTitle',
        'startupFailed', 'welcomeTitle', 'welcomeBrand', 'welcomeTaglineBrand', 'updateTitle'] as const) {
        expect(branded[key], `${locale}.${key}`).toContain('Wandox Work')
      }
      expect(branded.welcomeKeyDescription, locale).not.toContain('DeepSeek')
      expect(branded.welcomeKeyDescription, locale).not.toContain('Harness')
    }
    expect(resolveDesktopLocale('en', env).messages.welcomeKeyDescription).toBe('Configure official models to start using the app')
    expect(resolveDesktopLocale('zh', env).messages.aboutMenu).toBe('关于 Wandox Work')
    expect(resolveDesktopLocale('zh', env).messages.quitTitle).toBe('退出 Wandox Work？')
  })

  it('formats named values without consuming unknown placeholders', () => {
    expect(formatDesktopMessage('{name}@{version} {missing}', { name: 'plugin', version: '1.2.3' }))
      .toBe('plugin@1.2.3 {missing}')
  })

  it('prefers an explicit supported choice, then the first supported system language', () => {
    expect(resolveDesktopStartupLocale('zh', ['en-US']).id).toBe('zh-CN')
    expect(resolveDesktopStartupLocale('EN', ['zh-CN']).id).toBe('en')
    expect(resolveDesktopStartupLocale(null, ['ja-JP', 'zh-Hant', 'en-US']).id).toBe('ja')
    expect(resolveDesktopStartupLocale(null, ['en-US', 'zh-CN']).id).toBe('en')
    expect(resolveDesktopStartupLocale(null, ['ja-JP']).id).toBe('ja')
    expect(resolveDesktopStartupLocale(null, []).id).toBe('en')
    expect(resolveDesktopStartupLocale('ja', ['zh-CN']).id).toBe('ja')
  })

})
