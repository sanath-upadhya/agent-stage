# `agent-stage` VPS Deployment Runbook

Deploy `agent-stage` as a single standalone Next.js + SQLite (WAL) container bound strictly to **`127.0.0.1:3700`**, sized for a **1 vCPU / 1–2 GB RAM VPS** alongside [`server-edge`](../server-edge).

---

## 1. Environment Variables

Create `/opt/agent-stage/.env` from [`.env.example`](./.env.example) (never commit `.env` to git):

```env
DATABASE_PATH=/data/agent-stage.db

# Optional LLM provider keys (leave blank to run in MockBrain-only offline mode)
GEMINI_API_KEY=
GEMINI_FREE_API_KEY=
OPENROUTER_API_KEY=
GROQ_API_KEY=

# LLM budget guardrails (USD)
LLM_SEASON_BUDGET_USD=0.40
LLM_GLOBAL_BUDGET_USD=9.00
```

- **MockBrain-only mode:** If all provider keys are left blank, the router falls back cleanly to the deterministic local `MockBrain` with zero external API spend.
- **Budget guardrails:** `LLM_SEASON_BUDGET_USD=0.40` caps per-season spend and `LLM_GLOBAL_BUDGET_USD=9.00` keeps total paid usage safely under a `$10` credit cap.
- `DATABASE_PATH` is also pinned to `/data/agent-stage.db` in `docker-compose.prod.yml` so it matches the mounted volume.

---

## 2. VPS Directory Setup

The container runs as non-root user `nextjs` (`UID 1001`, `GID 1001`). Create the host directory and assign ownership before the first start:

```bash
sudo mkdir -p /opt/agent-stage/data
sudo chown -R 1001:1001 /opt/agent-stage/data
```

Clone the repo into `/opt/agent-stage` (or pull updates there) and copy `.env.example` to `.env`:

```bash
cd /opt/agent-stage
cp .env.example .env
# Edit .env with any desired API keys / budget overrides
```

---

## 3. Secrets via Shared OpenBao (`server-edge`)

In production, keep LLM API keys in the shared OpenBao container configured in [`server-edge/openbao/`](../server-edge/openbao/) (reachable on the external Docker network `openbao` as `http://openbao:8200`). `scripts/start-with-openbao.mjs` logs in with a dedicated read-only AppRole and injects keys **strictly into memory** before starting Next.js (it waits briefly for `openbao-unseal.timer` on boot, and fails open to `MockBrain` mode if OpenBao is unavailable).

Run once on the VPS (with your OpenBao admin/root token via an SSH tunnel or inside the container):

