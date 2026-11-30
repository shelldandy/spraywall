# Spraywall

AI-assisted spray wall route setting and climbing app.

<h2 align="center">Your walls. Your climbs.</h2>

<p align="center">
  <img src="docs/screenshots/showcase.png" alt="Spraywall desktop climb view with highlighted holds alongside mobile walls, logbook, and stats screens">
</p>

## Prerequisites

- Docker with the Compose plugin
- GNU Make
- [mise](https://mise.jdx.dev/) (for the pinned development toolchain)

## Self-Hosting

Prebuilt images are published to GHCR (`ghcr.io/shelldandy/spraywall-{server,worker,web}`), so all you need is a compose file:

```bash
mkdir spraywall && cd spraywall
curl -LO https://raw.githubusercontent.com/shelldandy/spraywall/main/deploy/docker-compose.yml
curl -L -o .env https://raw.githubusercontent.com/shelldandy/spraywall/main/deploy/.env.example

# Set POSTGRES_PASSWORD, MINIO_ROOT_PASSWORD and JWT_SECRET (e.g. `openssl rand -hex 32` each)
$EDITOR .env

docker compose up -d
```

The app is served on port 80 (`HTTP_PORT` to change). Migrations run and the storage bucket is created automatically on start.

- **Versions:** `latest` tracks the newest release, `edge` tracks `main`; pin a release with `SPRAYWALL_VERSION=1.2.3`.
- **NVIDIA GPU:** the default worker runs inference on CPU. Use the `-cuda` worker tag (e.g. `latest-cuda`) and uncomment the `deploy` block in the compose file.
- **Upgrading:** `docker compose pull && docker compose up -d`.

## Single sign-on (OIDC)

Spraywall can log users in through any OpenID Connect provider (Pocket-ID, Authelia, Authentik, Keycloak, ...). It is off unless `OIDC_ISSUER_URL` is set; the provider is configured via discovery (`<issuer>/.well-known/openid-configuration`). When enabled, the login page shows a "Sign in with `OIDC_PROVIDER_NAME`" button next to (or instead of) the password form.

| Variable                 | Default                       | Description                                                                                                    |
| ------------------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `OIDC_ISSUER_URL`        |                               | Issuer URL, e.g. `https://id.example.com`. Enables OIDC                                                        |
| `OIDC_CLIENT_ID`         |                               | Client ID (required when enabled)                                                                              |
| `OIDC_CLIENT_SECRET`     |                               | Client secret (required when enabled)                                                                          |
| `OIDC_REDIRECT_URL`      |                               | Callback URL, `https://<your-host>/api/auth/oidc/callback` (required when enabled)                             |
| `OIDC_PROVIDER_NAME`     | `SSO`                         | Label for the login button                                                                                     |
| `OIDC_SCOPES`            | `openid email profile groups` | Requested scopes                                                                                               |
| `OIDC_GROUPS_CLAIM`      | `groups`                      | Claim holding the user's group names                                                                           |
| `OIDC_ADMIN_GROUP`       |                               | Members become instance admins; unconfirmed admins outside the group get setter rights, while confirmed admins removed from the group become climbers on their next SSO login. Other roles are preserved. If unset, roles are never touched |
| `OIDC_ADMIN_MAX_AGE`     | `24h`                         | With `OIDC_ADMIN_GROUP` set, admin rights lapse this long after the user's last SSO login (sessions and password logins don't renew them), so removing someone from the group takes effect within this window. Wall editing now depends on this instance role (gyms no longer grant separate permissions); sign in with SSO again to restore admin access |
| `PASSWORD_LOGIN_ENABLED` | `true`                        | `false` = SSO only (disables password login and registration). The server refuses to start unless OIDC is configured |

### Pocket-ID example

1. In the Pocket-ID admin UI, create an OIDC client. Set the callback URL to `https://<your-host>/api/auth/oidc/callback`.
2. Copy the client ID and secret into `.env`:
   ```bash
   OIDC_ISSUER_URL=https://id.example.com
   OIDC_CLIENT_ID=<client id>
   OIDC_CLIENT_SECRET=<client secret>
   OIDC_REDIRECT_URL=https://<your-host>/api/auth/oidc/callback
   OIDC_PROVIDER_NAME=Pocket-ID
   ```
3. To manage admins from Pocket-ID, create a group such as `spraywall-admins`, add users to it and set `OIDC_ADMIN_GROUP=spraywall-admins`. Pocket-ID includes the `groups` claim when the `groups` scope is requested (the default).
4. Optionally set `PASSWORD_LOGIN_ENABLED=false` to make SSO the only way in, then `docker compose up -d`.

### Notes

