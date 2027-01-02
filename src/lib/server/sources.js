// Data sources for pixeldash: fetch -> parse -> snapshot in SQLite -> flat MQTT
// value map. Parsers are pure and exported so they can be unit tested without
// network access.
import { getSnapshot, saveSnapshot, recordHistory } from "./db.js";

const DEFAULT_TIMEOUT_MS = 8000;

/** @param {unknown} v @returns {number} */
function num(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0;
}

/** @param {unknown} v @returns {string} */
function str(v) {
  return v === null || v === undefined ? "" : String(v);
}

/** @param {number} bytes @param {number} [dp] */
export function bytesToGb(bytes, dp = 1) {
  const gb = num(bytes) / 1024 ** 3;
  return Number(gb.toFixed(dp));
}

/**
 * Normalise the widget's pacing to one of "above" / "around" / "below" (or ""
 * when the widget has no opinion), so a screen can colour the spend figure
 * with a simple condition: above normal is orange, around normal blue, below
 * normal green — the same tones the DeepSeek Balance widget itself uses
 * (warn #fdba74, info #7dd3fc, ok #6ee7b7).
 * @param {any} pacing
 */
export function paceOf(pacing) {
  const tone = str(pacing?.tone).toLowerCase();
  const label = str(pacing?.label).toLowerCase();
  // The label first: the widget gives "on track" the ok tone, but around
  // normal is blue, not green — only a day *below* normal is green.
  if (label.includes("above")) return "above";
  if (label.includes("below")) return "below";
  if (
    label.includes("around") ||
    label.includes("normal") ||
    label.includes("track")
  ) {
    return "around";
  }
  if (tone === "warn" || tone === "bad") return "above";
  if (tone === "info") return "around";
  if (tone === "ok") return "below";
  return "";
}

/** @param {unknown} data */
export function parseDeepSeek(data) {
  const d = /** @type {any} */ (data || {});
  const today = d.today || {};
  const spent = num(today.spent_today);
  const normal = num(today.normal_spend);
  const pct = normal > 0 ? Math.round((spent / normal) * 1000) / 10 : 0;
  return {
    values: {
      "ds.spent": spent,
      "ds.yesterday": num(today.spent_yesterday),
      "ds.normal": normal,
      "ds.projected": num(today.projected_spend),
      "ds.balance": num(today.current_balance),
      "ds.prev_balance": num(today.prev_balance),
      "ds.pct": pct,
      "ds.pacing": str(d.pacing?.label),
      "ds.pace": paceOf(d.pacing),
      "ds.tone": str(d.pacing?.tone),
      "ds.currency": str(d.currency || "USD"),
    },
    history: { "ds.spent": spent },
  };
}

/** @param {unknown} data */
export function parseBuildkite(data) {
  const d = /** @type {any} */ (data || {});
  const failed = Array.isArray(d.failed_projects)
    ? d.failed_projects.map(String)
    : [];
  return {
    values: {
      "bk.passed": num(d.passed),
      "bk.failed": num(d.failed),
      "bk.other": num(d.other),
      "bk.pipelines": num(d.pipelines),
      "bk.failed_list": failed.join(",").slice(0, 63),
      "bk.failed_count": failed.length,
      // linux-ci queue counts, folded into the same summary by buildkite-status
      "bk.agents": num(d.agents),
      "bk.idle": num(d.idle),
      "bk.running": num(d.running),
      "bk.waiting": num(d.waiting),
    },
  };
}

/** @param {unknown} data */
export function parseTraffic(data) {
  const d = /** @type {any} */ (data || {});
  return {
    values: {
      "tc.days": str(d.days),
      "tc.day_count": num(d.day_count),
      "tc.target_days": num(d.target_days),
      "tc.percent": num(d.percent),
      "tc.segments": num(d.segments),
      "tc.oldest": str(d.oldest_day),
      "tc.dataset_gb": bytesToGb(d.dataset_bytes, 0),
      "tc.free_gb": bytesToGb(d.free_bytes, 0),
      "tc.target_reached": Boolean(d.target_reached),
    },
  };
}

