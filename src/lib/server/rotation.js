// Rotation engine: owns which screen is showing, advances it after its dwell
// seconds, and handles manual stepping / pause. No I/O primitives live here —
// callers inject the publish/show callbacks so the logic is unit-testable.

const DEFAULT_MANUAL_PAUSE_MS = 30000;

/**
 * @typedef {{
 *   id: number,
 *   name: string,
 *   title: string,
 *   kind: string,
 *   scr?: string | null,
 *   animation?: string | null,
 *   dwell_seconds: number,
 *   enabled: number | boolean,
 *   sort_order?: number
 * }} RotationScreen
 */

export class RotationEngine {
  /**
   * @param {{
   *   getScreens: () => RotationScreen[],
   *   getValues?: () => Record<string, unknown>,
   *   publishValues?: (values: Record<string, unknown>) => Promise<void> | void,
   *   showScreen?: (screen: RotationScreen) => Promise<void> | void,
   *   showAnimation?: (screen: RotationScreen) => Promise<void> | void,
   *   now?: () => number,
   *   manualPauseMs?: number,
   *   getManualPauseMs?: () => number,
   *   logger?: { warn: (...args: unknown[]) => void, error: (...args: unknown[]) => void }
   * }} deps
   */
  constructor(deps) {
    this.getScreens = deps.getScreens;
    this.getValues = deps.getValues || (() => ({}));
    this.publishValues = deps.publishValues || (() => {});
    this.showScreen = deps.showScreen || (() => {});
    this.showAnimation = deps.showAnimation || (() => {});
    this.now = deps.now || (() => Date.now());
    this.manualPauseMs = deps.manualPauseMs ?? DEFAULT_MANUAL_PAUSE_MS;
    /** Optional live override (e.g. a setting row in the DB). */
    this.getManualPauseMs = deps.getManualPauseMs || null;
    this.logger = deps.logger || console;

    /** @type {number | null} */
    this.currentId = null;
    /** @type {number | null} */
    this.shownAt = null;
    this.pausedUntil = 0;
    this.ticking = false;
    /** @type {ReturnType<typeof setInterval> | null} */
    this.timer = null;
    /** @type {Promise<void>} */
    this.queue = Promise.resolve();
  }

  /** How long a manual step/show pauses auto-rotation (ms). */
  manualPauseDuration() {
    if (this.getManualPauseMs) {
      const value = Number(this.getManualPauseMs());
      if (Number.isFinite(value) && value > 0) return value;
    }
    return this.manualPauseMs;
  }

  /** @returns {RotationScreen[]} */
  enabledScreens() {
    return (this.getScreens() || []).filter((s) => Boolean(s.enabled));
  }

  /** @returns {RotationScreen | null} */
  current() {
    const screens = this.enabledScreens();
    const found = screens.find((s) => s.id === this.currentId);
    return found || null;
  }

  /** When the current screen is due to advance (ms epoch). */
  switchDueAt() {
    const current = this.current();
    if (!current || this.shownAt === null) return 0;
    const dwell = Math.max(1, Number(current.dwell_seconds) || 15) * 1000;
    const base = this.shownAt + dwell;
    return this.pausedUntil > base ? this.pausedUntil : base;
  }

  isPaused(now = this.now()) {
    return this.pausedUntil > now;
  }

  /**
   * Publish the current values and switch the panel to `screen`.
   * @param {RotationScreen} screen
   * @param {{ manual?: boolean, now?: number }} [opts]
   */
  async activate(screen, opts = {}) {
    const now = opts.now ?? this.now();
    this.currentId = screen.id;
    this.shownAt = now;
    this.pausedUntil = opts.manual ? now + this.manualPauseDuration() : 0;
    try {
      await this.publishValues(this.getValues());
    } catch (err) {
      this.logger.error("[rotation] publish values failed", err);
    }
    try {
      if (
        (screen.kind === "animation" || screen.kind === "clock") &&
        screen.animation
      ) {
        await this.showAnimation(screen);
      } else {
        await this.showScreen(screen);
      }
    } catch (err) {
      this.logger.error("[rotation] show screen failed", err);
    }
  }

  /** Pick the next enabled screen after the current one (wrapping). */
  nextScreen() {
    const screens = this.enabledScreens();
    if (screens.length === 0) return null;
    const idx = screens.findIndex((s) => s.id === this.currentId);
    if (idx < 0) return screens[0];
    return screens[(idx + 1) % screens.length];
  }

