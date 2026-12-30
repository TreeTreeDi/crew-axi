import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  allocateDeliveryVersion,
  applyDeliveryOutcome,
  computeInboxRequired,
  findDeliveryRoot,
  nextDeliveryVersion,
  readLatestPointer,
  suggestedManagerActions,
  validateDelivery,
} from "../src/delivery.js";
import { ensureStarterSops, snapshotSopForJob } from "../src/sops.js";
import { JobStore } from "../src/store.js";
import type { DeliveryRecord, JobRecord, SopDeliveryMode } from "../src/types.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-delivery-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function writeShot(versionDir: string, name = "ui.png"): string {
  const dir = join(versionDir, "screenshots");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, "png");
  return `screenshots/${name}`;
}

function baseDelivery(overrides: Partial<DeliveryRecord> = {}): Record<string, unknown> {
  return {
    version: 1,
    summary: "Shipped the toggle",
    status: "ready",
    created_at: "2026-12-25T08:00:00.000Z",
    ...overrides,
  };
}

function developmentDelivery(versionDir: string, overrides: Partial<DeliveryRecord> = {}): Record<string, unknown> {
  const shot = writeShot(versionDir);
  return baseDelivery({
    dev_url: "http://localhost:5173",
    screenshots: [{ path: shot, label: "toggle" }],
    ...overrides,
  });
}

const developmentSop = { requires: ["screenshots", "dev_url"] };
const reviewSop = { requires: [] as string[] };

function seedSopJob(
  store: JobStore,
  opts: {
    sopId?: string;
    deliveryMode?: SopDeliveryMode;
    version?: number;
    cwd?: string;
  } = {},
): JobRecord {
  const id = store.nextJobId();
  const promptPath = store.writePrompt(id, "task");
  const job: JobRecord = {
    id,
    tier: "low",
    prompt: "task",
    prompt_path: promptPath,
    output_path: store.outputPath(id),
    cwd: opts.cwd ?? store.stateDir,
    mode: "session",
    read_only: false,
    timeout: 120,
    created_at: "2026-12-25T08:00:00.000Z",
    status: "done",
    attempts: [],
    sop_id: opts.sopId ?? "development",
    sop_name: "Development",
    sop_delivery_mode: opts.deliveryMode ?? "inbox",
    delivery_status: "pending",
    delivery_version: opts.version ?? 1,
    inbox_required: false,
  };
  store.saveJob(job);
  return job;
}

