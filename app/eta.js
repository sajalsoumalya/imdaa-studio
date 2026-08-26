// ── Job ETA estimation ────────────────────────────────────────────────────
// Progress events carry {done, total}. We convert that into a remaining-seconds
// estimate using an exponentially weighted moving average of throughput, so a
// single slow or fast chunk does not make the countdown jump around.
//
// Deliberately NOT a simple (elapsed / done) * remaining average: IMDAA chunks
// vary a lot in cost (different variables, different file sizes), and a plain
// average keeps dragging early-run slowness into a late-run estimate.

const DEFAULT_ALPHA = 0.3;

// Below this many samples the rate is too noisy to show a number the user would
// trust, so we report null and the UI shows no countdown rather than a wild one.
const MIN_SAMPLES_FOR_ETA = 3;

/**
 * Fold a progress observation into the job's ETA state, mutating the job.
 *
 * Stores `_etaState` (internal, not persisted) and sets the public
 * `throughput` (items/sec) and `etaSeconds` fields.
 *
 * @param {object} job    live job object
 * @param {number} done   items completed so far
 * @param {number} total  total items, or 0/undefined if unknown
 * @param {number} nowMs  timestamp; injected so tests are deterministic
 * @param {object} [opts]
 * @param {number} [opts.alpha] EWMA smoothing factor (0-1]; higher = more reactive
 * @returns {{throughput: number|null, etaSeconds: number|null}}
 */
export function updateEta(job, done, total, nowMs = Date.now(), opts = {}) {
  const alpha = Number.isFinite(opts.alpha) ? opts.alpha : DEFAULT_ALPHA;

  const safeDone = Number.isFinite(done) && done >= 0 ? done : 0;
  const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;

  let state = job._etaState;

  // First observation, or the job restarted / went backwards (a restart resets
  // done to 0): (re)seed rather than computing a nonsense negative rate.
  if (!state || safeDone < state.lastDone) {
    job._etaState = { lastDone: safeDone, lastAt: nowMs, rate: null, samples: 0 };
    job.throughput = null;
    job.etaSeconds = null;
    return { throughput: null, etaSeconds: null };
  }

  const deltaItems = safeDone - state.lastDone;
  const deltaMs = nowMs - state.lastAt;

  // Ignore no-op events (a duplicate progress emit, or two events in the same
  // millisecond) — dividing by ~0 would produce an absurd rate.
  if (deltaItems <= 0 || deltaMs <= 0) {
    return {
      throughput: job.throughput ?? null,
      etaSeconds: job.etaSeconds ?? null,
    };
  }

  const instantRate = deltaItems / (deltaMs / 1000); // items per second
  const rate = state.rate === null ? instantRate : alpha * instantRate + (1 - alpha) * state.rate;
  const samples = state.samples + 1;

  job._etaState = { lastDone: safeDone, lastAt: nowMs, rate, samples };

  const throughput = Number.isFinite(rate) && rate > 0 ? Number(rate.toFixed(4)) : null;
  job.throughput = throughput;

  let etaSeconds = null;
  if (throughput && safeTotal > 0 && samples >= MIN_SAMPLES_FOR_ETA) {
    const remaining = Math.max(0, safeTotal - safeDone);
    etaSeconds = Math.round(remaining / throughput);
  }
  job.etaSeconds = etaSeconds;

  return { throughput, etaSeconds };
}

/** Clear ETA state — call when a job completes, restarts, or is cancelled. */
export function resetEta(job) {
  if (!job) return;
  delete job._etaState;
  job.throughput = null;
  job.etaSeconds = null;
}

/** Compact human string for the dashboard: 45s / 4m 10s / 1h 12m. */
export function formatEta(etaSeconds) {
  if (!Number.isFinite(etaSeconds) || etaSeconds < 0) return null;
  if (etaSeconds < 60) return `${Math.round(etaSeconds)}s`;

  const minutes = Math.floor(etaSeconds / 60);
  const seconds = Math.round(etaSeconds % 60);
  if (minutes < 60) return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes ? `${hours}h ${remMinutes}m` : `${hours}h`;
}
