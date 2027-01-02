# pixeldash

A tiny control room for a 52×32 pixel LED panel (pixel2mqtt). pixeldash keeps a
rotation of **info screens** alive on the panel and gives you a web dashboard,
MQTT commands and an MCP server to drive it.

- **Rotation engine** — shows each enabled screen for its own dwell seconds,
  publishes fresh data values before every switch, and shows `.scr` screens via
  the pixel2mqtt API (`PUT /api/displays/<id>/screens/<Name>`) plus the
  `pixel2mqtt/pixel/screen/set` (or `animation/set`) MQTT topic.
- **Data sources** — DeepSeek spend today, Buildkite builds, backup status,
  devdash VMs, GitHub weekly stats and traffic capture. Each has a timeout,
  keeps its last good snapshot in SQLite (served when a fetch fails), refreshes
  every ~30 s and publishes flat values on `pixel2mqtt/pixel/values/set`.
- **Web UI** — mobile-first PWA: live 52×32 canvas previews rendered by the
  same pixel-exact renderer the panel uses (`src/lib/render/screenrender.js`),
  reorder / enable / dwell editing / "show now", and a status header with
  what's showing, the next-switch countdown and source freshness.
- **Commands** — subscribe to `pixeldash/#`; publish to `pixeldash/command`:
  `next`, `prev`, `show <name>`, `pause`, `resume`. A manual step pauses
  rotation for the manual-pause setting (`settings.manual_pause_seconds`,
  default 30 s; editable in the dashboard or `PATCH /api/settings`).
- **Pedal / HTTP** — `POST /api/step/next` and `POST /api/step/prev` step
  through enabled screens in rotation order (the Stream Deck Foot Pedal calls
  these with a one-line `curl`); stepping pauses auto-rotation for the
  manual-pause setting and then resumes.
- **Brightness** — slider in the UI (persisted in SQLite, applied via
  `pixel2mqtt/pixel/brightness/set`), plus an auto-dim schedule: day level
  (default 100%) from 07:00 and night level (default 30%) from 20:00, both
  editable in the dashboard. A manual change overrides the schedule until the
  next day/night boundary, then auto-dim resumes. Times use server local time.
- **MCP** — Streamable HTTP JSON-RPC at `POST /mcp` with the tools
  `list_screens`, `show_screen`, `step_screen`, `push_message`, `set_rotation`
  and `get_status`.

## Stack

SvelteKit 5 + `adapter-node`, SQLite via Node 22's built-in `node:sqlite`
(no native build), `mqtt`, shadcn-svelte with the house `@nb` theme, Tailwind
CSS 4, Vitest, ESLint/SonarJS, Prettier.

## Layout

```
src/lib/server/   db (SQLite + seed), sources (fetchers/parsers), pixel (panel
                  protocol), rotation (timing engine), runtime (singleton wiring
                  MQTT + engine + sources), mcp (JSON-RPC handler), seed (.scr)
src/lib/render/   screenrender.js — vendored pixel-exact .scr renderer
src/lib/components/ ScreenPreview.svelte + shadcn-svelte ui/*
src/routes/       +page.svelte (dashboard), api/* (status/screens/rotation/
                  step/settings/message), mcp/+server.js, health/+server.js
src/hooks.server.js  starts the runtime once when the server boots
tests/            fetcher parsers, rotation logic, seed screens, MCP, smoke
```

## Environment

Copy `.env.example` to `.env` for local development.