/** @param {unknown} data */
export function parseBackupStatus(data) {
  const d = /** @type {any} */ (data || {});
  const state = d.state || {};
  const verdict = str(d.verdict || (state.ok ? "ok" : "unknown"));
  let status = "Unknown";
  if (d.suspend?.suspended) status = "Suspended";
  else if (verdict === "ok" && state.ok) status = "Backed up";
  else if (state.error) status = "Failed";
  else if (verdict === "stale") status = "Stale";
  else if (verdict) status = verdict.charAt(0).toUpperCase() + verdict.slice(1);
  return {
    values: {
      "bkup.status": status,
      "bkup.verdict": verdict,
      "bkup.age": str(d.age),
      "bkup.age_seconds": num(d.age_seconds),
      "bkup.repo_gb": Math.round(bytesToGb(state.repo_bytes, 1)),
      "bkup.snapshots": num(state.snapshots),
      "bkup.containers": num(state.containers),
      "bkup.last_success": str(state.last_success),
      "bkup.next_run": str(d.next_run?.display),
      "bkup.retention_days": num(state.snapshot_retention_days),
    },
  };
}

/**
 * Fallback parser for backup-dash's server-rendered `/tile` HTML.
 * @param {string} html
 */
export function parseBackupHtml(html) {
  const text = String(html || "");
  const strip = (/** @type {string} */ s) =>
    s
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const verdict = /data-verdict="([^"]+)"/.exec(text)?.[1] || "unknown";
  const line = /<div class="line">([\s\S]*?)<\/div>/.exec(text);
  const lineText = strip(line?.[1] || "");
  const statusMatch =
    /^(.*?)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d/.exec(
      lineText,
    );
  let status = statusMatch ? statusMatch[1].trim() : lineText;
  if (!status) status = verdict === "ok" ? "Backed up" : verdict;
  const age =
    /last\s+([0-9]+[a-z]+(?:\s+[0-9]+[a-z]+)*)\s+ago/i.exec(text)?.[1] || "";
  const ageSecondsMatch =
    /last\s+(?:(\d+)d)?\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*ago/i.exec(text);
  let ageSeconds = 0;
  if (ageSecondsMatch) {
    ageSeconds =
      num(ageSecondsMatch[1]) * 86400 +
      num(ageSecondsMatch[2]) * 3600 +
      num(ageSecondsMatch[3]) * 60;
  }
  const repoGb = /([0-9.]+)\s*GB\s+in\s+repo/i.exec(text)?.[1];
  const recover = /recover\s+to\s+[^(]*\((\d+)d\)/i.exec(text)?.[1];
  const snapshots = /(\d+)\s+snapshots?/i.exec(text)?.[1];
  return {
    values: {
      "bkup.status": status,
      "bkup.verdict": verdict,
      "bkup.age": age,
      "bkup.age_seconds": ageSeconds,
      "bkup.repo_gb": repoGb ? Number(repoGb) : 0,
      "bkup.snapshots": snapshots ? Number(snapshots) : 0,
      "bkup.containers": 0,
      "bkup.last_success": "",
      "bkup.next_run": "",
      "bkup.retention_days": recover ? Number(recover) : 0,
    },
  };
}

/** @param {unknown} data */
export function parseDevdash(data) {
  const d = /** @type {any} */ (data || {});
  const total = num(d.vm_mem_total);
  const used = num(d.vm_mem_used);
  return {
    values: {
      "dd.running": num(d.running_count),
      "dd.containers": num(d.container_count),
      "dd.vm_used_gb": bytesToGb(used, 1),
      "dd.vm_total_gb": bytesToGb(total, 1),
      "dd.vm_pct": total > 0 ? Math.round((used / total) * 100) : 0,
      "dd.footprint_gb": bytesToGb(d.devcontainer_footprint, 2),
    },
  };
}

/**
 * hostpulse (a separate poller) serves one JSON document for every box it
 * watches:
 *   { generated_at: "...", hosts: [ { name: "ryzen", cpu_pct: 34, up: true } ] }
 * Flattened to `hp.<slug>` (the name lowercased, runs of other characters
 * collapsed to "-") holding the 0-100 CPU percentage the Hostpulse screen
 * draws. A box that is down or failed to report reads 0 rather than keeping a
 * stale number, so an empty row means "nothing known".
 * @param {unknown} data
 */
