// ── Job queue ─────────────────────────────────────────────────────────────
// Bounded, durable job execution on the Redis that docker-compose already
// provisions (REDIS_URL was passed to the api service but never read until now).
//
// DESIGN: the worker runs IN-PROCESS, in the same container as the API. That is
// deliberate. Three things the current codebase relies on are process-local:
//   1. the `engineBus` EventEmitter used to deliver cancellation to a running
//      Python child (server.js spawnPython)
//   2. the `jobs[]` in-memory map
//   3. Socket.IO room delivery (emitJobUpdate)
// Moving the worker to its own container requires a Redis pub/sub bridge, a
// shared job store and the Socket.IO Redis adapter. Until then, in-process gives
// us bounded concurrency, durable records, real queue positions and ETA without
// pretending to be distributed.
//
// DEGRADATION: if REDIS_URL is unset, Redis is unreachable, or `bullmq` is not
// installed, we log once and fall back to the original fire-and-forget direct
// spawn. This keeps MODE=offline and the packaged CLI working with no Redis.

let queueEnabled = false;
let queueInitAttempted = false;
let bullmq = null;
let connection = null;
const queues = new Map(); // kind -> Queue
const workers = new Map(); // kind -> Worker
let handlers = {}; // kind -> async (jobId, payload) => void
let logger = console;

// Per-uid count of currently-executing jobs, used for plan-based fairness so one
// user cannot occupy every slot. Process-local, which is consistent with the
// in-process worker decision above.
const activeByUid = new Map();

const QUEUE_KINDS = ["convert", "peek", "download"];
const DEFAULT_CONCURRENCY = 2;
const DEFER_RETRY_MS = 2000;

function bumpActive(uid, delta) {
  if (!uid) return;
  const next = (activeByUid.get(uid) || 0) + delta;
  if (next <= 0) activeByUid.delete(uid);
  else activeByUid.set(uid, next);
}

export function getActiveCountForUid(uid) {
  return activeByUid.get(uid) || 0;
}

export function isQueueEnabled() {
  return queueEnabled;
}

/**
 * Initialise the queue. Safe to call once at boot; never throws.
 *
 * @param {object} opts
 * @param {object} opts.handlers       kind -> async (jobId, payload) => void
 * @param {function} opts.getUserLimit (uid) => max concurrent jobs for that user
 * @param {object} [opts.logger]
 * @returns {Promise<boolean>} whether the queue is enabled
 */
export async function initQueue({ handlers: handlerMap, getUserLimit, logger: log } = {}) {
  if (queueInitAttempted) return queueEnabled;
  queueInitAttempted = true;

  handlers = handlerMap || {};
  logger = log || console;

  const url = process.env.REDIS_URL;
  if (!url) {
    logger.info?.("[QUEUE] REDIS_URL not set — running in direct-spawn mode (no queue).");
    return false;
  }

  try {
    bullmq = await import("bullmq");
  } catch (err) {
    logger.warn?.(
      `[QUEUE] 'bullmq' is not installed (${err.code || err.message}) — running in direct-spawn mode. Run \`npm install\` in app/ to enable the queue.`
    );
    return false;
  }

  try {
    const { default: IORedis } = await import("ioredis");

    // maxRetriesPerRequest must be null for BullMQ blocking commands.
    connection = new IORedis(url, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      retryStrategy: (times) => Math.min(times * 200, 5000),
    });

    // Fail fast at boot rather than hanging: if Redis is not reachable within a
    // few seconds, degrade instead of leaving requests queued forever.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Redis connection timed out after 5s")), 5000);
      connection.once("ready", () => {
        clearTimeout(timer);
        resolve();
      });
      connection.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const { Queue, Worker, DelayedError } = bullmq;
    const concurrency = Math.max(1, Number(process.env.QUEUE_CONCURRENCY) || DEFAULT_CONCURRENCY);

    for (const kind of QUEUE_KINDS) {
      const name = `imdaa:${kind}`;
      queues.set(
        kind,
        new Queue(name, {
          connection,
          defaultJobOptions: {
            // Keep a bounded history so the Redis instance cannot grow forever.
            removeOnComplete: { age: 24 * 3600, count: 500 },
            removeOnFail: { age: 7 * 24 * 3600, count: 500 },
            attempts: 1, // conversions are not idempotent — never silently retry
          },
        })
      );

      const worker = new Worker(
        name,
        async (job, token) => {
          const { appJobId, payload, uid } = job.data || {};
          const limit = typeof getUserLimit === "function" ? getUserLimit(uid) : Infinity;

          // Plan-based fairness: if this user is already at their cap, push the
          // job back to delayed so another user's work can proceed.
          if (Number.isFinite(limit) && getActiveCountForUid(uid) >= limit) {
            await job.moveToDelayed(Date.now() + DEFER_RETRY_MS, token);
            throw new DelayedError();
          }

          const handler = handlers[kind];
          if (typeof handler !== "function") {
            throw new Error(`No handler registered for queue kind '${kind}'`);
          }

          bumpActive(uid, 1);
          try {
            await handler(appJobId, payload);
          } finally {
            bumpActive(uid, -1);
          }
        },
        { connection, concurrency }
      );

      worker.on("failed", (job, err) => {
        // DelayedError is control flow, not a failure.
        if (err instanceof DelayedError || err?.name === "DelayedError") return;
        logger.error?.(
          `[QUEUE] ${kind} job ${job?.data?.appJobId || job?.id} failed: ${err?.message}`
        );
      });

      workers.set(kind, worker);
    }

    queueEnabled = true;
    logger.info?.(`[QUEUE] Enabled (concurrency ${concurrency}) on ${url.replace(/\/\/.*@/, "//")}`);
    return true;
  } catch (err) {
    logger.warn?.(
      `[QUEUE] Redis unavailable (${err.message}) — running in direct-spawn mode. Jobs will execute immediately without queueing.`
    );
    queueEnabled = false;
    try {
      await connection?.quit();
    } catch (_) {}
    connection = null;
    queues.clear();
    workers.clear();
    return false;
  }
}

