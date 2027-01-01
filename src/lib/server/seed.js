// Seed screens for pixeldash. Each `scr` is a PXS1 info screen rendered by the
// panel (and by src/lib/render/screenrender.js for the live web preview).
// `kind: "animation"` screens play a built-in pixeld animation instead of an
// uploaded .scr; their `scr` holds a small preview screen drawn in the web UI.
// `kind: "clock"` screens are pixeld clock scenes: the panel's clock mode with
// `clock_style` set to the animation's name, which draws HH:MM over the scene
// natively (the Govee app's clock overlay is a firmware clock-scene feature).
// `animation` holds the clock style label for them.

/** @typedef {{ name: string, title: string, kind: "scr" | "animation" | "clock" | "sprite", scr: string | null, animation: string | null, dwell_seconds: number }} SeedScreen */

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
      'text 2 10 font=big color=#ffffff w=48 overflow=shrink "{ds.spent|dec:2}"',
      "bar 2 25 48 2 value=ds.pct max=100 fill=#7dd3fc bg=#1e293b",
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
      'text 2 27 font=tiny color=#94a3b8 "{bkup.repo_gb}GB {bkup.snapshots}SNP"',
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
      'text 2 27 font=tiny color=#94a3b8 "{dd.containers}CTN {dd.vm_pct}%RAM"',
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
      'text 2 27 font=tiny color=#94a3b8 spacing=-1 w=50 overflow=shrink "{tc.percent}% {tc.segments}SEG"',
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