export function parseHostpulse(data) {
  const hosts = /** @type {any[]} */ (/** @type {any} */ (data || {}).hosts);
  const list = Array.isArray(hosts) ? hosts : [];
  /** @type {Record<string, number>} */
  const values = { "hp.hosts": list.length };
  for (const h of list) {
    const name = str(/** @type {any} */ (h)?.name)
      .trim()
      .toLowerCase();
    if (!name) continue;
    const slug = name.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (!slug) continue;
    const up = /** @type {any} */ (h).up !== false;
    const pct = Math.max(
      0,
      Math.min(100, Math.round(num(/** @type {any} */ (h).cpu_pct))),
    );
    values[`hp.${slug}`] = up ? pct : 0;
  }
  return { values };
}

/**
 * Combine github-stats weekly.json (map of repo -> {added, deleted, net}) and
 * daily.json ({days: [{date, repos: {...}}]}) into flat values.
 * @param {unknown} weekly
 * @param {unknown} daily
 */
export function parseGithub(weekly, daily) {
  const repos = Object.entries(
    /** @type {Record<string, any>} */ (weekly || {}),
  ).filter(
    ([key, value]) =>
      key !== "generated_at" && value && typeof value === "object",
  );
  let added = 0;
  let deleted = 0;
  let net = 0;
  for (const [, r] of repos) {
    added += num(r.added);
    deleted += num(r.deleted);
    net += num(r.net);
  }
  /** @type {number[]} */
  const series = [];
  const days = Array.isArray(/** @type {any} */ (daily || null)?.days)
    ? /** @type {any[]} */ (/** @type {any} */ (daily).days)
    : [];
  for (const day of days) {
    let dayNet = 0;
    for (const r of Object.values(day.repos || {}))
      dayNet += num(/** @type {any} */ (r).net);
    series.push(dayNet);
  }
  if (series.length === 0) series.push(net);
  return {
    values: {
      "gh.net": net,
      "gh.added": added,
      "gh.deleted": deleted,
      "gh.repos": repos.length,
      "gh.daily_avg": Math.round(net / Math.max(1, series.length)),
      "gh.series": series.slice(-64),
    },
  };
}

/**
 * Fetch with a hard timeout and non-2xx -> throw.
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {number} timeoutMs
 */
async function fetchWithTimeout(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`timeout after ${timeoutMs}ms`)),
    timeoutMs,
  );
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { accept: "application/json, text/html;q=0.8, */*;q=0.5" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {number} timeoutMs
 */
async function fetchJson(fetchImpl, url, timeoutMs) {
  const text = await fetchWithTimeout(fetchImpl, url, timeoutMs);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`invalid JSON from ${url}`);
  }
}

/**
 * Read env with a default.
 * @param {Record<string, string | undefined>} env
 * @param {string} key
 * @param {string} fallback
 */
function envOr(env, key, fallback) {
  const v = env?.[key];
  return v && String(v).trim() ? String(v).trim() : fallback;
}

/**
 * Build the source definitions for a given environment.
 * @param {Record<string, string | undefined>} env
 * @param {typeof fetch} fetchImpl
 * @param {number} timeoutMs
 */