function bullJobId(kind, appJobId) {
  return `${kind}:${appJobId}`;
}

/**
 * Enqueue a job, or run it immediately when the queue is disabled.
 *
 * Returns { queued: boolean, position: number|null }. Callers should not await
 * completion — this resolves once the job is accepted, matching the original
 * fire-and-forget contract.
 */
export async function enqueue(kind, appJobId, payload = {}, { uid = null } = {}) {
  const handler = handlers[kind];

  if (!queueEnabled) {
    // Preserve the original behaviour exactly: fire and forget.
    if (typeof handler === "function") {
      void Promise.resolve(handler(appJobId, payload)).catch((err) => {
        logger.error?.(`[QUEUE] direct-spawn ${kind} ${appJobId} failed: ${err?.message}`);
      });
    }
    return { queued: false, position: null };
  }

  const queue = queues.get(kind);
  if (!queue) {
    throw new Error(`Unknown queue kind '${kind}'`);
  }

  await queue.add(
    kind,
    { appJobId, payload, uid },
    { jobId: bullJobId(kind, appJobId) } // idempotent: re-adding the same job is a no-op
  );

  const position = await getQueuePosition(kind, appJobId);
  return { queued: true, position };
}

/**
 * 1-based position among waiting jobs, or null when the job is not waiting
 * (already running, finished, or the queue is disabled).
 */
export async function getQueuePosition(kind, appJobId) {
  if (!queueEnabled) return null;
  const queue = queues.get(kind);
  if (!queue) return null;

  try {
    const target = bullJobId(kind, appJobId);
    const waiting = await queue.getWaiting(0, 500);
    const idx = waiting.findIndex((j) => j.id === target);
    return idx === -1 ? null : idx + 1;
  } catch (err) {
    logger.error?.(`[QUEUE] getQueuePosition failed: ${err.message}`);
    return null;
  }
}

/**
 * Is this job known to the queue as waiting, delayed or active?
 * Used by cleanupStuckJobs() so a redeploy does not force-fail queued work.
 */
export async function isJobPending(appJobId) {
  if (!queueEnabled) return false;

  for (const [kind, queue] of queues) {
    try {
      const job = await queue.getJob(bullJobId(kind, appJobId));
      if (!job) continue;
      const state = await job.getState();
      if (["waiting", "waiting-children", "delayed", "active", "prioritized"].includes(state)) {
        return true;
      }
    } catch (_) {
      // A queue-level error must not cause a false "pending" verdict.
    }
  }
  return false;
}

/**
 * Remove a job that has not started yet.
 * Returns true if it was removed before running (so the caller knows whether it
 * still needs to signal a live Python child via engineBus).
 */
export async function removeIfWaiting(appJobId) {
  if (!queueEnabled) return false;

  for (const [kind, queue] of queues) {
    try {
      const job = await queue.getJob(bullJobId(kind, appJobId));
      if (!job) continue;
      const state = await job.getState();
      if (["waiting", "waiting-children", "delayed", "prioritized"].includes(state)) {
        await job.remove();
        return true;
      }
    } catch (err) {
      logger.error?.(`[QUEUE] removeIfWaiting failed for ${appJobId}: ${err.message}`);
    }
  }
  return false;
}

/** Close workers and the Redis connection for a clean shutdown. */
export async function shutdownQueue() {
  if (!queueEnabled) return;
  try {
    await Promise.all([...workers.values()].map((w) => w.close()));
    await Promise.all([...queues.values()].map((q) => q.close()));
    await connection?.quit();
  } catch (err) {
    logger.error?.(`[QUEUE] shutdown error: ${err.message}`);
  } finally {
    queueEnabled = false;
    workers.clear();
    queues.clear();
    connection = null;
  }
}
