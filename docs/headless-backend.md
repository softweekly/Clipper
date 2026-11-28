<!-- markdownlint-disable MD060 -->

# Headless Director API (Phase 2)

The Clipper desktop app can now route AI Director conversations through a standalone Python FastAPI service instead of calling the local Tauri backend directly. This is the seed for the future Clipper Cloud SaaS architecture.

## What it does

- **Keeps the desktop app working**: the default mode still uses the built-in Rust AI Director.
- **Adds an optional headless mode**: when enabled, the app sends project state and prompts to a FastAPI service, receives the Director's plan, and runs tools locally using the same tool registry.
- **Provides a clean API surface** that can later be hosted, scaled, and connected to cloud storage and rendering.

## Project layout

```text
api/
├── clipper_api/
│   ├── __init__.py
│   ├── api.py          # FastAPI routes and in-memory project store
│   ├── director.py     # AI Director orchestration
│   ├── models.py       # Pydantic project-state models
│   ├── providers.py    # Async LLM clients (Ollama / OpenAI-compatible)
│   ├── tools.py        # Headless tool registry
│   ├── main.py         # Uvicorn entry point
│   └── tests/          # Pytest suite
└── pyproject.toml
```

## Running the headless service

From the project root:

```bash
cd api
python -m pip install -e ".[dev]"
python -m clipper_api.main
```

The service starts on `http://127.0.0.1:8000` by default. Configure it with environment variables:

| Variable | Default | Purpose |
|----------|---------|---------|
| `CLIPPER_API_HOST` | `127.0.0.1` | Bind address |
| `CLIPPER_API_PORT` | `8000` | Bind port |
| `CLIPPER_DATABASE_URL` | `sqlite+aiosqlite:///:memory:` | Async database URL |
| `CLIPPER_AI_PROVIDER` | `ollama` | LLM provider: `ollama` or `openai` |
| `CLIPPER_AI_BASE_URL` | `http://localhost:11434` | Provider base URL |
| `CLIPPER_AI_MODEL` | `llama3.2` | Model name |
| `CLIPPER_AI_API_KEY` | `None` | API key for OpenAI-compatible services |

### Database setup

By default the API creates tables automatically on startup using the in-memory SQLite URL. For local persistence or PostgreSQL, set `CLIPPER_DATABASE_URL`:

```bash
# Local file-based SQLite (survives restarts)
export CLIPPER_DATABASE_URL="sqlite+aiosqlite:///./clipper.db"

# PostgreSQL (recommended for multi-user SaaS)
export CLIPPER_DATABASE_URL="postgresql+asyncpg://user:password@localhost/clipper"
```

For production deployments, use Alembic migrations instead of `create_all`:

```bash
cd api
alembic upgrade head
```

To create new migrations after changing `orm_models.py`:

```bash
cd api
alembic revision --autogenerate -m "describe_change"
```

1. Open **Settings**.
2. Scroll to **Headless Director API**.
3. Turn it on and enter the service URL (e.g. `http://127.0.0.1:8000`).
4. Open the **AI Director** panel and chat as usual.

In headless mode the app:

- Sends your project state to `/director/chat` or `/director/blueprint`.
- Receives the Director's response and tool calls.
- Executes tools through the same local registry used in normal mode, so files, clips, and references stay in sync.

## API endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Service health check |
| GET | `/tools` | List available Director tools |
| GET | `/projects` | List metadata for all projects |
| GET | `/projects/{id}` | Get or create a project snapshot |
| PUT | `/projects/{id}` | Replace a project snapshot |
| DELETE | `/projects/{id}` | Delete a project snapshot |
| POST | `/projects/{id}/tools` | Execute a single tool |
| POST | `/projects/{id}/assets/upload` | Upload a media file into object storage and attach it to the project |
| GET | `/storage/assets` | List object keys (optional `?prefix=`) |
| GET | `/storage/assets/{key}` | Get metadata and read URL for an object |
| POST | `/storage/assets/{key}` | Upload a raw object |
| DELETE | `/storage/assets/{key}` | Delete a raw object |
| POST | `/director/chat` | Send a prompt, get response + tool calls |
| POST | `/director/blueprint` | Generate a validated `ProjectBlueprint` |
| POST | `/projects/{id}/render` | Enqueue a cloud render/export job |
| POST | `/projects/{id}/generate` | Enqueue an AI media generation job |
| GET | `/renders/{job_id}` | Poll status/result of a queued job |
| GET | `/billing/credits` | Get the authenticated user's credit balance |
| GET | `/billing/usage` | List recent billing/activity ledger entries |
| POST | `/billing/use-credits` | Deduct credits for an operation |
| POST | `/billing/checkout` | Create a Stripe Checkout session (or local dev fallback) |
| POST | `/billing/webhook` | Stripe webhook for credit top-ups |

