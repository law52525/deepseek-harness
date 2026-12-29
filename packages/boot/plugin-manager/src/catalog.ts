/** Which bundles Plugins lists, and the English display fields shared by model-facing bundle catalogs. */
import { CONNECTOR_BUNDLES, DESKTOP_ONLY_BUNDLES, HIDDEN_BUNDLES } from '@deepseek-ai/dsh-official-bundles'
import type { BundleInfo } from './types.ts'

/**
 * Whether Plugins lists a bundle, so a person can open its details and switch it on or off there. The Plugins page and
 * every catalog that sends a person to it use this one rule.
 * @param bundle - The listing fields the rule reads. Plugins passes a bundle whose rows run without the profile
 * selecting it, for example through `cordis.patch.yml`, as `enabled`.
 * @param desktop - Whether the page is shown in the Desktop app, which alone lists the Desktop-only bundles.
 * @returns Whether the bundle has an entry in Plugins. A hidden bundle never has one; a bundle that is not listed by
 * default has one while the profile selects or installs it.
 */
export function listedInPlugins(
  bundle: Pick<BundleInfo, 'name' | 'official' | 'listedByDefault' | 'availability' | 'enabled' | 'installed' | 'error'>,
  desktop: boolean,
): boolean {
  if (HIDDEN_BUNDLES.has(bundle.name) || (!desktop && DESKTOP_ONLY_BUNDLES.has(bundle.name))) return false
  if (bundle.listedByDefault === false && !bundle.enabled && !bundle.installed) return false
  // A connector carried by the installation is readable and selected without a profile dependency; list it so Plugins
  // opens its bundle detail instead of the connector's install preview.
  if (bundle.availability !== 'missing' && CONNECTOR_BUNDLES.some(name => name === bundle.name)) return true
  return bundle.official || bundle.installed || bundle.error !== undefined
}

/**
 * Project the English catalog entry used by on-demand recommendation skills.
 * @param bundle - A bundle reported by the plugin manager.
 * @returns Its name, English display text or manifest fallbacks, and current selection.
 */
export function bundleCatalogEntry(bundle: BundleInfo): { name: string; title: string; description: string; enabled: boolean } {
  const title = bundle.meta?.title ?? bundle.name
  const description = bundle.meta?.description ?? bundle.description ?? ''
  return {
    name: bundle.name,
    title: typeof title === 'string' ? title : title.en,
    description: typeof description === 'string' ? description : description.en,
    enabled: bundle.enabled,
  }
}
