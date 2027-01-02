import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadOpenBaoSecrets } from '../../scripts/openbao-loader.mjs';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'agent-stage-openbao-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('loadOpenBaoSecrets', () => {
  it('is a no-op when OPENBAO_ADDR is unset', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const env: Record<string, string | undefined> = {};

    const result = await loadOpenBaoSecrets({ env, fetchImpl, logger: () => {} });

    expect(result).toEqual({ loaded: false, keys: [], reason: 'disabled' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('logs in via AppRole from files, injects only allowlisted keys, and never logs secret values', async () => {
    const dir = makeTempDir();
    const roleIdPath = path.join(dir, 'role-id');
    const secretIdPath = path.join(dir, 'secret-id');
    writeFileSync(roleIdPath, 'test-role-id\n');
    writeFileSync(secretIdPath, 'test-secret-id\n');

    const logs: string[] = [];
    const env: Record<string, string | undefined> = {
      OPENBAO_ADDR: 'http://openbao:8200/',
      OPENBAO_ROLE_ID_FILE: roleIdPath,
      OPENBAO_SECRET_ID_FILE: secretIdPath,
      GEMINI_FREE_API_KEY: 'already-set-key',
    };

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const target = String(url);
      if (target.endsWith('/v1/auth/approle/login')) {
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({
          role_id: 'test-role-id',
          secret_id: 'test-secret-id',
        });
        return new Response(
          JSON.stringify({ auth: { client_token: 'super-secret-bao-token' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (target.endsWith('/v1/secret/data/agent-stage')) {
        expect(new Headers(init?.headers).get('X-Vault-Token')).toBe(
          'super-secret-bao-token',
        );
        return new Response(
          JSON.stringify({
            data: {
              data: {
                GEMINI_API_KEY: 'gemini-paid-secret',
                GEMINI_FREE_API_KEY: 'should-not-override',
                OPENROUTER_API_KEY: 'openrouter-secret',
                GROQ_API_KEY: 'groq-secret',
                NODE_OPTIONS: '--evil',
                DATABASE_PATH: '/tmp/hijack.db',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const result = await loadOpenBaoSecrets({
      env,
      fetchImpl,
      logger: (m: string) => logs.push(m),
      maxAttempts: 1,
      retryDelayMs: 1,
    });

    expect(result.loaded).toBe(true);
    expect(result.keys).toEqual([
      'GEMINI_API_KEY',
      'OPENROUTER_API_KEY',
      'GROQ_API_KEY',
    ]);
    expect(env.GEMINI_API_KEY).toBe('gemini-paid-secret');
    expect(env.GEMINI_FREE_API_KEY).toBe('already-set-key');
    expect(env.OPENROUTER_API_KEY).toBe('openrouter-secret');
    expect(env.GROQ_API_KEY).toBe('groq-secret');
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.DATABASE_PATH).toBeUndefined();

    const joinedLogs = logs.join('\n');
    expect(joinedLogs).not.toContain('gemini-paid-secret');
    expect(joinedLogs).not.toContain('openrouter-secret');
    expect(joinedLogs).not.toContain('groq-secret');
    expect(joinedLogs).not.toContain('super-secret-bao-token');
    expect(joinedLogs).not.toContain('test-secret-id');
  });

  it('retries when OpenBao is temporarily sealed (HTTP 503) and succeeds once unsealed', async () => {
    let loginCalls = 0;
    const env: Record<string, string | undefined> = {
      OPENBAO_ADDR: 'http://openbao:8200',
      OPENBAO_ROLE_ID: 'role',
      OPENBAO_SECRET_ID: 'secret',
    };

    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      if (String(url).endsWith('/v1/auth/approle/login')) {
        loginCalls += 1;
        if (loginCalls === 1) {
          return new Response(JSON.stringify({ errors: ['Vault is sealed'] }), {
            status: 503,
          });
        }
        return new Response(
          JSON.stringify({ auth: { client_token: 'tok' } }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ data: { data: { GEMINI_API_KEY: 'key-after-unseal' } } }),
        { status: 200 },
      );
    });

    const result = await loadOpenBaoSecrets({
      env,
      fetchImpl,
      logger: () => {},
      maxAttempts: 3,
      retryDelayMs: 1,
    });

    expect(result.loaded).toBe(true);
    expect(loginCalls).toBe(2);
    expect(env.GEMINI_API_KEY).toBe('key-after-unseal');
  });

  it('fails open to MockBrain mode on 403 without stalling', async () => {
    const env: Record<string, string | undefined> = {
      OPENBAO_ADDR: 'http://openbao:8200',
      OPENBAO_ROLE_ID: 'bad-role',
      OPENBAO_SECRET_ID: 'bad-secret',
    };

    const fetchImpl = vi.fn<typeof fetch>(async () => {
      return new Response(JSON.stringify({ errors: ['permission denied'] }), {
        status: 403,
      });
    });

    const result = await loadOpenBaoSecrets({
      env,
      fetchImpl,
      logger: () => {},
      maxAttempts: 5,
      retryDelayMs: 1,
    });

    expect(result).toEqual({
      loaded: false,
      keys: [],
      reason: 'login_http_403',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('returns missing_credential_file when file path does not exist', async () => {
    const env: Record<string, string | undefined> = {
      OPENBAO_ADDR: 'http://openbao:8200',
      OPENBAO_ROLE_ID_FILE: '/nonexistent/role-id',
      OPENBAO_SECRET_ID_FILE: '/nonexistent/secret-id',
    };

    const fetchImpl = vi.fn<typeof fetch>();
    const result = await loadOpenBaoSecrets({
      env,
      fetchImpl,
      logger: () => {},
    });

    expect(result.loaded).toBe(false);
    expect(result.reason).toBe('missing_credential_file');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
