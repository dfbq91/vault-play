export type AccessGateState =
  | "loading"
  | "needs_permission"
  | "denied"
  | "ready";

/**
 * Resolves VaultPlay's top-level access gate:
 * - If audio permission is granted OR the user picked at least one SAF folder -> "ready" (Library / Empty Library)
 * - If the user explicitly denied the system audio permission prompt -> "denied" (Permission Denied screen)
 * - Otherwise -> "needs_permission" (Music Access Permission onboarding screen)
 */
export function resolveAccessGateState(params: {
  permissionGranted: boolean;
  safFolderCount: number;
  permissionExplicitlyDenied: boolean;
}): Exclude<AccessGateState, "loading"> {
  if (params.permissionGranted || params.safFolderCount > 0) {
    return "ready";
  }
  if (params.permissionExplicitlyDenied) {
    return "denied";
  }
  return "needs_permission";
}
