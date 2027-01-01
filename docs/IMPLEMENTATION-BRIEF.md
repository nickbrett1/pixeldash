# pixeldash implementation brief (facts verified from the homelab 2027-01-01)

pixeldash = brain of the Govee H6631 52x32 pixel dashboard on ryzen. SvelteKit full-stack (adapter-node),
SQLite, MQTT client, rotation loop, web UI, MCP endpoint. Scaffold is genproj's (sveltekit + shadcn-svelte
@nb theme + vitest + eslint + prettier + Dockerfile + docker-compose + .buildkite).

## Panel protocol (verified end to end)

The panel (pixeld firmware) renders `.scr` "info screens" natively.

1. **Upload screen layout** through pixel2mqtt's HTTP API:
   PUT http://192.168.1.69:8466/api/displays/ccb85e6d1db7/screens/<ScreenName>
   Content-Type: application/json; body: {"scr": "<PXS1 ... text>", "bindings": [], "group": null, "controls": []}
   (bindings []: no HA bindings; values come via MQTT). List: GET .../api/displays/<id>/files/screens
   -> [{"name":"PixTest.scr","size":207,"dir":"/mnt/UDISK/screens"}]. Verified 200 + file present.
2. **Publish values** flat JSON (max 16 KB/msg; names [a-z0-9_.-] <=31 chars):
   topic `pixel2mqtt/pixel/values/set` payload {"px.msg":"HI","px.num":73}
   types: number, string <=63B, true/false, list <=64 numbers (spark), [number,"unit"], null deletes.
3. **Pick screen**: `pixel2mqtt/pixel/screen/set` payload = screen name (pins it).
   **Animation**: `pixel2mqtt/pixel/animation/set` payload = name without .anim (e.g. `Lighthouse`).
   Verified: state.mode becomes "screens"/"animation", state.screen "PixTest".
   Imported anims include Lighthouse.anim (lighthouse clock), Clock Night, Campfire, Hourglass, Alarm Clock, many App <hex>.anim.
4. push_message options: `pixel2mqtt/pixel/text/set` (scrolls text) or `pixel2mqtt/pixel/notify/set`
   (text or JSON {"message","duration","color","sound","animation"}).

Broker: 192.168.1.69:1883 (row 127.0.0.1 on host). user `pixeldash`, password env MQTT_PASSWORD.
ACL: pixeldash may readwrite pixel2mqtt/# and pixeldash/#. pixeldash subscribes `pixeldash/#` for commands
(e.g. `pixeldash/command` payloads next | prev | show <name> | pause | resume). Manual step pauses rotation ~60s.

## .scr format (pixeld SCREENS.md draft 1)

```
PXS1
name         PixTest
bg           #000000
text 2 2  font=small color=#ffffff "HELLO {px.msg}"
text 2 14 font=big   color=#00ff88 "{px.num|int}"
bar  0 27 52 3 value=px.num max=100 fill=#00a0ff bg=#1e1e2a
icon x y <name>          # .pxi icons from display's icon library
spark x y w h series=name
rect x y w h / line x1 y1 x2 y2 / pixel x y
```

- fonts: tiny 3x5 (caps/digits/symbols), small 5x7 (full ASCII), big 10x14 (small x2), huge 15x21 (small x3)
- options: w h align valign overflow=clip|scroll|shrink spacing; conditions if= show needs linger stale; time <secs>; order <n>
- templates `{name|fmt|fmt:arg}`: int dec:n thousands pct sign dur:min dur:s dur:h temp time ago upper lower trunc:n replace:a=b or:x map:k=v,*=v
- built-ins: time date weekday month day hour minute year second; colours #rrggbb; colour rules; blink=<ms>
- limits: 24 screens, 32 elements/screen, 128 values, 64 pts/series, 16 KB/file, 512 B/line

**Pixel-exact renderer**: `src/lib/render/screenrender.js` (vendored, MIT, pixel2mqtt's JS port of pixeld's
screens.c). Works in browser (window.ScreenRender) and Node (module.exports). API:
parse(text), render(parsed, values, opts?), visibility, formatText, bounds, warnings, textWidth, setValue,
applyMessage, valText, W=52, H=32. Read the file for exact signatures. Use for the live 52x32 preview canvas.