## Object storage

Clipper Cloud can keep media, generated clips, and reference assets in object storage instead of on the local desktop disk.

Configure storage with environment variables:

| Variable | Default | Purpose |
|----------|---------|---------|
| `CLIPPER_STORAGE_BACKEND` | `memory` | `memory`, `s3`, or `minio` |
| `CLIPPER_STORAGE_BUCKET` | `clipper-assets` | Bucket/container name |
| `CLIPPER_S3_ENDPOINT` | — | S3-compatible endpoint, e.g. `http://localhost:9000` for MinIO |
| `CLIPPER_AWS_ACCESS_KEY_ID` | — | AWS/MinIO access key |
| `CLIPPER_AWS_SECRET_ACCESS_KEY` | — | AWS/MinIO secret key |
| `CLIPPER_AWS_REGION` | — | AWS region |

### Examples

```bash
# Local ephemeral memory backend (default, useful for tests)
export CLIPPER_STORAGE_BACKEND=memory

# MinIO running locally on port 9000
export CLIPPER_STORAGE_BACKEND=minio
export CLIPPER_S3_ENDPOINT=http://localhost:9000
export CLIPPER_AWS_ACCESS_KEY_ID=minioadmin
export CLIPPER_AWS_SECRET_ACCESS_KEY=minioadmin
export CLIPPER_STORAGE_BUCKET=clipper-assets

# AWS S3
export CLIPPER_STORAGE_BACKEND=s3
export CLIPPER_AWS_REGION=us-east-1
export CLIPPER_AWS_ACCESS_KEY_ID=...
export CLIPPER_AWS_SECRET_ACCESS_KEY=...
export CLIPPER_STORAGE_BUCKET=my-clipper-bucket
```

When a project asset is uploaded via `POST /projects/{id}/assets/upload`, the API stores the bytes, returns a URL, and writes `storageUrl` and `storageKey` into the project's `mediaBin`. The desktop app can then stream the file from that URL instead of reading a local path.

### Storage endpoints for direct access

- `GET /storage/assets?prefix=projects/` lists keys.
- `GET /storage/assets/{key}` returns the object size and a read URL.
- `POST /storage/assets/{key}` uploads raw bytes.
- `DELETE /storage/assets/{key}` removes an object.

## Authentication

The headless API uses JWT Bearer tokens. In local development, requests without a token fall back to an `anonymous` user so the desktop app keeps working.

```bash
# Disable auth entirely (default for local dev)
export CLIPPER_AUTH_DISABLED=true

# Set a strong secret for production
export CLIPPER_AUTH_SECRET=$(openssl rand -hex 32)
export CLIPPER_AUTH_DISABLED=false
```

Get a token:

```bash
curl -X POST http://127.0.0.1:8000/auth/token \
  -d "username=alice" \
  -d "password=secret"
```

Use it:

```bash
curl -H "Authorization: Bearer <token>" http://127.0.0.1:8000/projects
```

Projects are scoped to the authenticated user. When auth is enabled, you must supply a valid token for all project endpoints. Accessing another user's project by id returns `404` rather than leaking its existence, and project updates/deletes are owner-checked in the repository layer.

## Cloud rendering workers

Long-running exports and AI generations are dispatched to a Celery + Redis queue so the API stays responsive. The `render_project` worker now performs a real FFmpeg assembly when source video clips are available.

### How cloud rendering works

