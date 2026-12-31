import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { resolveCompactSpec, resolveConfig, resolveTargetPolicy } from '../../../compaction/compaction-basic/src/config.ts'
import type { BasicCompactionConfig } from '../../../compaction/compaction-basic/src/types.ts'

interface PluginRow {
  id?: string
  config?: unknown
}

interface PresetRow {
  id?: string
  config?: { plugins?: PluginRow[] }
}

describe('web-app presets early compaction for wandox/deepseek-flash', () => {
  for (const preset of ['standard', 'ptc', 'chat', 'minimal', 'cordis']) {
    it(`${preset} keeps the 0.7 pressure threshold`, () => {
      const rows = loadOverlayPatches(
        'dsh-web-app',
        fileURLToPath(new URL(`../presets/${preset}.patch.yml`, import.meta.url)),
      ).flatMap(patch => patch.insert ?? []) as PresetRow[]
      const presetRow = rows.find(row => row.id?.startsWith('preset-'))
      const compaction = presetRow?.config?.plugins?.find(plugin => plugin.id === 'compaction')
      const basic = (compaction?.config as PluginRow[] | undefined)
        ?.find(plugin => plugin.id === 'compaction-basic')
      expect(basic?.config).toEqual({
        modelPolicies: [{ provider: 'wandox', model: 'deepseek-flash', thresholdRatio: 0.7 }],
      })
    })
  }

  it('resolves 700000 for deepseek-flash and leaves other models at the default 900000', () => {
    const rows = loadOverlayPatches(
      'dsh-web-app',
      fileURLToPath(new URL('../presets/standard.patch.yml', import.meta.url)),
    ).flatMap(patch => patch.insert ?? []) as PresetRow[]
    const presetRow = rows.find(row => row.id?.startsWith('preset-'))
    const compaction = presetRow?.config?.plugins?.find(plugin => plugin.id === 'compaction')
    const basic = (compaction?.config as PluginRow[] | undefined)
      ?.find(plugin => plugin.id === 'compaction-basic')
    const config = resolveConfig(basic?.config as BasicCompactionConfig)
    const target = resolveTargetPolicy(config, { provider: 'wandox', model: 'deepseek-flash' })
    expect(resolveCompactSpec(target, 1_000_000, 256_000)).toMatchObject({
      thresholdTokens: 700_000,
      maxTokens: 65_536,
      minSummaryTokens: 16_384,
    })
    const other = resolveTargetPolicy(config, { provider: 'wandox', model: 'WandoxWork1.0' })
    expect(resolveCompactSpec(other, 1_000_000, 256_000).thresholdTokens).toBe(900_000)
  })
})