export function buildSourceDefs(env, fetchImpl, timeoutMs) {
  const deepseekUrl = envOr(
    env,
    "DEEPSEEK_URL",
    "http://192.168.1.69:8790/ui/widget.json",
  );
  // buildkite-status runs with network_mode: host and binds 127.0.0.1 only, so
  // it is reachable on loopback from a host-network process but not from a
  // bridge-networked container. Try loopback first, then the LAN address.
  const buildkiteUrl = envOr(env, "BUILDKITE_URL", "");
  const buildkiteCandidates = buildkiteUrl
    ? [buildkiteUrl]
    : ["http://127.0.0.1:8834/summary", "http://192.168.1.69:8834/summary"];
  const trafficUrl = envOr(
    env,
    "TRAFFIC_URL",
    "http://192.168.1.69:8860/retention.json",
  );
  const backupBase = envOr(
    env,
    "BACKUP_URL",
    "http://192.168.1.69:3010",
  ).replace(/\/$/, "");
  const devdashBase = envOr(
    env,
    "DEVDASH_URL",
    "http://100.77.144.14:3990",
  ).replace(/\/$/, "");
  const githubBase = envOr(
    env,
    "GITHUB_STATS_URL",
    "https://nickbrett1.github.io/github-stats/stats",
  ).replace(/\/$/, "");
  const hostpulseUrl = envOr(
    env,
    "HOSTPULSE_URL",
    "http://192.168.1.69:8792/hosts.json",
  );

  return [
    {
      key: "deepseek",
      label: "DeepSeek spent today",
      url: deepseekUrl,
      async fetch() {
        const data = await fetchJson(fetchImpl, deepseekUrl, timeoutMs);
        const parsed = parseDeepSeek(data);
        return {
          snapshot: data,
          values: parsed.values,
          history: parsed.history,
        };
      },
    },
    {
      key: "buildkite",
      label: "Buildkite builds",
      url: buildkiteCandidates[0],
      async fetch() {
        /** @type {unknown} */
        let lastErr = new Error("no buildkite URL reachable");
        for (const candidate of buildkiteCandidates) {
          try {
            const data = await fetchJson(fetchImpl, candidate, timeoutMs);
            return { snapshot: data, values: parseBuildkite(data).values };
          } catch (err) {
            lastErr = err;
          }
        }
        throw lastErr;
      },
    },
    {
      key: "traffic",
      label: "Traffic capture",
      url: trafficUrl,
      async fetch() {
        const data = await fetchJson(fetchImpl, trafficUrl, timeoutMs);
        return { snapshot: data, values: parseTraffic(data).values };
      },
    },
    {
      key: "backup",
      label: "Backup",
      url: `${backupBase}/api/status`,
      async fetch() {
        try {
          const data = await fetchJson(
            fetchImpl,
            `${backupBase}/api/status`,
            timeoutMs,
          );
          return { snapshot: data, values: parseBackupStatus(data).values };
        } catch (apiErr) {
          const html = await fetchWithTimeout(
            fetchImpl,
            `${backupBase}/tile`,
            timeoutMs,
          );
          const parsed = parseBackupHtml(html);
          return {
            snapshot: { html, fallbackFrom: String(apiErr) },
            values: parsed.values,
          };
        }
      },
    },
    {
      key: "devdash",
      label: "devdash",
      url: `${devdashBase}/api/status`,
      async fetch() {
        const data = await fetchJson(
          fetchImpl,
          `${devdashBase}/api/status`,
          timeoutMs,
        );
        return { snapshot: data, values: parseDevdash(data).values };
      },
    },
    {
      key: "hostpulse",
      label: "Host CPU",
      url: hostpulseUrl,
      async fetch() {
        const data = await fetchJson(fetchImpl, hostpulseUrl, timeoutMs);
        return { snapshot: data, values: parseHostpulse(data).values };
      },
    },
    {
      key: "github",
      label: "GitHub weekly",
      url: `${githubBase}/weekly.json`,
      async fetch() {
        const weekly = await fetchJson(
          fetchImpl,
          `${githubBase}/weekly.json`,
          timeoutMs,
        );
        let daily = null;
        try {
          daily = await fetchJson(
            fetchImpl,
            `${githubBase}/daily.json`,
            timeoutMs,
          );
        } catch {
          daily = null;
        }
        return {
          snapshot: { weekly, daily },
          values: parseGithub(weekly, daily).values,
        };
      },
    },
  ];
}

/**
 * Owns fetching, caching and the merged value map. Never throws out of
 * refreshAll: a failing source keeps its last-known values and records the error.
 */
