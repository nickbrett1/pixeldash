// Seed screens for pixeldash. Each `scr` is a PXS1 info screen rendered by the
// panel (and by src/lib/render/screenrender.js for the live web preview).
// `kind: "animation"` screens play a built-in pixeld animation instead of an
// uploaded .scr; their `scr` holds a small preview screen drawn in the web UI.
// `kind: "clock"` screens are pixeld clock scenes: the panel's clock mode with
// `clock_style` set to the animation's name, which draws HH:MM over the scene
// natively (the Govee app's clock overlay is a firmware clock-scene feature).
// `animation` holds the clock style label for them.

/** @typedef {{ name: string, title: string, kind: "scr" | "animation" | "clock" | "sprite", scr: string | null, animation: string | null, dwell_seconds: number }} SeedScreen */

// Band colours for the Hostpulse rows: calm, busy, look now.
const BAND_GREEN = "#6ee7b7";
const BAND_AMBER = "#fbbf24";
const BAND_RED = "#fca5a5";

/**
 * One Hostpulse row: a 3-letter host label, its CPU percentage and a bar.
 * `bar fill` is a literal colour (no colour rules), so the band colour comes
 * from three conditional bars sharing the same pixels; the number uses a
 * colour rule because `text color` does take one.
 * @param {number} y
 * @param {string} label
 * @param {string} key value name, e.g. "hp.ryzen"
 */
function hostRow(y, label, key) {
  const colour = `${key}>85:${BAND_RED};${key}>60:${BAND_AMBER};${BAND_GREEN}`;
  const bar = (/** @type {string} */ cond, /** @type {string} */ fill) =>
    `bar 23 ${y} 28 5 if=${cond} value=${key} max=100 fill=${fill} bg=#1e293b`;
  return [
    `text 1 ${y} font=tiny color=#7dd3fc spacing=-1 "${label}"`,
    `text 11 ${y} font=tiny color="${colour}" w=11 align=right overflow=shrink "{${key}|dec:0}"`,
    bar(`${key}<=60`, BAND_GREEN),
    bar(`${key}>60&&${key}<=85`, BAND_AMBER),
    bar(`${key}>85`, BAND_RED),
  ].join("\n");
}

/** The Hostpulse rows, in panel order: label and value key. */
export const HOSTPULSE_ROWS = [
  ["RYZ", "hp.ryzen"],
  ["MAC", "hp.mac-studio"],
  ["HUB", "hp.hub"],
  ["TNY", "hp.tiny"],
  ["NAS", "hp.nas"],
];

// Five rows on a 32px panel: a 6px pitch leaves the 5px bar a pixel of gap.
export const HOSTPULSE_YS = [2, 8, 14, 20, 26];

/**
 * The whole Hostpulse screen for a set of rows. Exported so db.js can name the
 * earlier four-row layout (without NAS) as a legacy seed value to upgrade.
 * @param {[string, string][]} rows
 * @param {number[]} ys
 * @returns {string}
 */
export function hostpulseScr(rows, ys) {
  return [
    "PXS1",
    "name Hostpulse",
    "bg #0b1220",
    ...rows.map(([label, key], i) => hostRow(ys[i], label, key)),
  ].join("\n");
}

