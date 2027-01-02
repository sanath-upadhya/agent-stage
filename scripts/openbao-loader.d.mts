export const ALLOWED_SECRET_KEYS: readonly string[];

export interface LoadOpenBaoOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: (message: string) => void;
  maxAttempts?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
}

export interface LoadOpenBaoResult {
  loaded: boolean;
  keys: string[];
  reason?: string;
}

export function loadOpenBaoSecrets(
  options?: LoadOpenBaoOptions,
): Promise<LoadOpenBaoResult>;