| Variable                  | Default                                           | Purpose                                                                                                         |
| ------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `MQTT_HOST` / `MQTT_PORT` | `192.168.1.69` / `1883`                           | Broker                                                                                                          |
| `MQTT_USER`               | `pixeldash`                                       | Broker user                                                                                                     |
| `MQTT_PASSWORD`           | _(required)_                                      | Broker password — runtime env only, never committed. Without it MQTT is disabled (rotation in "no-panel" mode). |
| `PIXEL_TOPIC`             | `pixel2mqtt/pixel`                                | Base topic the panel listens on                                                                                 |
| `PIXEL2MQTT_URL`          | `http://192.168.1.69:8466`                        | pixel2mqtt HTTP API for screen uploads                                                                          |
| `PIXEL2MQTT_DISPLAY`      | `ccb85e6d1db7`                                    | Display id                                                                                                      |
| `DATABASE_PATH`           | `./data/pixeldash.db` (`/data/…` in Docker)       | SQLite file                                                                                                     |
| `REFRESH_INTERVAL_MS`     | `30000`                                           | Source refresh cadence                                                                                          |
| `DEEPSEEK_URL`            | `http://192.168.1.69:8790/ui/widget.json`         | optional override                                                                                               |
| `BUILDKITE_URL`           | loopback `:8834`, then `192.168.1.69:8834`        | `/summary` JSON                                                                                                 |
| `TRAFFIC_URL`             | `http://192.168.1.69:8860/retention.json`         | optional override                                                                                               |
| `BACKUP_URL`              | `http://192.168.1.69:3010`                        | uses `/api/status` JSON, falls back to `/tile` HTML                                                             |
| `DEVDASH_URL`             | `http://100.77.144.14:3990`                       | uses `/api/status` JSON                                                                                         |
| `GITHUB_STATS_URL`        | `https://nickbrett1.github.io/github-stats/stats` | `weekly.json` + `daily.json`                                                                                    |

The Buildkite summary service runs with `network_mode: host` and binds
`127.0.0.1:8834`, so it is reachable from a host-network process but not from a
bridge-networked container. The fetcher tries `127.0.0.1:8834` first and then
`192.168.1.69:8834`; set `BUILDKITE_URL` to point somewhere else.

## Development

```bash
npm install
cp .env.example .env      # fill MQTT_PASSWORD etc.
npm run dev               # http://localhost:5173
```

Scripts: `npm run dev`, `npm run build`, `npm run preview`, `npm run check`
(svelte-check), `npm run lint` (prettier + eslint), `npm test` (vitest watch,
coverage thresholds), `npm run test:once` (`vitest run --changed`).

The runtime starts once from `src/hooks.server.js`; a `globalThis` singleton
keeps dev HMR from starting a second rotation loop. Locally the SQLite file is
`./data/pixeldash.db` (gitignored).

## Deploy

Pedal binding on the Mac (Stream Deck Foot Pedal zones):

```
curl -fsS -X POST http://ryzen:3013/api/step/prev    # left zone
curl -fsS -X POST http://ryzen:3013/api/step/next    # right zone
```

The container is published to GHCR by Buildkite and deployed on ryzen with
Docker Compose (see `docker-compose.yml`), which matches the live copy in
`/srv/docker/pixeldash/docker-compose.yml`. The service runs with host
networking (so the loopback-only data sources such as buildkite-status on
`127.0.0.1:8834` are reachable) and the app listens on `PORT=3013` (set in
`/srv/docker/pixeldash/.env`, see `.env.example`). SQLite persists in
`/srv/docker/pixeldash/data:/data`; `MQTT_PASSWORD` and the other settings live
in that NAS-side `.env` next to the compose file (never in the repo). No
credentials live in this repository.

## MCP

`POST /mcp` speaks MCP Streamable HTTP (stateless JSON-RPC 2.0 — one POST in,
one JSON response out; notifications return 202). Tools:

- `list_screens` — order, enabled, dwell, kind
- `show_screen` `{ name | id }` — show a screen now (pauses rotation briefly)
- `step_screen` `{ direction: "next" | "prev" }` — step through enabled screens
- `push_message` `{ message, duration?, color?, sound?, animation? }` — panel notification
- `set_rotation` `{ paused?, pause_seconds? }` or `{ order: [names…] }`
- `set_brightness` `{ brightness?, manual?, autoDim?, dayBrightness?, nightBrightness?, dayStart?, nightStart? }` — set panel brightness (0–100) and/or the auto-dim schedule; `manual` defaults true (holds until next boundary), `manual:false` clears the override
- `get_status` — what's showing, countdown, brightness, sources, values

## Checking the UI (`npm run check:ui`)

`npm run check:ui` runs `scripts/ui-check.mjs` against a running preview server
(`npm run build && npm run preview`, then `npm run check:ui`; override with
`UI_BASE_URL=http://127.0.0.1:5173`).

## Generated by genproj

This project was generated using the genproj tool.