/** @type {SeedScreen[]} */
export const SEED_SCREENS = [
  {
    name: "Lighthouse",
    title: "Lighthouse clock",
    kind: "clock",
    animation: "Lighthouse",
    scr: null,
    dwell_seconds: 20,
  },
  {
    name: "DeepSeek",
    title: "DeepSeek spent today",
    kind: "scr",
    animation: null,
    dwell_seconds: 15,
    scr: [
      "PXS1",
      "name DeepSeek",
      "bg #0b1220",
      'text 2 1 font=small color=#7dd3fc "DEEPSEEK"',
      // Colour matches the DeepSeek Balance widget: orange above normal,
      // blue around normal, green below normal (warn / info / ok tones).
      'text 2 10 font=big color="ds.pace==above:#fdba74;ds.pace==below:#6ee7b7;#7dd3fc" w=48 overflow=shrink "{ds.spent|dec:2}"',
      'bar 2 25 48 2 value=ds.pct max=100 color="ds.pace==above:#fdba74;ds.pace==below:#6ee7b7;#7dd3fc" bg=#1e293b',
      'text 2 27 font=tiny color=#94a3b8 "BAL {ds.balance|dec:2}"',
    ].join("\n"),
  },
  {
    name: "Buildkite",
    title: "Buildkite builds",
    kind: "scr",
    animation: null,
    dwell_seconds: 15,
    scr: [
      "PXS1",
      "name Buildkite",
      "bg #0b1220",
      'text 2 1 font=small color=#7dd3fc spacing=-1 w=48 overflow=shrink "BUILDKITE"',
      'text 2 10 font=big color=#6ee7b7 w=26 overflow=shrink "{bk.passed}"',
      'text 27 10 font=big color=#fca5a5 w=23 overflow=shrink "{bk.failed}"',
      'text 2 25 font=small color=#6ee7b7 "PASS"',
      'text 27 25 font=small color=#fca5a5 "FAIL"',
    ].join("\n"),
  },
  {
    name: "Backup",
    title: "Backup",
    kind: "scr",
    animation: null,
    dwell_seconds: 15,
    scr: [
      "PXS1",
      "name Backup",
      "bg #0b1220",
      'text 2 1 font=small color=#7dd3fc "BACKUP"',
      'text 2 10 font=small color=#6ee7b7 spacing=-1 w=48 overflow=shrink "{bkup.status|upper}"',
      'text 2 18 font=small color=#ffffff w=50 overflow=shrink "{bkup.age}"',
      "bar 2 25 48 2 value=bkup.repo_gb max=400 fill=#7dd3fc bg=#1e293b",
      'text 2 27 font=tiny color=#94a3b8 "{bkup.repo_gb}GB"',
    ].join("\n"),
  },
  {
    name: "Devdash",
    title: "devdash",
    kind: "scr",
    animation: null,
    dwell_seconds: 15,
    scr: [
      "PXS1",
      "name Devdash",
      "bg #0b1220",
      'text 2 1 font=small color=#7dd3fc "DEVDASH"',
      'text 2 10 font=big color=#ffffff "{dd.running}"',
      'text 16 14 font=small color=#94a3b8 spacing=-1 w=36 overflow=shrink "RUNNING"',
      "bar 2 24 48 3 value=dd.vm_pct max=100 fill=#6ee7b7 bg=#1e293b",
      'text 2 27 font=tiny color=#94a3b8 "{dd.vm_pct}%RAM"',
    ].join("\n"),
  },
  {
    name: "GitHub",
    title: "GitHub weekly",
    kind: "scr",
    animation: null,
    dwell_seconds: 15,
    scr: [
      "PXS1",
      "name GitHub",
      "bg #0b1220",
      'text 2 1 font=small color=#7dd3fc spacing=-1 w=48 overflow=shrink "GITHUB 7D"',
      'text 2 9 font=big color=#ffffff w=48 overflow=shrink "{gh.net|thousands}"',
      'text 2 24 font=tiny color=#6ee7b7 "+{gh.added|thousands}"',
      'text 29 24 font=tiny color=#fca5a5 "-{gh.deleted|thousands}"',
      "spark 2 29 48 3 series=gh.series color=#7dd3fc",
    ].join("\n"),
  },
  {
    name: "Traffic",
    title: "Traffic capture",
    kind: "scr",
    animation: null,
    dwell_seconds: 15,
    scr: [
      "PXS1",
      "name Traffic",
      "bg #0b1220",
      'text 2 1 font=small color=#7dd3fc "TRAFFIC"',
      'text 2 10 font=big color=#ffffff "{tc.day_count}"',
      'text 28 14 font=small color=#94a3b8 spacing=-1 w=24 overflow=shrink "/{tc.target_days}D"',
      "bar 2 23 48 3 value=tc.percent max=100 fill=#7dd3fc bg=#1e293b",
      'text 2 27 font=tiny color=#94a3b8 "{tc.percent}%"',
    ].join("\n"),
  },
  {
    name: "Hostpulse",
    title: "Host CPU",
    kind: "scr",
    animation: null,
    dwell_seconds: 15,
    scr: hostpulseScr(HOSTPULSE_ROWS, HOSTPULSE_YS),
  },
  {
    // The linux-ci queue's agents, the same four counts as the "Buildkite
    // Queue" tile on ryzen's gethomepage: how many agents are attached, how
    // many are idle, and what the queue holds. Waiting is the alarm number,
    // so it turns amber the moment a job is queued (waiting>0).
    name: "CI Agents",
    title: "Buildkite agents",
    kind: "scr",
    animation: null,
    dwell_seconds: 15,
    scr: [
      "PXS1",
      "name CI Agents",
      "bg #0b1220",
      'text 1 1 font=tiny color=#7dd3fc "BK"',
      'text 18 1 font=tiny color=#94a3b8 w=33 align=right overflow=shrink "{bk.agents} AGENTS"',
      'text 2 9 font=big color=#6ee7b7 w=15 overflow=shrink "{bk.idle}"',
      'text 19 9 font=big color=#7dd3fc w=15 overflow=shrink "{bk.running}"',
      'text 36 9 font=big color="bk.waiting>0:#fbbf24;#6ee7b7" w=15 overflow=shrink "{bk.waiting}"',
      'text 2 25 font=tiny color=#6ee7b7 "IDLE"',
      'text 19 25 font=tiny color=#7dd3fc "RUN"',
      'text 36 25 font=tiny color=#fbbf24 "WAIT"',
    ].join("\n"),
  },
];

/**
 * A stand-in PXS1 preview for animation screens (the panel plays those natively
 * from its own .anim file; the web UI cannot upload the animation frames, so it
 * draws a labelled clock instead).
 * @param {{ title: string, animation?: string | null }} screen
 */
export function animationPreviewScr(screen) {
  const label = String(screen.animation || screen.title || "ANIMATION")
    .toUpperCase()
    .slice(0, 12);
  return [
    "PXS1",
    `name ${String(screen.animation || "Animation").slice(0, 47)}`,
    "bg #06121f",
    `text 2 1 font=small color=#7dd3fc spacing=-1 w=50 overflow=shrink "${label}"`,
    'text 2 10 font=big color=#ffffff w=48 overflow=shrink "{time}"',
    'text 2 25 font=small color=#94a3b8 spacing=-1 w=50 overflow=shrink "{date}"',
  ].join("\n");
}

/**
 * The .scr text to render for a screen in the web preview.
 * @param {{ kind: string, scr?: string | null, title?: string, animation?: string | null }} screen
 * @returns {string}
 */
export function previewScr(screen) {
  if (screen.kind === "scr" && screen.scr) return screen.scr;
  if (screen.kind === "animation" || screen.kind === "clock")
    return animationPreviewScr({
      title: screen.title || "Animation",
      animation: screen.animation,
    });
  return (
    screen.scr ||
    'PXS1\nname Empty\nbg #000000\ntext 2 12 font=small color=#ffffff "NO PREVIEW"'
  );
}