  /** Pick the previous enabled screen before the current one (wrapping). */
  prevScreen() {
    const screens = this.enabledScreens();
    if (screens.length === 0) return null;
    const idx = screens.findIndex((s) => s.id === this.currentId);
    if (idx < 0) return screens[screens.length - 1];
    return screens[(idx - 1 + screens.length) % screens.length];
  }

  /** @param {{ direction?: string, manual?: boolean }} [opts] */
  async advance(opts = {}) {
    const next =
      opts.direction === "prev" ? this.prevScreen() : this.nextScreen();
    if (!next) {
      this.currentId = null;
      return null;
    }
    await this.activate(next, { manual: opts.manual });
    return next;
  }

  /**
   * One scheduler tick. Serialized so overlapping intervals cannot double-switch.
   * @param {number} [now]
   */
  tick(now = this.now()) {
    this.queue = this.queue.then(async () => {
      if (this.ticking) return;
      this.ticking = true;
      try {
        const screens = this.enabledScreens();
        if (screens.length === 0) {
          this.currentId = null;
          return;
        }
        const current = this.current();
        if (!current) {
          await this.advance();
          return;
        }
        if (now >= this.switchDueAt()) {
          await this.advance();
        }
      } catch (err) {
        this.logger.error("[rotation] tick failed", err);
      } finally {
        this.ticking = false;
      }
    });
    return this.queue;
  }

  /**
   * @param {number} id
   * @param {{ manual?: boolean }} [opts]
   */
  async showById(id, opts = {}) {
    const screen = this.enabledScreens().find((s) => s.id === id);
    if (!screen) return null;
    await this.activate(screen, { manual: opts.manual !== false });
    return screen;
  }

  /** @param {string} name */
  async showByName(name) {
    const wanted = String(name || "")
      .trim()
      .toLowerCase();
    const screen = (this.getScreens() || []).find(
      (s) =>
        s.name.toLowerCase() === wanted || s.title.toLowerCase() === wanted,
    );
    if (!screen) return null;
    await this.activate(screen, { manual: true });
    return screen;
  }

  async next() {
    return this.advance({ manual: true });
  }

  async prev() {
    return this.advance({ manual: true, direction: "prev" });
  }

  /** Pause rotation for a while (default: the manual-step pause duration). */
  pause(ms = this.manualPauseDuration(), now = this.now()) {
    this.pausedUntil = now + ms;
    return this.pausedUntil;
  }

  /** Resume immediately, restarting the current screen's dwell. */
  resume(now = this.now()) {
    this.pausedUntil = 0;
    if (this.currentId !== null) this.shownAt = now;
  }

  /**
   * Handle an MQTT command payload on pixeldash/command.
   * @param {string} payload
   */
  async handleCommand(payload) {
    const text = String(payload ?? "").trim();
    if (!text) return { ok: false, error: "empty command" };
    const [verb, ...rest] = text.split(/\s+/);
    const arg = rest.join(" ").trim();
    switch (verb.toLowerCase()) {
      case "next":
        await this.next();
        return { ok: true, action: "next" };
      case "prev":
      case "previous":
        await this.prev();
        return { ok: true, action: "prev" };
      case "show": {
        const screen = await this.showByName(arg);
        return screen
          ? { ok: true, action: "show", screen: screen.name }
          : { ok: false, error: `unknown screen '${arg}'` };
      }
      case "pause":
        this.pause();
        return { ok: true, action: "pause" };
      case "resume":
        this.resume();
        return { ok: true, action: "resume" };
      default:
        return { ok: false, error: `unknown command '${verb}'` };
    }
  }

  getStatus(now = this.now()) {
    const screens = this.enabledScreens();
    const current = this.current();
    const due = this.switchDueAt();
    return {
      showing: current
        ? {
            id: current.id,
            name: current.name,
            title: current.title,
            kind: current.kind,
            since: this.shownAt ? new Date(this.shownAt).toISOString() : null,
          }
        : null,
      nextSwitchAt: current && due ? new Date(due).toISOString() : null,
      secondsToNext:
        current && due ? Math.max(0, Math.ceil((due - now) / 1000)) : null,
      paused: this.isPaused(now),
      pausedRemainingSeconds: this.isPaused(now)
        ? Math.ceil((this.pausedUntil - now) / 1000)
        : 0,
      manualPauseSeconds: Math.round(this.manualPauseDuration() / 1000),
      enabledCount: screens.length,
      totalCount: (this.getScreens() || []).length,
    };
  }

  start(intervalMs = 1000) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) =>
        this.logger.error("[rotation] tick failed", err),
      );
    }, intervalMs);
    if (typeof this.timer.unref === "function") this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
