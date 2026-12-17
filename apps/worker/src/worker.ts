import { resolve } from "node:path";
import { Worker } from "bullmq";
import { EcomRepository, LocalAssetStore, SecretBox, SuiteCatalog, openDatabase, resolveDataDir } from "@ecomgen/core";
import { createJobQueue, createRedisConnection, enqueue, queueKindForJobType, type EcomJobPayload, QUEUE_NAME, RedisProjectEventBus } from "@ecomgen/jobs";
import { VisionDerivativeCache } from "./vision-cache.js";
import { createWorkerContext, type WorkerContext } from "./context.js";
import { executeJob } from "./execute.js";

const masterKey = process.env.ECOMGEN_MASTER_KEY;
if (!masterKey) throw new Error("ECOMGEN_MASTER_KEY must be a base64-encoded 32-byte key");
const projectRoot = resolve(import.meta.dirname, "../../..");
const dataDir = resolveDataDir(process.env.ECOMGEN_DATA_DIR, projectRoot);
const repository = new EcomRepository(openDatabase(resolve(dataDir, "ecomgen.sqlite")));
const suiteCatalog = new SuiteCatalog({ dataDir, repository });
await suiteCatalog.refresh();
const storage = new LocalAssetStore(dataDir); await storage.initialize();
const visionCache = new VisionDerivativeCache(dataDir); await visionCache.initialize();
const secrets = new SecretBox(masterKey);
const redis = createRedisConnection(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
const events = new RedisProjectEventBus(redis.duplicate(), redis.duplicate());
const recoveryRedis = redis.duplicate();
const recoveryQueue = createJobQueue(recoveryRedis);
const executionRedis = redis.duplicate();
const executionQueue = createJobQueue(executionRedis);
async function cleanupExpiredEditReferences(): Promise<void> {
  for (const asset of repository.listExpiredEditReferenceAssets()) { await storage.delete(asset.storagePath); repository.deleteEditReferenceAsset(asset.id); }
}
await cleanupExpiredEditReferences();
const referenceCleanupTimer = setInterval(() => { void cleanupExpiredEditReferences(); }, 60 * 60 * 1000);
referenceCleanupTimer.unref();
// 进程异常退出后，数据库中的 RUNNING 任务会被重新置为 QUEUED 并再次交给 BullMQ。
for (const recovered of repository.recoverInterruptedJobs()) await enqueue(recoveryQueue, { jobId: recovered.id, kind: queueKindForJobType(recovered.type) });
await recoveryQueue.close();
await recoveryRedis.quit();

const ctx: WorkerContext = createWorkerContext({ repository, suiteCatalog, storage, visionCache, secrets, events, executionQueue });

const worker = new Worker<EcomJobPayload>(QUEUE_NAME, (job) => executeJob(ctx, job), { connection: redis, concurrency: Number(process.env.WORKER_CONCURRENCY ?? 2) });

async function enqueuePendingSeries(): Promise<void> {
  for (const pending of repository.listPendingSeriesJobs()) {
    await enqueue(executionQueue, { jobId: pending.id, kind: queueKindForJobType(pending.type) });
  }
}
await enqueuePendingSeries();
const seriesQueueTimer = setInterval(() => {
  void enqueuePendingSeries().catch((error: unknown) => console.error("Unable to reconcile queued reference series jobs", error));
}, 10_000);
seriesQueueTimer.unref();

worker.on("failed", (job, error) => { console.error(`Queue job ${job?.id ?? "unknown"} failed: ${error instanceof Error ? error.message : String(error)}`); });
// 进程存活不等于已在消费：未连接队列时入队的任务只会静默等待。启动日志是 e2e 与运维
// 唯一可观察的就绪信号，Mock E2E 依赖这一行判定可以开始提交任务。
await worker.waitUntilReady();
console.log("ecomgen worker ready");
async function stop(): Promise<void> { clearInterval(referenceCleanupTimer); clearInterval(seriesQueueTimer); await worker.close(); await executionQueue.close(); await executionRedis.quit(); await events.close(); await redis.quit(); }
process.once("SIGINT", () => { void stop().then(() => process.exit(0)); });
process.once("SIGTERM", () => { void stop().then(() => process.exit(0)); });
