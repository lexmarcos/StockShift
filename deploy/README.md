# Production deploy

The new StockShift runs at **https://app.usezirael.com.br** on the Hetzner VPS
(`46.224.142.154`), next to the old Spring StockShift (`stockshift.usezirael.com.br`,
deployed from `main` through `stockshift-infra`), which this deploy never touches.

## How it works

Every push to `new-stockshift` runs `.github/workflows/deploy.yml`:

1. **Build** (two parallel jobs) `deploy/api.Dockerfile` and `deploy/web.Dockerfile`
   with the repository root as context, and push them to GHCR as
   `ghcr.io/lexmarcos/stockshift-next-api:<sha>` and `…-web:<sha>`. Builds happen
   only on GitHub's runners (BuildKit cache in GitHub Actions' cache).
2. **Deploy** (environment `production`): validate the secrets and variables (a
   missing one fails with `missing secret NAME`), check both images exist, copy
   `compose.yaml`, `db-roles.sql` and `remote-deploy.sh` to
   `/opt/apps/stockshift-next`, write `.env.production` there (mode 600), and run
   `remote-deploy.sh`, which:
   - pulls the images with a throwaway Docker login (the job's `GITHUB_TOKEN`;
     the deploy user's own Docker config is left alone);
   - starts Postgres, runs `stockshift-server migrate` as the owner role, then
     `db-roles.sql` (the server's login role, idempotent);
   - `docker compose up -d --wait` for `api` and `web`, then checks
     `/health/ready` and the web root, directly and through the `web` network's
     aliases; on failure it prints `ps` and the logs and the job fails;
   - keeps the three newest images of each repository and removes older ones
     (only ours: no global prune, other stacks live on this host).
3. **Public check**: `https://app.usezirael.com.br/api/health/ready` and `/`.

The shared Caddy (`lexmarcos/vps-infra`, `/opt/proxy`) owns ports 80/443 and
routes `/api/*` to `stockshift-next-api:8081` (prefix stripped) and the rest to
`stockshift-next-web:8080`. The stack publishes no port.

## The stack (`compose.yaml`, project `stockshift-next`)

| Service    | What                                                                                   |
| ---------- | -------------------------------------------------------------------------------------- |
| `postgres` | `postgres:18`, volume `stockshift-next_pgdata`, internal network only. **No backup.**  |
| `migrate`  | one-shot (`profiles: tools`): `stockshift-server migrate` as `stockshift_owner`        |
| `db-roles` | one-shot (`profiles: tools`): `psql -f db-roles.sql` as `stockshift_owner`              |
| `api`      | `stockshift-server serve` as `stockshift_api`; alias `stockshift-next-api` on `web`     |
| `web`      | Caddy serving the PWA build (`web.Caddyfile`); alias `stockshift-next-web` on `web`     |

Database roles: `stockshift_owner` (superuser login, migrations only),
`stockshift_app` and `stockshift_auth` (NOLOGIN, created by migrations 0001 and
0002), `stockshift_api` (the server's login: no superuser, no BYPASSRLS, member
of `stockshift_app` only). See `db-roles.sql`.

The API runs with `COOKIE_SECURE=true`, `ALLOWED_ORIGINS=https://app.usezirael.com.br`,
`TRUST_X_FORWARDED_FOR=true` (Caddy sets the last entry to the visitor's IP),
`PHOTO_STORAGE=r2`. Payment links (InfinitePay) are off: no key.

## Secrets and variables (`lexmarcos/StockShift`, environment `production`)

| Name                                                     | Kind     | Notes                                                    |
| -------------------------------------------------------- | -------- | -------------------------------------------------------- |
| `VPS_HOST`, `VPS_USER`                                   | secret   | `deploy` user, member of `docker`                        |
| `VPS_SSH_KEY`, `VPS_SSH_KNOWN_HOSTS`                     | secret   | the shared deploy key; `ssh-keyscan` of the VPS          |
| `DB_OWNER_PASSWORD`, `DB_APP_PASSWORD`                   | secret   | generated (`openssl rand -hex 32`); letters/digits only  |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`               | secret   | R2 token, Object Read & Write on the bucket, VPS IP only |
| `OPENROUTER_API_KEY`                                     | secret   | photo reading                                            |
| `INFINITEPAY_API_KEY`                                    | secret   | optional; blank = payment links off                      |
| `APP_DOMAIN`                                             | variable | `app.usezirael.com.br`                                   |
| `R2_ACCOUNT_ID`, `R2_BUCKET`                             | variable | bucket `stockshift-photos`                               |
| `OPENROUTER_MODEL`, `OPENROUTER_REASONING_EFFORT`        | variable | optional; blank = the API's defaults                     |
| `INFINITEPAY_HANDLE`, `INFINITEPAY_COMPANY_ID`           | variable | optional; required by the API only with the key          |

Set or change a secret with `gh secret set NAME -R lexmarcos/StockShift -e production`
(it prompts for the value), then re-run the latest deploy. Changing
`DB_APP_PASSWORD` is safe (the next deploy applies it); `DB_OWNER_PASSWORD` is
only read when the volume is first created, so changing it later needs an
`ALTER ROLE stockshift_owner PASSWORD …` by hand first.

## Operations

On the VPS (`ssh deploy@46.224.142.154`, `cd /opt/apps/stockshift-next`):

```bash
docker compose --env-file .env.production ps
docker compose --env-file .env.production logs -f --tail=100 api
# Run migrations by hand (the deploy already does it):
docker compose --env-file .env.production run --rm migrate
# psql as the owner:
docker compose --env-file .env.production exec postgres psql -U stockshift_owner stockshift
```

**Roll back** to an earlier commit that this workflow built (its images are in GHCR):

```bash
gh workflow run deploy.yml -R lexmarcos/StockShift --ref new-stockshift -f sha=<full-commit-sha>
```

A rollback skips migrations (they are forward-only, and an older binary refuses
a database with migrations it doesn't know), so the older code must still work
with the current schema. Redeploy the branch head with `gh run rerun` of its
last run, or by pushing.

**Backups:** none (the user's choice). Everything lives in the
`stockshift-next_pgdata` volume; photos are in R2.
