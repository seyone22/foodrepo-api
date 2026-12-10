import * as crypto from "crypto";

export interface AuthCodeEntry {
  code: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  codeChallenge?: string;
  codeChallengeMethod?: string;
  expiresAt: number;
}

declare global {
  var __mcpOAuthCodes: Map<string, AuthCodeEntry> | undefined;
  var __mcpOAuthClients: Map<string, string[]> | undefined;
}

const codeStore = global.__mcpOAuthCodes || new Map<string, AuthCodeEntry>();
const clientRedirectStore =
  global.__mcpOAuthClients || new Map<string, string[]>();
if (process.env.NODE_ENV !== "production") {
  global.__mcpOAuthCodes = codeStore;
  global.__mcpOAuthClients = clientRedirectStore;
}

export function registerClientRedirectUris(
  clientId: string,
  redirectUris: string[],
): void {
  const cleaned = (Array.isArray(redirectUris) ? redirectUris : [])
    .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
    .map((u) => u.trim());
  if (cleaned.length > 0) {
    clientRedirectStore.set(clientId, cleaned);
  }
}

export function getRegisteredRedirectUris(clientId: string): string[] {
  return clientRedirectStore.get(clientId) || [];
}

export function createAuthorizationCode(params: {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  codeChallenge?: string;
  codeChallengeMethod?: string;
}): string {
  const code = `auth_${crypto.randomBytes(24).toString("hex")}`;
  const ttlMs = 5 * 60 * 1000; // 5 minutes

  codeStore.set(code, {
    code,
    clientId: params.clientId,
    redirectUri: params.redirectUri,
    scopes: params.scopes,
    codeChallenge: params.codeChallenge,
    codeChallengeMethod: params.codeChallengeMethod,
    expiresAt: Date.now() + ttlMs,
  });

  return code;
}

export function consumeAuthorizationCode(
  code: string,
  clientId?: string,
): AuthCodeEntry | null {
  const entry = codeStore.get(code);
  if (!entry) return null;

  codeStore.delete(code);

  if (Date.now() > entry.expiresAt) {
    return null;
  }

  if (clientId && entry.clientId && entry.clientId !== clientId) {
    return null;
  }

  return entry;
}