describe("validateDelivery schema", () => {
  it("accepts a complete development delivery that satisfies SOP requires", () => {
    const dir = makeTempDir();
    const versionDir = join(dir, "v1");
    mkdirSync(join(versionDir, "screenshots"), { recursive: true });
    const payload = developmentDelivery(versionDir);
    const result = validateDelivery(payload, developmentSop, { versionDir, expectedVersion: 1 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.delivery.summary).toBe("Shipped the toggle");
      expect(result.delivery.dev_url).toBe("http://localhost:5173");
      expect(result.delivery.screenshots).toHaveLength(1);
    }
  });

  it("accepts a review delivery with empty requires and no screenshots", () => {
    const dir = makeTempDir();
    const versionDir = join(dir, "v1");
    mkdirSync(versionDir, { recursive: true });
    const result = validateDelivery(baseDelivery(), reviewSop, { versionDir, expectedVersion: 1 });
    expect(result.ok).toBe(true);
  });

  it("rejects missing or empty required fields", () => {
    const dir = makeTempDir();
    const versionDir = join(dir, "v1");
    mkdirSync(versionDir, { recursive: true });
    expect(validateDelivery("nope", reviewSop, { versionDir }).ok).toBe(false);
    expect(validateDelivery(baseDelivery({ version: 0 }), reviewSop, { versionDir }).ok).toBe(false);
    expect(validateDelivery(baseDelivery({ version: 1.5 }), reviewSop, { versionDir }).ok).toBe(false);
    expect(validateDelivery(baseDelivery({ summary: "  " }), reviewSop, { versionDir }).ok).toBe(false);
    expect(validateDelivery(baseDelivery({ status: "partial" as never }), reviewSop, { versionDir }).ok).toBe(false);
    expect(validateDelivery(baseDelivery({ created_at: "yesterday" }), reviewSop, { versionDir }).ok).toBe(false);
    const versionMismatch = validateDelivery(baseDelivery({ version: 2 }), reviewSop, {
      versionDir,
      expectedVersion: 1,
    });
    expect(versionMismatch.ok).toBe(false);
    if (!versionMismatch.ok) expect(versionMismatch.errors.join(" ")).toMatch(/version must be 1/);
  });

  it("requires at least one existing screenshot file when SOP lists screenshots", () => {
    const dir = makeTempDir();
    const versionDir = join(dir, "v1");
    mkdirSync(join(versionDir, "screenshots"), { recursive: true });
    const missing = validateDelivery(
      baseDelivery({
        dev_url: "http://localhost:5173",
        screenshots: [{ path: "screenshots/missing.png" }],
      }),
      developmentSop,
      { versionDir },
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors.join(" ")).toMatch(/does not exist|screenshots/);

    const empty = validateDelivery(
      baseDelivery({
        dev_url: "http://localhost:5173",
        screenshots: [],
      }),
      developmentSop,
      { versionDir },
    );
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.errors.join(" ")).toMatch(/screenshots/);
  });

  it("rejects an invalid or non-localhost dev_url", () => {
    const dir = makeTempDir();
    const versionDir = join(dir, "v1");
    mkdirSync(join(versionDir, "screenshots"), { recursive: true });
    writeShot(versionDir);
    const invalid = validateDelivery(
      developmentDelivery(versionDir, { dev_url: "http://example.com" }),
      developmentSop,
      { versionDir },
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.errors.join(" ")).toMatch(/dev_url/);

    const ftp = validateDelivery(
      developmentDelivery(versionDir, { dev_url: "ftp://localhost:21" }),
      developmentSop,
      { versionDir },
    );
    expect(ftp.ok).toBe(false);
  });

  it("rejects screenshot path traversal and absolute paths outside allowed roots", () => {
    const dir = makeTempDir();
    const versionDir = join(dir, "v1");
    mkdirSync(join(versionDir, "screenshots"), { recursive: true });
    const outside = join(dir, "secret.png");
    writeFileSync(outside, "nope");

    const traversal = validateDelivery(
      developmentDelivery(versionDir, {
        screenshots: [{ path: "../secret.png" }],
      }),
      developmentSop,
      { versionDir },
    );
    expect(traversal.ok).toBe(false);
    if (!traversal.ok) expect(traversal.errors.join(" ")).toMatch(/escapes/);

    const absolute = validateDelivery(
      developmentDelivery(versionDir, {
        screenshots: [{ path: outside }],
      }),
      developmentSop,
      { versionDir },
    );
    expect(absolute.ok).toBe(false);
    if (!absolute.ok) expect(absolute.errors.join(" ")).toMatch(/escapes/);
  });

  it("allows a screenshot that lives in the job cwd and requires checks when listed", () => {
    const dir = makeTempDir();
    const versionDir = join(dir, "v1");
    const cwd = join(dir, "work");
    mkdirSync(versionDir, { recursive: true });
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, "shot.png"), "png");
    const result = validateDelivery(
      baseDelivery({
        screenshots: [{ path: "shot.png" }],
        checks: [{ name: "typecheck", status: "pass" }],
      }),
      { requires: ["screenshots", "checks"] },
      { versionDir, cwd },
    );
    expect(result.ok).toBe(true);

    const missingChecks = validateDelivery(
      baseDelivery({ screenshots: [{ path: "shot.png" }] }),
      { requires: ["tests"] },
      { versionDir, cwd },
    );
    expect(missingChecks.ok).toBe(false);
    if (!missingChecks.ok) expect(missingChecks.errors.join(" ")).toMatch(/checks/);
  });
});

