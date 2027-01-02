import { readFileSync } from 'node:fs';

/**
 * Env var keys that may be injected from OpenBao KV v2 into `process.env`.
 * Restricting to an explicit allowlist prevents unexpected secret payloads
 * from overriding runtime variables like `NODE_OPTIONS` or `DATABASE_PATH`.
 */
export const ALLOWED_SECRET_KEYS = Object.freeze([
  'GEMINI_API_KEY',
  'GEMINI_FREE_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'GEMINI_MODEL_DECISION',
  'GEMINI_MODEL_SCRAMBLE',
  'GEMINI_MODEL_NARRATIVE',
  'GEMINI_FREE_MODEL',
  'OPENROUTER_FREE_MODEL',
  'GROQ_FREE_MODEL',
]);

function readCredential(inlineValue, filePath) {
  if (typeof inlineValue === 'string' && inlineValue.trim().length > 0) {
    return inlineValue.trim();
  }
  if (typeof filePath === 'string' && filePath.trim().length > 0) {
    return readFileSync(filePath.trim(), 'utf8').trim();
  }
  return '';
}

function normalizeAddr(addr) {
  return addr.trim().replace(/\/+$/, '');
}

function normalizePath(secretPath) {
  return secretPath.trim().replace(/^\/+/, '');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    const body = await response.json().catch(() => ({}));
    return { response, body };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Loads `agent-stage` LLM API keys from the shared OpenBao server (in memory only)
 * using AppRole authentication against a KV v2 secret path.
 *
 * When `OPENBAO_ADDR` is unset, this is a no-op so local dev, CI, and MockBrain-only
 * deployments start immediately. Secret values and tokens are never logged or written
 * to disk.
 *
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(message: string) => void} [options.logger]
 * @param {number} [options.maxAttempts]
 * @param {number} [options.retryDelayMs]
 * @param {number} [options.timeoutMs]
 * @returns {Promise<{ loaded: boolean; keys: string[]; reason?: string }>}
 */
export async function loadOpenBaoSecrets(options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const log = options.logger ?? ((msg) => console.log(msg));
  const maxAttempts = options.maxAttempts ?? 12;
  const retryDelayMs = options.retryDelayMs ?? 5000;
  const timeoutMs = options.timeoutMs ?? 5000;

  const rawAddr = env.OPENBAO_ADDR;
  if (!rawAddr || rawAddr.trim().length === 0) {
    return { loaded: false, keys: [], reason: 'disabled' };
  }

  const addr = normalizeAddr(rawAddr);
  const secretPath = normalizePath(
    env.OPENBAO_SECRET_PATH || 'secret/data/agent-stage',
  );
  const approleMount = normalizePath(env.OPENBAO_APPROLE_MOUNT || 'approle');

  let roleId = '';
  let secretId = '';
  try {
    roleId = readCredential(env.OPENBAO_ROLE_ID, env.OPENBAO_ROLE_ID_FILE);
    secretId = readCredential(env.OPENBAO_SECRET_ID, env.OPENBAO_SECRET_ID_FILE);
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? err.code : 'ERROR';
    log(`[openbao] Failed to read AppRole credential files (${code}); continuing without OpenBao secrets.`);
    return { loaded: false, keys: [], reason: 'missing_credential_file' };
  }

  if (!roleId || !secretId) {
    log('[openbao] OPENBAO_ADDR is set but AppRole role_id/secret_id are missing; continuing without OpenBao secrets.');
    return { loaded: false, keys: [], reason: 'missing_credentials' };
  }

  const loginUrl = `${addr}/v1/auth/${approleMount}/login`;
  const secretUrl = `${addr}/v1/${secretPath}`;

  let lastReason = 'unknown';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const login = await fetchJsonWithTimeout(
        fetchImpl,
        loginUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role_id: roleId, secret_id: secretId }),
        },
        timeoutMs,
      );

      if (login.response.status === 503) {
        lastReason = 'sealed';
        throw new Error('OpenBao is sealed (HTTP 503)');
      }
      if (!login.response.ok) {
        lastReason = `login_http_${login.response.status}`;
        // 4xx (other than 503) is usually a bad role_id/secret_id or policy — don't stall boot.
        if (login.response.status >= 400 && login.response.status < 500) {
          log(`[openbao] AppRole login rejected (HTTP ${login.response.status}); continuing without OpenBao secrets.`);
          return { loaded: false, keys: [], reason: lastReason };
        }
        throw new Error(`OpenBao login failed (HTTP ${login.response.status})`);
      }

      const clientToken = login.body?.auth?.client_token;
      if (typeof clientToken !== 'string' || clientToken.length === 0) {
        log('[openbao] AppRole login response missing client_token; continuing without OpenBao secrets.');
        return { loaded: false, keys: [], reason: 'missing_token' };
      }

      const secret = await fetchJsonWithTimeout(
        fetchImpl,
        secretUrl,
        {
          method: 'GET',
          headers: { 'X-Vault-Token': clientToken },
        },
        timeoutMs,
      );

      if (secret.response.status === 503) {
        lastReason = 'sealed';
        throw new Error('OpenBao is sealed (HTTP 503)');
      }
      if (!secret.response.ok) {
        lastReason = `read_http_${secret.response.status}`;
        if (secret.response.status >= 400 && secret.response.status < 500) {
          log(`[openbao] Secret read rejected (HTTP ${secret.response.status}) for ${secretPath}; continuing without OpenBao secrets.`);
          return { loaded: false, keys: [], reason: lastReason };
        }
        throw new Error(`OpenBao secret read failed (HTTP ${secret.response.status})`);
      }

      // KV v2 wraps key-values under `.data.data`; tolerate KV v1 `.data` as well.
      const data = secret.body?.data?.data ?? secret.body?.data;
      if (!data || typeof data !== 'object') {
        log(`[openbao] Secret payload empty at ${secretPath}; continuing without OpenBao secrets.`);
        return { loaded: false, keys: [], reason: 'empty_secret' };
      }

      const loadedKeys = [];
      for (const key of ALLOWED_SECRET_KEYS) {
        const value = data[key];
        if (typeof value === 'string' && value.trim().length > 0) {
          const existing = env[key];
          if (!existing || existing.trim().length === 0) {
            env[key] = value.trim();
            loadedKeys.push(key);
          }
        }
      }

      log(
        `[openbao] Loaded ${loadedKeys.length} secret(s) from ${secretPath}: ${
          loadedKeys.length > 0 ? loadedKeys.join(', ') : '(none)'
        }.`,
      );
      return { loaded: true, keys: loadedKeys };
    } catch (err) {
      if (lastReason === 'unknown') {
        lastReason = err && typeof err === 'object' && 'name' in err && err.name === 'AbortError'
          ? 'timeout'
          : 'unreachable';
      }
      if (attempt < maxAttempts) {
        log(`[openbao] Attempt ${attempt}/${maxAttempts} failed (${lastReason}); retrying in ${retryDelayMs}ms...`);
        await sleep(retryDelayMs);
        lastReason = 'unknown';
      }
    }
  }

  log(`[openbao] Could not load secrets after ${maxAttempts} attempt(s) (${lastReason}); starting in fallback/MockBrain mode.`);
  return { loaded: false, keys: [], reason: lastReason };
}