export class SourceManager {
  /**
   * @param {{
   *   db: import('node:sqlite').DatabaseSync,
   *   env?: Record<string, string | undefined>,
   *   fetchImpl?: typeof fetch,
   *   timeoutMs?: number,
   *   intervalMs?: number,
   *   onValues?: ((values: Record<string, unknown>) => void) | null
   * }} opts
   */
  constructor({
    db,
    env = process.env,
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    intervalMs = 30000,
    onValues = null,
  }) {
    this.db = db;
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.intervalMs = intervalMs;
    this.onValues = onValues;
    this.defs = buildSourceDefs(env, fetchImpl, timeoutMs);
    /** @type {Map<string, { key: string, label: string, url: string, values: Record<string, unknown>, fetchedAt: string | null, lastAttempt: string | null, lastError: string | null }>} */
    this.state = new Map();
    for (const def of this.defs) {
      this.state.set(def.key, {
        key: def.key,
        label: def.label,
        url: def.url,
        values: {},
        fetchedAt: null,
        lastAttempt: null,
        lastError: null,
      });
    }
    /** @type {ReturnType<typeof setTimeout> | null} */
    this.timer = null;
    this.loadCached();
  }

  loadCached() {
    for (const def of this.defs) {
      const snap = getSnapshot(this.db, def.key);
      if (!snap) continue;
      const entry = this.state.get(def.key);
      if (!entry) continue;
      try {
        const data = JSON.parse(snap.json);
        entry.values = this.valuesFromSnapshot(def.key, data);
        entry.fetchedAt = snap.fetched_at;
      } catch {
        // corrupt snapshot: ignore, next refresh replaces it
      }
    }
  }

  /**
   * @param {string} key
   * @param {any} data
   */
  valuesFromSnapshot(key, data) {
    switch (key) {
      case "deepseek":
        return parseDeepSeek(data).values;
      case "buildkite":
        return parseBuildkite(data).values;
      case "traffic":
        return parseTraffic(data).values;
      case "backup":
        return data && data.html
          ? parseBackupHtml(String(data.html)).values
          : parseBackupStatus(data).values;
      case "devdash":
        return parseDevdash(data).values;
      case "hostpulse":
        return parseHostpulse(data).values;
      case "github":
        return parseGithub(data?.weekly, data?.daily).values;
      default:
        return {};
    }
  }

  /** @param {string} key */
  async refreshSource(key) {
    const def = this.defs.find((d) => d.key === key);
    if (!def) return false;
    const entry = this.state.get(key);
    if (!entry) return false;
    entry.lastAttempt = new Date().toISOString();
    try {
      /** @type {{ values: Record<string, unknown>, snapshot: unknown, history?: Record<string, number> }} */
      const result = await def.fetch();
      const at = new Date().toISOString();
      entry.values = result.values;
      entry.fetchedAt = at;
      entry.lastError = null;
      saveSnapshot(this.db, key, result.snapshot, at);
      if (result.history) {
        const day = at.slice(0, 10);
        for (const [k, v] of Object.entries(result.history)) {
          recordHistory(this.db, day, key, k, Number(v));
        }
      }
      return true;
    } catch (err) {
      entry.lastError = err instanceof Error ? err.message : String(err);
      return false;
    }
  }

  async refreshAll() {
    const results = await Promise.allSettled(
      this.defs.map((def) => this.refreshSource(def.key)),
    );
    if (
      this.onValues &&
      results.some((r) => r.status === "fulfilled" && r.value)
    ) {
      try {
        this.onValues(this.getValues());
      } catch {
        // publish failures never break the refresh loop
      }
    }
  }

  start() {
    if (this.timer) return;
    this.refreshAll().catch(() => {});
    this.timer = setInterval(() => {
      this.refreshAll().catch(() => {});
    }, this.intervalMs);
    if (typeof this.timer.unref === "function") this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Merged flat value map published to the panel. */
  getValues() {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const entry of this.state.values()) Object.assign(out, entry.values);
    return out;
  }

  /** Status for the web UI and MCP get_status. */
  getStatus(nowMs = Date.now()) {
    return [...this.state.values()].map((entry) => ({
      key: entry.key,
      label: entry.label,
      url: entry.url,
      fetchedAt: entry.fetchedAt,
      ageSeconds: entry.fetchedAt
        ? Math.max(0, Math.round((nowMs - Date.parse(entry.fetchedAt)) / 1000))
        : null,
      lastAttempt: entry.lastAttempt,
      lastError: entry.lastError,
      ok: !entry.lastError,
    }));
  }
}