1. The desktop/web app posts to `POST /projects/{id}/render`.
2. The API persists a `RenderJob` row with status `queued`.
3. Celery picks up the job (or runs it eagerly in local dev).
4. The worker downloads each source asset from object storage to a temporary workspace.
5. FFmpeg builds a filter graph for the primary video track, applying transitions and normalising resolution/fps.
6. Audio from video clips and audio tracks is mixed with per-clip volume, offsets, and timeline delays.
7. HyperFrames projects render through the pinned CLI instead of the timeline graph.
8. The finished MP4 is uploaded back to object storage.
9. The `RenderJob` row is updated with `success` and the output URL.
10. The client polls `GET /renders/{job_id}` until the job completes.

### Transitions, audio, and HyperFrames

- **Transitions** — `ProjectState.transitions` entries between adjacent clips on the primary video track are rendered with FFmpeg `xfade`. Unsupported transition ids fall back to `fade`.
- **Audio mixdown** — audio-track clips and the primary video track's own audio are mixed with `atrim`/`volume`/`adelay`/`amix`. Muted tracks are skipped; soloing follows the desktop mixer rules. Output audio is encoded as AAC at 192 kbps.
- **HyperFrames** — set `ProjectState.hyperframes` to render a composition instead of the timeline. The worker writes `index.html` + `hyperframes.json`, downloads referenced assets, and runs `npx --yes hyperframes@<version> render`.

Current limitations of the timeline renderer:

- Only the **primary video track** is rendered; additional video tracks are not yet composited.
- Per-clip transforms, opacity, blend modes, and effects are not yet applied in the cloud renderer (the desktop Rust renderer supports them).
- Clip speed is not yet applied to the cloud render.

Configure the queue:

| Variable | Default | Purpose |
|----------|---------|---------|
| `CLIPPER_CELERY_BROKER_URL` | `memory://` | Celery broker (use `redis://localhost:6379/0` in production) |
| `CLIPPER_CELERY_RESULT_BACKEND` | auto | Result backend (auto-selects SQLite when broker is `memory://`) |
| `CLIPPER_HYPERFRAMES_ENABLED` | `true` | Enable HyperFrames composition rendering |
| `CLIPPER_HYPERFRAMES_COMMAND` | `npx` | CLI runner (Node.js must be on `PATH`) |
| `CLIPPER_HYPERFRAMES_VERSION` | `0.8.214` | Pinned HyperFrames package |

When the broker is `memory://` (default), tasks run **eagerly** inline, which is convenient for local development and tests. For production, point the broker at Redis and run a worker:

```bash
cd api
celery -A clipper_api.tasks worker --loglevel=info
```

Enqueue a render:

```bash
curl -X POST http://127.0.0.1:8000/projects/my-project/render
```

Poll for the result:

```bash
curl http://127.0.0.1:8000/renders/{job_id}
```

List all renders for a project:

```bash
curl http://127.0.0.1:8000/projects/my-project/renders
```

## Web editor

The browser-based editor in `web/` lets you open projects, upload media, arrange clips on a timeline, edit clip properties, and queue cloud renders without touching the desktop app.

