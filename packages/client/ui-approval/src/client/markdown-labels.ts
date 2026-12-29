/** Localized Markdown chrome for approval reasons. */
import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ApprovalComposerProps } from './contract/slots.ts'

/**
 * Build the complete Markdown chrome copy for one locale revision.
 * @param t - Approval locale seat; the common vocabulary supplies the code and footnote labels.
 * @returns Labels for code fences and footnotes.
 */
export function approvalMarkdownLabels(t: ApprovalComposerProps['t']): MarkdownLabels {
  return {
    code: {
      copyLabel: t('copy'),
      copiedLabel: t('copied'),
      toolbarLabels: {
        codeLabel: t('codeBlock.title'),
        wrapLabel: t('codeBlock.wrap'),
        unwrapLabel: t('codeBlock.unwrap'),
      },
    },
    footnotes: t('markdown.footnotes'),
  }
}
