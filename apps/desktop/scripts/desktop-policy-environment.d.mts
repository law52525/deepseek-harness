/** Required deployment-selected metadata for mandatory-update policy requests. */
export interface DesktopPolicyEnvironment {
  origin: string
  allowedPageOrigins: string[]
  allowedAuthOrigins?: string[]
  authentication: 'anonymous' | 'feishu-test'
  path: string
  [key: string]: unknown
}

/** Official policy request path when `DSH_DESKTOP_MANDATORY_UPDATE_PATH` is unset. */
export const DEFAULT_MANDATORY_UPDATE_PATH: '/api/v0/check_client_update'

/**
 * Resolve the policy request pathname.
 * @param environment File-owned release settings.
 * @returns Absolute pathname with no query or fragment.
 */
export function resolveDesktopMandatoryUpdatePath(environment: NodeJS.ProcessEnv): string

/**
 * Resolve policy settings before artifact preparation or signing.
 * @param environment File-owned release settings; only the selected origin is required.
 * @returns Policy metadata with deployment-selected origin and authentication.
 */
export function resolveDesktopPolicyEnvironment(environment: NodeJS.ProcessEnv): DesktopPolicyEnvironment