describe("inbox_required matrix", () => {
  it("maps delivery_mode and delivery_status to inbox_required", () => {
    const rows: Array<{
      mode: SopDeliveryMode;
      status: Parameters<typeof computeInboxRequired>[1];
      expected: boolean;
    }> = [
      { mode: "direct", status: "delivered", expected: false },
      { mode: "direct", status: "blocked", expected: false },
      { mode: "direct", status: "validation_failed", expected: false },
      { mode: "inbox", status: "delivered", expected: true },
      { mode: "inbox", status: "blocked", expected: true },
      { mode: "inbox", status: "validation_failed", expected: false },
      { mode: "inbox", status: "pending", expected: false },
      { mode: "on_demand", status: "delivered", expected: false },
      { mode: "on_demand", status: "blocked", expected: true },
      { mode: "on_demand", status: "validation_failed", expected: false },
    ];
    for (const row of rows) {
      expect(computeInboxRequired(row.mode, row.status), `${row.mode}/${row.status}`).toBe(row.expected);
    }
  });
});

describe("versioned delivery storage", () => {
  it("allocates v1 then v2 under jobs/<id>/deliveries and updates latest", () => {
    const home = makeTempDir();
    const store = new JobStore({ stateDir: join(home, "state") });
    store.ensureDirs();
    const v1 = allocateDeliveryVersion(store, "c-1", 1);
    expect(v1.version).toBe(1);
    expect(v1.versionDir.endsWith(`${join("c-1", "deliveries", "v1")}`)).toBe(true);
    expect(existsSync(join(v1.versionDir, "screenshots"))).toBe(true);
    expect(existsSync(join(v1.versionDir, "artifacts"))).toBe(true);
    expect(readLatestPointer(store, "c-1")).toBe(1);
    writeFileSync(v1.deliveryJsonPath, JSON.stringify(baseDelivery()), "utf8");

    const v2 = allocateDeliveryVersion(store, "c-1");
    expect(v2.version).toBe(2);
    expect(nextDeliveryVersion(store, "c-1")).toBe(3);
    expect(existsSync(v1.deliveryJsonPath)).toBe(true);
    expect(existsSync(v2.versionDir)).toBe(true);
    expect(readLatestPointer(store, "c-1")).toBe(2);
    expect(existsSync(store.deliveryJsonPath("c-1", 1))).toBe(true);
  });

  it("can allocate v2 without moving the latest pointer", () => {
    const home = makeTempDir();
    const store = new JobStore({ stateDir: join(home, "state") });
    store.ensureDirs();
    allocateDeliveryVersion(store, "c-1", 1);
    expect(readLatestPointer(store, "c-1")).toBe(1);
    const v2 = allocateDeliveryVersion(store, "c-1", undefined, { updateLatest: false });
    expect(v2.version).toBe(2);
    expect(existsSync(v2.versionDir)).toBe(true);
    expect(readLatestPointer(store, "c-1")).toBe(1);
  });
});