1. **Create policy & AppRole for `agent-stage` (read-only access to `secret/data/agent-stage`):**
   ```bash
   export BAO_ADDR=http://127.0.0.1:8200
   export BAO_TOKEN='<your-openbao-token>'

   bao policy write agent-stage-read - <<'EOF'
   path "secret/data/agent-stage" {
     capabilities = ["read"]
   }
   EOF

   bao write auth/approle/role/agent-stage \
     token_policies="agent-stage-read" \
     token_ttl=1h \
     token_max_ttl=4h \
     secret_id_ttl=0
   ```
   *(If `approle` or KV v2 `secret/` isn't enabled yet, run `bao auth enable approle` / `bao secrets enable -path=secret kv-v2` first.)*

2. **Store your LLM API keys in OpenBao:**
   ```bash
   bao kv put secret/agent-stage \
     GEMINI_API_KEY='<gemini-paid-key>' \
     GEMINI_FREE_API_KEY='<gemini-free-key>' \
     OPENROUTER_API_KEY='<openrouter-key>' \
     GROQ_API_KEY='<groq-key>'
   ```
   Leave any key out if you don't have it yet; the router automatically skips missing providers.

3. **Save AppRole credentials outside the repo (owned by container UID `1001:1001`):**
   ```bash
   sudo install -d -m 700 -o 1001 -g 1001 /etc/agent-stage/openbao
   bao read -field=role_id auth/approle/role/agent-stage/role-id | sudo tee /etc/agent-stage/openbao/role-id >/dev/null
   bao write -f -field=secret_id auth/approle/role/agent-stage/secret-id | sudo tee /etc/agent-stage/openbao/secret-id >/dev/null
   sudo chown 1001:1001 /etc/agent-stage/openbao/role-id /etc/agent-stage/openbao/secret-id
   sudo chmod 600 /etc/agent-stage/openbao/role-id /etc/agent-stage/openbao/secret-id
   ```

4. **Keep `.env` free of API keys** (leave the key lines blank — only `DATABASE_PATH` and budget caps stay in `.env`).

---

## 4. Build & Run

With shared OpenBao (recommended):

```bash
cd /opt/agent-stage
docker compose -f docker-compose.prod.yml -f docker-compose.openbao.yml up -d --build
```

Without OpenBao (`.env` / `MockBrain`-only):

```bash
cd /opt/agent-stage
docker compose -f docker-compose.prod.yml up -d --build
```

Port mapping is **`127.0.0.1:3700:3000`** (never `0.0.0.0`, because Docker published ports bypass `ufw`). `3700` is the next free port after `server-edge`'s `3000 / 3200 / 3300 / 3400 / 3500 / 3600`.

Resource caps configured in `docker-compose.prod.yml`:
- `mem_limit: 512m` (`deploy.resources.limits.memory: 512m`)
- `NODE_OPTIONS=--max-old-space-size=384`
- Log rotation: `json-file`, `max-size: 10m`, `max-file: 3`

---

## 5. Health & Persistence Verification

1. **Health endpoint:**
   ```bash
   curl -fsS http://127.0.0.1:3700/api/health
   # Expected: {"status":"ok","service":"agent-stage","db":"ok"}
   ```
2. **SQLite WAL files:**
   ```bash
   ls -la /opt/agent-stage/data/
   # Expect agent-stage.db (and agent-stage.db-wal / agent-stage.db-shm while active)
   ```
3. **Persistence across restarts:**
   ```bash
   docker compose -f docker-compose.prod.yml restart agent-stage
   curl -fsS http://127.0.0.1:3700/api/seasons
   ```
4. **Memory check (should stay well under 512 MB):**
   ```bash
   docker stats --no-stream agent-stage
   ```

---

## 6. Public Ingress & Cloudflare Access

### Option 1 (Recommended): Cloudflare Tunnel (`cloudflared`) + Zero Trust Access

No changes to `server-edge` Caddy or `ufw`, and no direct origin port exposure.

1. In **Cloudflare Zero Trust → Networks → Tunnels**, create or reuse a tunnel on the VPS and add a **Public Hostname** route:
   - Hostname: `stage.sanathupadhya.com`
   - Service: `http://127.0.0.1:3700`
2. In **Cloudflare Zero Trust → Access → Applications**, create a **Self-hosted** application for `stage.sanathupadhya.com` with an **Allow** policy restricted to your email allowlist.
3. Verify `https://stage.sanathupadhya.com` prompts for Cloudflare Access auth, while `http://127.0.0.1:3700/api/health` remains loopback-only on the VPS.

### Option 2 (Optional): `server-edge` Caddy

If you prefer routing through `server-edge` instead of `cloudflared`, add `caddy/sites/stage.caddy` in the `server-edge` repository:

```caddy
# agent-stage (Compose project in /opt/agent-stage, published on 127.0.0.1:3700 only).
stage.sanathupadhya.com {
	header Strict-Transport-Security "max-age=31536000"
	import app_security_headers
	import app_rate_limits stage /api/health 200
	encode zstd gzip
	reverse_proxy 127.0.0.1:3700
}
```

> **Note on Cloudflare Proxied (orange-cloud) DNS:** Per `server-edge/caddy/sites/_rate-limits.caddy`, rate limits key on `{client_ip}` (which assumes DNS-only / grey-cloud). If you switch the record to Proxied (orange-cloud), configure `trusted_proxies static <Cloudflare IP ranges>` and `client_ip_headers CF-Connecting-IP` in Caddy's global `servers` block so rate limits apply per real visitor IP rather than sharing Cloudflare's edge IPs.

---

## 7. SQLite Backup & Rollback

### Online Backup (safe while WAL is active)

```bash
sqlite3 /opt/agent-stage/data/agent-stage.db \
  ".backup /opt/agent-stage/data/agent-stage-$(date +%F-%H%M).db"
```

### Rollback

```bash
cd /opt/agent-stage
git log --oneline -n 5
git checkout <previous-good-commit>
docker compose -f docker-compose.prod.yml up -d --build
```

To restore a backup, stop the container first, replace `/opt/agent-stage/data/agent-stage.db` (removing any stale `-wal` / `-shm` files), ensure ownership stays `1001:1001`, then start the container again:

```bash
docker compose -f docker-compose.prod.yml stop agent-stage
rm -f /opt/agent-stage/data/agent-stage.db-wal /opt/agent-stage/data/agent-stage.db-shm
cp /opt/agent-stage/data/agent-stage-YYYY-MM-DD-HHMM.db /opt/agent-stage/data/agent-stage.db
sudo chown 1001:1001 /opt/agent-stage/data/agent-stage.db
docker compose -f docker-compose.prod.yml start agent-stage
```