```bash
cd web
npm install
export CLIPPER_API_URL=http://127.0.0.1:8000
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Features

- **Project list** — see all projects and create new ones.
- **Media bin** — upload video, audio, or image assets into object storage. Uploaded assets appear in the project and can be dragged onto tracks.
- **Canvas timeline** — horizontal tracks with a time ruler and zoom control.
- **Drag-and-drop editing** — drag a media-bin asset onto a video or audio track to create a clip at the drop position.
- **Clip selection** — click a clip to select it.
- **Properties panel** — edit the selected clip's start time, duration, source offset, opacity, and volume.
- **Save and render** — save the project back to the API and enqueue a cloud render; the footer shows render status and a download link when finished.

### Keyboard and mouse

| Action | How |
|--------|-----|
| Create project | Click **New Project** on the home page |
| Add track | Use **+ Video Track** or **+ Audio Track** in the toolbar |
| Add clip to timeline | Drag an asset from the media bin onto a track |
| Edit clip | Click the clip, then change values in the right panel |
| Save | Click **Save** in the toolbar |
| Export | Click **Render** in the toolbar |

### Layout

```text
web/
├── app/
│   ├── page.tsx              # Project list
│   └── project/[id]/
│       └── page.tsx          # Editor route
├── components/
│   ├── Editor.tsx            # Main layout + state wiring
│   ├── Timeline.tsx          # Tracks, ruler, zoom
│   ├── Track.tsx             # Single track lane
│   ├── Clip.tsx              # Clip block on the timeline
│   ├── Playhead.tsx          # Playhead indicator
│   ├── MediaBin.tsx          # Asset list + upload
│   ├── PropertiesPanel.tsx   # Selected-clip editor
│   └── Toolbar.tsx           # Save / render / add track
├── hooks/
│   └── useProject.ts         # Fetch/save/upload/render hook
├── lib/
│   └── api.ts                # API client
└── __tests__/                # Jest + React Testing Library tests
```

### Limitations

The web editor is intentionally focused on core timeline building:

- No playback preview yet.
- No transitions, effects, or transforms in the UI (the data model and cloud renderer support transitions; the desktop renderer supports effects/transforms).
- No undo/redo.
- No direct reference-bank or caption editing.

These are planned for future phases.

## Credits and billing

Clipper Cloud tracks a per-user credit balance. Heavy operations (AI generation, cloud renders) can deduct credits before running.

```bash
# See your balance
curl http://127.0.0.1:8000/billing/credits

# Spend credits (returns 402 if balance is too low)
curl -X POST http://127.0.0.1:8000/billing/use-credits \
  -H "Content-Type: application/json" \
  -d '{"amount": 10}'

# Buy more credits (Stripe Checkout, or local dev fallback)
curl -X POST http://127.0.0.1:8000/billing/checkout -d "credits=100"

# Inspect the usage ledger (purchases, credit spends, render/generation activity)
curl http://127.0.0.1:8000/billing/usage?limit=50
```

### Stripe Checkout

When `STRIPE_SECRET_KEY` is set, `POST /billing/checkout` creates a real Stripe Checkout session:

- `client_reference_id` is the Clipper user id.
- Session metadata contains `credits` and `user_id`.
- If `STRIPE_PRICE_ID` is set, the session uses that price and `quantity=credits`; otherwise it builds an inline price using `STRIPE_CREDIT_PRICE_CENTS` (default `100`, i.e. $1 per credit).
- `success_url` points at `CLIPPER_WEB_BASE_URL/billing/success` and `cancel_url` at `/billing/cancel`.

### Usage ledger

The `usage_ledger` table records an append-only trail per user:

- `credits_purchase` — positive amount from Stripe or the local fallback.
- `credits_use` — negative amount when credits are spent.
- `render` / `generate` — activity entries with job and project metadata.

Run `alembic upgrade head` to create the table in PostgreSQL.

To use real Stripe payments, set:

```bash
export STRIPE_SECRET_KEY=sk_...
export STRIPE_PRICE_ID=price_...
export STRIPE_WEBHOOK_SECRET=whsec_...
export STRIPE_CREDIT_PRICE_CENTS=100
export CLIPPER_WEB_BASE_URL=https://app.example.com
```

And point Stripe at `POST /billing/webhook`. The endpoint verifies the Stripe signature and adds credits when `checkout.session.completed` arrives. The `client_reference_id` field should contain the Clipper user id and the session metadata should include `credits`.

Without Stripe keys, the checkout endpoint immediately adds the requested credits for local development.

## Testing

Python tests:

```bash
cd api
pytest -q

# Web editor tests
cd ../web
npm run typecheck
npm test
```

Existing desktop frontend and Rust test suites remain unchanged:

```bash
npm run typecheck
npm test -- --watchAll=false