describe("applyDeliveryOutcome", () => {
  it("sets delivered + inbox_required for a valid inbox SOP delivery", () => {
    const home = makeTempDir();
    const store = new JobStore({ homeDir: home, stateDir: join(home, "state") });
    ensureStarterSops({ homeDir: home, cwd: home });
    const job = seedSopJob(store);
    snapshotSopForJob("development", job.id, store, { homeDir: home, cwd: home });
    const allocated = allocateDeliveryVersion(store, job.id, 1);
    writeFileSync(
      allocated.deliveryJsonPath,
      JSON.stringify(developmentDelivery(allocated.versionDir)),
      "utf8",
    );

    applyDeliveryOutcome(job, store);
    expect(job.status).toBe("done");
    expect(job.delivery_status).toBe("delivered");
    expect(job.delivery_version).toBe(1);
    expect(job.delivery_errors).toBeUndefined();
    expect(job.inbox_required).toBe(true);
  });

  it("sets validation_failed when delivery.json is missing", () => {
    const home = makeTempDir();
    const store = new JobStore({ homeDir: home, stateDir: join(home, "state") });
    ensureStarterSops({ homeDir: home, cwd: home });
    const job = seedSopJob(store);
    snapshotSopForJob("development", job.id, store, { homeDir: home, cwd: home });
    allocateDeliveryVersion(store, job.id, 1);

    applyDeliveryOutcome(job, store);
    expect(job.status).toBe("done");
    expect(job.delivery_status).toBe("validation_failed");
    expect(job.delivery_errors?.some((e) => /missing/i.test(e))).toBe(true);
    expect(job.inbox_required).toBe(false);
  });

  it("maps blocked / needs_decision onto delivery_status blocked with the inbox_required matrix", () => {
    const home = makeTempDir();
    const store = new JobStore({ homeDir: home, stateDir: join(home, "state") });
    ensureStarterSops({ homeDir: home, cwd: home });

    const blocked = seedSopJob(store, { deliveryMode: "on_demand" });
    snapshotSopForJob("development", blocked.id, store, {
      homeDir: home,
      cwd: home,
      deliveryMode: "on_demand",
    });
    const allocated = allocateDeliveryVersion(store, blocked.id, 1);
    writeFileSync(
      allocated.deliveryJsonPath,
      JSON.stringify(
        developmentDelivery(allocated.versionDir, {
          status: "needs_decision",
          summary: "Need a product call",
        }),
      ),
      "utf8",
    );
    applyDeliveryOutcome(blocked, store);
    expect(blocked.delivery_status).toBe("blocked");
    expect(blocked.inbox_required).toBe(true);

    const direct = seedSopJob(store, { sopId: "review", deliveryMode: "direct" });
    snapshotSopForJob("review", direct.id, store, { homeDir: home, cwd: home });
    const reviewDir = allocateDeliveryVersion(store, direct.id, 1);
    writeFileSync(reviewDir.deliveryJsonPath, JSON.stringify(baseDelivery()), "utf8");
    applyDeliveryOutcome(direct, store);
    expect(direct.delivery_status).toBe("delivered");
    expect(direct.inbox_required).toBe(false);
  });

  it("leaves non-SOP jobs untouched", () => {
    const home = makeTempDir();
    const store = new JobStore({ stateDir: join(home, "state") });
    const id = store.nextJobId();
    const job: JobRecord = {
      id,
      tier: "low",
      prompt: "plain",
      prompt_path: store.writePrompt(id, "plain"),
      output_path: store.outputPath(id),
      cwd: home,
      mode: "exec",
      read_only: true,
      timeout: 30,
      created_at: "2026-12-25T08:00:00.000Z",
      status: "done",
      attempts: [],
    };
    store.saveJob(job);
    const before = JSON.stringify(job);
    applyDeliveryOutcome(job, store);
    expect(JSON.stringify(job)).toBe(before);
    expect(job.delivery_status).toBeUndefined();
    expect(existsSync(store.deliveriesDir(id))).toBe(false);
    const raw = JSON.parse(readFileSync(store.jobPath(id), "utf8")) as Record<string, unknown>;
    expect("delivery_status" in raw).toBe(false);
  });
});

describe("findDeliveryRoot and suggestedManagerActions", () => {
  it("walks parent_job_id to the SOP root", () => {
    const home = makeTempDir();
    const store = new JobStore({ stateDir: join(home, "state") });
    const root = seedSopJob(store);
    const child: JobRecord = {
      ...root,
      id: "c-follow",
      parent_job_id: root.id,
      kind: "revise",
      prompt_path: store.writePrompt("c-follow", "revise"),
      output_path: store.outputPath("c-follow"),
    };
    store.saveJob(child);
    expect(findDeliveryRoot(child, store)?.id).toBe(root.id);
    expect(findDeliveryRoot(root, store)?.id).toBe(root.id);
  });

  it("suggests accept/revise after a delivered SOP job", () => {
    const home = makeTempDir();
    const store = new JobStore({ stateDir: join(home, "state") });
    const job = seedSopJob(store);
    job.delivery_status = "delivered";
    const next = suggestedManagerActions(job);
    expect(next.some((s) => s.startsWith("crew-axi accept"))).toBe(true);
    expect(next.some((s) => s.startsWith("crew-axi revise"))).toBe(true);
  });
});