- Existing password accounts are linked automatically on first SSO login when the provider reports the email as verified. Because password sign-up never proves email ownership, linking this way removes the account's password, any previously linked identity, and all its sessions; the owner can set a new password from the Profile page. Accounts are only created or linked from verified emails (the provider must send `email_verified=true` in the ID token or UserInfo; Pocket-ID does), and emails match case-insensitively.
- Profile pictures are taken from the provider's `picture` claim unless the user has uploaded their own. They are only downloaded from the provider's own host or from public addresses.
- On the **Profile** page (Settings → Profile) users can change their display name and avatar, link or unlink the provider, and set or change a password. The last remaining login method cannot be removed.

## Releasing

Releases are cut by [Release Please](https://github.com/googleapis/release-please) from [Conventional Commits](https://www.conventionalcommits.org/) on `main`.

1. Squash-merge PRs with a conventional title: `fix: …` bumps the patch version, `feat: …` the minor, `feat!: …` a breaking change (minor while on 0.x). Other prefixes (`chore:`, `docs:`, …) don't trigger a release.
2. Release Please keeps a `chore(main): release X.Y.Z` PR open with the version bump and `CHANGELOG.md`.
3. Merging that PR tags `vX.Y.Z`, creates the GitHub release, and publishes images as `X.Y.Z`, `X.Y` and `latest` (worker also with `-cuda`).

## Development

```bash
git clone https://github.com/bowlinedandy/spraywall.git
cd spraywall
make setup
```

`make setup` installs the versions pinned in `mise.toml`, creates `.env` from `.env.example` if needed, installs web and worker dependencies, starts Docker services, and restores the shared test fixture. Host Make targets run their tools through `mise exec`, so shell activation is not required. To launch the web app in another terminal, run `make web`.

Use `make up` to start the backend stack in the background (`make dev` runs it in the foreground). `make seed` replaces the current database and MinIO bucket contents with the committed fixture; `make setup` also runs it. The fixture is uploaded and verified before the database is restored in a transaction, and stale MinIO objects are pruned only after that succeeds. If seeding fails before the database restore commits, overwritten fixture objects are restored when possible and the recovery backup is retained under the gitignored `.snapshots/seed.*` directory. If automatic rollback fails or the command is interrupted before the database commits, run the printed `minio_sync.py rollback` command with its backup path to restore overwritten objects; newly uploaded fixture-only objects may remain. If the database restore succeeds but pruning fails, rerun `make seed` to finish instead of rolling back MinIO. Run `make snapshot` first if you need to keep existing dev data: it refreshes the fixture from the running stack after saving an unsanitized local backup under `.snapshots/`.

The fixture login password is `spraywall` for all accounts: `admin@spraywall.test`, `user2@spraywall.test`, `user3@spraywall.test`, `user4@spraywall.test`, and `user5@spraywall.test`.

### App screenshots

With the seeded development stack running, install Playwright's Chromium browser once:

```bash
cd web && npx playwright install chromium
```

Then run `make screenshots` to capture the live app and regenerate `docs/screenshots/showcase.png`. It uses the existing development API and fixture; it does **not** seed or reset data. `make seed` (also run by `make setup`) replaces the local database and MinIO contents. Raw captures stay under the ignored `web/test-results/` directory.

The app is a mobile-first PWA. Open it on your phone and use "Add to Home Screen" to install it.
It caches the app shell, wall images and recently viewed data for offline browsing; changes need a connection.

## Marketing site

`marketing/` is a standalone, single-page HTML/CSS site. It uses local assets and system fonts, with no JavaScript, package installation, build step, or backend services.

Preview it from the repository root:

```bash
python3 -m http.server 4173 --directory marketing
# Open http://localhost:4173
```

Validate the HTML structure, local links/assets, SVG, and Netlify configuration (Python 3.11+):

```bash
python3 scripts/check-marketing.py
```

### Deploy to Netlify

Import this repository as a new Netlify project. The root `netlify.toml` sets:

| Setting | Value |
| ------- | ----- |
| Framework | None / Other |
| Base directory | Repository root (`.`) |
| Build command | Empty (no build) |
| Publish directory | `marketing` |

No environment variables, plugins, functions, or API proxies are needed. Only `marketing/` is published; do not change the publish directory to the repository root. Netlify's Git integration can create Deploy Previews for pull requests. Check the page and its direct asset URLs in a preview before publishing to your production domain. If you use the Netlify CLI, `netlify dev` is configured to serve the static site.

**This deploys the marketing site, not the Spraywall app.** Host the app separately using the [self-hosting instructions](#self-hosting); its API, storage, worker, and PWA remain unchanged. The site links to those instructions rather than a hosted signup. If you later add canonical or Open Graph URL metadata, use the actual marketing domain, not a placeholder.

## Beta Videos

Climbers can add YouTube, Instagram, TikTok, and Immich video links to climbs. Immich links are resolved and streamed by the server, so Immich can remain accessible only on your LAN or tailnet. To enable Immich, set `IMMICH_ALLOWED_HOSTS` to a comma-separated list of exact hostnames (optionally including ports), without a scheme; for example `photos.example.net,immich.tailnet:2283`. The allow-list is required as an SSRF guard. Leave it empty to disable Immich links. YouTube, Instagram, and TikTok links work without this setting.

## Services (dev)

| Service  | URL                    |
| -------- | ---------------------- |
| Server   | http://localhost:8080   |
| Postgres | localhost:5433         |
| MinIO    | http://localhost:9000   |
| MinIO UI | http://localhost:9001   |
| Web app  | http://localhost:5173   |

## Useful Commands

| Command         | Description                                      |
| --------------- | ------------------------------------------------ |
| `make setup`    | Install tools/dependencies, start services, and seed test data |
| `make up`       | Start backend services in the background         |
| `make dev`      | Start backend services in the foreground         |
| `make web`      | Start the web app (Vite) dev server              |
| `make screenshots` | Regenerate the README screenshot montage       |
| `make seed`     | Reset database and MinIO files to the test fixture |
| `make snapshot` | Back up local data and refresh the sanitized fixture |
| `make migrate`  | Run database migrations                          |
| `make sqlc`     | Generate Go code from SQL queries                |
| `make lint`     | Run Go, TypeScript, and Python linters           |
| `make test`     | Run Go and Python tests                          |
| `make clean`    | Stop services and remove volumes                 |

In production (`make prod`), nginx serves the built web app at `/` and proxies the API at `/api/`.

> **Note:** `docker compose down -v` (or `make clean`) is required to re-run `infra/postgres/init.sql`.

## SAM Segmentation

Hold detection uses YOLOv8 for bounding boxes. By default, [Segment Anything Model 2.1 (SAM 2)](https://github.com/facebookresearch/sam2) refines each box into a polygon outline.

### Setup

Worker Docker images (including the published ones) install SAM and download the checkpoint at build time. For local (non-Docker) runs and the `make dev` bind mount, download a SAM checkpoint into the worker models directory:

```bash
wget -P worker/models https://huggingface.co/facebook/sam2.1-hiera-small/resolve/main/sam2.1_hiera_small.pt
```

For local (non-Docker) runs, also install the optional `sam` extra (`pip install '.[sam]'`). To opt out, set `SAM_ENABLED=false` or build the image with `INSTALL_SAM=false`; detection then returns YOLO bounding boxes without polygon segmentation. If SAM is enabled but the package or checkpoint is missing, the worker logs a warning and falls back to boxes.

### How it works

- SAM refines YOLOv8 bounding boxes into polygon masks
- OpenCV post-processing (erode/dilate/contour/simplify) cleans the masks
- Polygons are stored in the `holds.polygon` column and rendered as SVG polygons in the app
- Holds without polygon data fall back to rectangle rendering

### Environment variables

| Variable         | Default                                | Description                         |
| ---------------- | -------------------------------------- | ----------------------------------- |
| `SAM_ENABLED`    | `true`                                 | Enable SAM segmentation             |
| `SAM_MODEL_CFG`  | `configs/sam2.1/sam2.1_hiera_s.yaml`   | SAM 2 model configuration           |
| `SAM_CHECKPOINT` | `./models/sam2.1_hiera_small.pt`       | Path to SAM 2 checkpoint file       |

## Detection Backends

The worker polls for detection jobs and runs inference with one of two backends, chosen by `INFERENCE_BACKEND`:

- `local` (default): runs YOLOv8 in the worker process (CUDA if available, otherwise CPU). SAM is enabled by default; set `SAM_ENABLED=false` to skip it.
- `modal`: sends the image to a [Modal](https://modal.com) serverless GPU (T4, per-second billing, scales down after 30 seconds idle).
  At the reviewed $0.59/hour rate, the idle tail is about $0.005 per isolated request; active compute is billed separately.

### Modal setup

```bash
cd worker
pip install modal
modal token new
modal run modal_app.py::download_weights   # one-off: populate the models volume
modal deploy modal_app.py
modal run modal_app.py --image-path /path/to/wall.jpg   # smoke test
```

After deploying a SAM model upgrade, re-run `modal run modal_app.py::download_weights` to populate the Modal volume with its checkpoint.

Then set these in `.env` and rebuild the worker:

| Variable             | Default | Description                                 |
| -------------------- | ------- | ------------------------------------------- |
| `INFERENCE_BACKEND`  | `local` | `local` or `modal`                          |
| `INSTALL_MODAL`      | `false` | Build arg: install the Modal client         |
| `MODAL_TOKEN_ID`     |         | Modal API token ID (from `modal token new`) |
| `MODAL_TOKEN_SECRET` |         | Modal API token secret                      |
