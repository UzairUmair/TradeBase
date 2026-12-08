export type AuthStage = 'firebase_init' | 'google_provider' | 'firebase_result' | 'firebase_token' | 'canonical_identity' | 'supabase_session' | 'memberships' | 'local_workspace' | 'navigation';
export type AuthIssue = 'invalidCredentials' | 'networkFailure' | 'googleCancelled' | 'popupBlocked' | 'providerUnavailable' | 'accountSetupFailed' | 'businessLoadFailed' | 'workspaceFailed' | 'rateLimited' | 'operationFailed';
export class AuthFlowError extends Error {
  constructor(public issue: AuthIssue, public stage: AuthStage, public diagnosticCode: string, public status?: number) {
    super(issue);
  }
}
type Diagnostic = { stage: AuthStage; state: 'started' | 'succeeded' | 'failed'; code?: string; status?: number };
const diagnostics: Diagnostic[] = [];
/** Deliberately excludes URLs, user identifiers, provider messages and credentials. */
export function authDiagnostic(event: Diagnostic) {
  diagnostics.push(event);
  if (diagnostics.length > 60) diagnostics.shift();
  if (typeof window !== 'undefined') Object.assign(window, { __tradebaseAuthDiagnostics: diagnostics });
}
export function authIssue(error: unknown): AuthIssue {
  if (error instanceof AuthFlowError) return error.issue;
  const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
  return status === 0 ? 'networkFailure' : status === 429 ? 'rateLimited' : [400, 401, 403, 422].includes(Number(status)) ? 'invalidCredentials' : 'operationFailed';
}