cd src-tauri
cargo clippy --all-targets -- -D warnings
cargo test --lib
```

## Production hardening (Phase 6)

The API is now configured for safe deployment behind TLS with secrets management, request limits, structured logging, and a containerised runtime.

### Centralised configuration

All runtime settings are loaded from environment variables by `clipper_api.config.Settings` using `pydantic-settings`. See `api/.env.example` for a complete template.

Required in production/staging:

| Variable | Why it matters |
|----------|----------------|
| `CLIPPER_AUTH_SECRET` | JWT signing secret; the process refuses to start in production without it |
| `CLIPPER_DATABASE_URL` | PostgreSQL DSN for persistent, multi-user state |
| `CLIPPER_CELERY_BROKER_URL` | Redis broker for the cloud render/generation queue |
| `CLIPPER_STORAGE_BACKEND` | `s3` or `minio` for durable asset/object storage |

### Security middleware

The FastAPI app applies several production guardrails automatically:

- **Trusted Hosts** — `TrustedHostMiddleware` restricts the `Host` header.
- **CORS** — configurable via `CLIPPER_CORS_ORIGINS`; defaults to wildcard only in development.
- **Max upload size** — `MaxUploadSizeMiddleware` rejects payloads over `CLIPPER_MAX_UPLOAD_SIZE` (default 500 MB).
- **Security headers** — `SecurityHeadersMiddleware` adds `X-Content-Type-Options`, `X-Frame-Options`, and `Referrer-Policy`.
- **Rate limiting** — `slowapi` limits are applied to public endpoints such as health, tools, projects, and auth.

### Structured logging

Set `CLIPPER_ENABLE_REQUEST_LOGS=true` to emit JSON request logs with a per-request `x-request-id` header. The logger is configured in `clipper_api.logging_config.setup_logging()`.

Optional Sentry integration:

```bash
export CLIPPER_SENTRY_DSN=https://...
```

### Health checks

`GET /health` now verifies database and storage connectivity and returns a status per subsystem:

```json
{
  "status": "ok",
  "checks": {
    "database": "ok",
    "storage": "ok"
  }
}
```

### Docker and Compose

Build and run the API with PostgreSQL, Redis, and MinIO:

```bash
cd api
cp .env.example .env
# edit .env and set CLIPPER_AUTH_SECRET
docker-compose up --build
```

The Compose file spins up:

- `api` — FastAPI service
- `worker` — Celery worker for renders/generations
- `db` — PostgreSQL
- `redis` — Celery broker
- `minio` — S3-compatible object storage

### CI/CD

`.github/workflows/ci.yml` now includes API and web-editor jobs that run on every push/PR:

- Python tests with `pytest`
- Type checking with `mypy` and `pyright`
- Web editor TypeScript check and Jest tests
- Existing frontend build/test and Rust clippy/test jobs

### Deployment checklist

1. Generate a strong `CLIPPER_AUTH_SECRET`.
2. Provision PostgreSQL and Redis.
3. Configure S3/MinIO credentials and bucket.
4. Set `ENV=production`.
5. Run Alembic migrations before starting the API.
6. Run at least one Celery worker for renders/generations.
7. Terminate TLS at the load balancer or reverse proxy.
8. Set `CLIPPER_CORS_ORIGINS` to the web editor origin only.

## Notes and limitations

- The headless service stores projects in memory only when `CLIPPER_DATABASE_URL` is not set. For persistence, use SQLite or PostgreSQL as described above.
- Tool execution still happens on the desktop so generated files, previews, and the timeline remain local for now. Object storage receives the uploaded source media and will later receive generated outputs from cloud render workers.
- The service requires an LLM reachable from the machine running the API (Ollama must be running, or a valid OpenAI-compatible key must be provided).
- Google Cloud Storage is also supported when `CLIPPER_STORAGE_BACKEND=gcs`; supply application credentials via the standard `GOOGLE_APPLICATION_CREDENTIALS` environment variable.
- Billing is a skeleton: credit deduction is implemented, but real Stripe Checkout sessions, webhook handling, and a usage ledger are future work.

**Related documentation:**

- [AI Director overview](./ai-director.md)
- [Project Blueprints](./blueprint.md)
- [HyperFrames integration](./hyperframes-integration.md)

---

*Last updated for the cloud render pipeline + editor + billing slice: transitions, audio mixdown, HyperFrames workers, playback/undo/effects/captions in the web editor, real Stripe Checkout, usage ledger, and tenant-isolated projects.*
