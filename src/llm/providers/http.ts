import { RouterError } from '../types';

export type FetchImpl = typeof fetch;

export function resolveNonEmpty(value: string | undefined): string {
  return value ? value.trim() : '';
}

export function resolveApiKey(
  explicit: string | undefined,
  envVarName: string,
): string {
  if (explicit !== undefined) {
    return resolveNonEmpty(explicit);
  }
  return resolveNonEmpty(process.env[envVarName]);
}

/**
 * Parses an HTTP `Retry-After` header value (delta-seconds or HTTP-date)
 * into a non-negative millisecond duration.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  // Delta-seconds format (e.g. "2" or "1.5")
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.round(seconds * 1000);
    }
  }

  // HTTP-date format (e.g. "Fri, 01 Jan 2027 16:05:00 GMT")
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }

  return undefined;
}

function redactSecret(text: string, secret: string): string {
  if (!secret) {
    return text;
  }
  return text.split(secret).join('[REDACTED]');
}

async function readSafeErrorSnippet(
  response: Response,
  secret: string,
): Promise<string> {
  try {
    const raw = await response.text();
    const cleaned = redactSecret(raw.trim(), secret).replace(/\s+/g, ' ');
    return cleaned.length > 240 ? `${cleaned.slice(0, 240)}...` : cleaned;
  } catch {
    return '';
  }
}

export async function responseToRouterError(
  providerLabel: string,
  response: Response,
  secret: string,
  nowMs?: number,
): Promise<RouterError> {
  const status = response.status;
  const snippet = await readSafeErrorSnippet(response, secret);
  const detail = snippet ? `: ${snippet}` : '';
  const baseMessage = `${providerLabel} request failed with HTTP ${status}${detail}`;

  if (status === 429) {
    const retryAfterMs = parseRetryAfterMs(
      response.headers.get('retry-after'),
      nowMs,
    );
    return new RouterError(baseMessage, 'rate_limit', {
      statusCode: status,
      retryAfterMs,
    });
  }

  if (status === 401 || status === 403) {
    return new RouterError(baseMessage, 'auth', { statusCode: status });
  }

  if (status === 408) {
    return new RouterError(baseMessage, 'timeout', { statusCode: status });
  }

  if (status >= 500 && status <= 599) {
    return new RouterError(baseMessage, 'server_error', { statusCode: status });
  }

  return new RouterError(baseMessage, 'unknown', { statusCode: status });
}

export function normalizeTransportError(
  providerLabel: string,
  err: unknown,
  secret: string,
): RouterError {
  if (err instanceof RouterError) {
    return err;
  }

  if (err instanceof Error) {
    const safeMessage = redactSecret(err.message, secret);
    if (err.name === 'AbortError' || err.name === 'TimeoutError') {
      return new RouterError(
        safeMessage || `${providerLabel} request timed out`,
        'timeout',
        { cause: err },
      );
    }
    return new RouterError(
      safeMessage || `${providerLabel} network error`,
      'unknown',
      { cause: err },
    );
  }

  const safeString = redactSecret(String(err), secret);
  return new RouterError(
    safeString || `${providerLabel} unknown error`,
    'unknown',
    { cause: err },
  );
}

export function resolveTokenCount(
  rawCount: unknown,
  fallbackCount: number,
): number {
  if (typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0) {
    return Math.round(rawCount);
  }
  return fallbackCount;
}
