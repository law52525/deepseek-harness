/** Installed release version in General Settings for Web and Desktop. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './CurrentVersionRow.module.css'

/**
 * Format the product version with one leading `v`, keeping a `v`/`V` the product already carries.
 * @param value - injected product version, possibly blank.
 * @returns the product label, or undefined when no product version was injected.
 */
function productVersionLabel(value: string | undefined): string | undefined {
  const product = value?.trim()
  if (product === undefined || product === '') return undefined
  return /^v/i.test(product) ? product : `v${product}`
}

/**
 * Render the version embedded by the client build; partial builds without metadata omit the row.
 * A product version supplied by the packaging pipeline is shown before the base version.
 * @param props - runtime share and localized copy.
 * @returns the current release label, or nothing when build metadata is absent.
 */
export function CurrentVersionRow({ t }: PropsRuntime<'settings.general.item'> & PropsLocale<'settings'>) {
  const version = process.env.DSH_CLIENT_VERSION
  if (version === undefined) return null
  const product = productVersionLabel(process.env.DSH_PRODUCT_VERSION)
  const label = product === undefined ? version : `${product} (${version})`
  return <div className={css.row}>{t('general.currentVersion', { version: label })}</div>
}