## Data sources (mirror of the ryzen gethomepage "Activity" panel; read-only)

| Screen               | URL                                                                                    | Shape                                                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DeepSeek spent today | http://192.168.1.69:8790/ui/widget.json (or /balance/daily; /openapi.json lists paths) | {"today":{"spent_today":0.45,"spent_yesterday":0.19,"normal_spend":0.87,"projected_spend":0.756,"current_balance":7.71,"prev_balance":8.16},"currency":"USD","pacing":{"label":"on track","tone":"ok"}} |
| Buildkite builds     | http://192.168.1.69:8834/summary                                                       | {"organization":"nick-brett","branch":"main","pipelines":44,"passed":42,"failed":1,"other":1,"failed_projects":["um790-backup"],"updated":"..."}                                                        |
| Traffic capture      | http://192.168.1.69:8860/retention.json                                                | {"days":"14 / 90","day_count":14,"target_days":90,"percent":15.6,"segments":1971,"dataset_bytes":112943580013,"free_bytes":...,"oldest_day":"2026-12-19","target_reached":false}                        |
| Backup               | http://192.168.1.69:3010/tile                                                          | HTML (SvelteKit server-rendered); no JSON API found yet — scrape the tile text or find another endpoint (/srv/docker/backup-dash on ryzen may hint at one)                                              |
| devdash              | http://100.77.144.14:3990/tile.html                                                    | HTML tile (devcontainers on mac-studio: running count/cost) — inspect its HTML/client JS for data                                                                                                       |
| GitHub weekly        | https://nickbrett1.github.io/github-stats/                                             | static site — inspect for JSON/embedded data (weekly commits etc)                                                                                                                                       |

Homepage config: /srv/docker/homepage/config/services.yaml section "Activity". Read-only tokens only; ask Nick for anything new.

## Env (already in repo .env.example / docker-compose.yml)

MQTT_HOST=192.168.1.69 MQTT_PORT=1883 MQTT_USER=pixeldash MQTT_PASSWORD=<secret> PIXEL_TOPIC=pixel2mqtt/pixel DATABASE_PATH=/data/pixeldash.db
Add defaults: PIXEL2MQTT_URL=http://192.168.1.69:8466, PIXEL2MQTT_DISPLAY=ccb85e6d1db7

## Scope for this pass

- SQLite schema: screens (id, name, title, kind 'scr'|'animation', scr, animation, dwell_seconds, sort_order,
  enabled, timestamps), snapshots (source, json, fetched_at), history (e.g. deepseek spent per day), settings kv.
- Seed screens: lighthouse clock (animation Lighthouse), deepseek, buildkite, backup, devdash, github weekly,
  traffic capture. Character/sprite screens are a LATER phase (sprites not available yet) — leave room for kind 'sprite'.
- Fetchers: timeouts, cached snapshots (on failure reuse last-known from SQLite), refresh ~30-60s,
  publish namespaced values (ds._, bk._, tc._, bkup._, dd._, gh._).
- Rotation loop: advance every screen's dwell seconds, publish values then screen/set or animation/set.
  Commands via MQTT `pixeldash/command`; pause ~60s after manual step.
- Web UI (SvelteKit, house @nb shadcn theme, mobile-friendly PWA): rotation-ordered list of screens with live
  true-pixel 52x32 canvas previews via screenrender.js; reorder, toggle enabled, edit dwell, "show now";
  status: what's on the panel now, next switch countdown, data freshness. PWA manifest + apple-touch-icon 180x180 +
  icons 192/512, retro pixel icon.
- MCP server in the same app (Streamable HTTP JSON-RPC at /mcp): list_screens, show_screen, push_message,
  set_rotation, get_status.
- Vitest tests for fetchers/rotation/scr generation; eslint/prettier/svelte-check green; npm run build works.
- Deploy files on ryzen (outside repo): /srv/docker/pixeldash with compose + .env (done separately by goose).
