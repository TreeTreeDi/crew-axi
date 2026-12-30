import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AxiError } from "axi-sdk-js";
import type { AutomationRecord, JobRecord, TraceEvent } from "./types.js";

const JOB_DIR_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function assertSafeJobId(id: string): string {
  if (
    !JOB_DIR_ID_PATTERN.test(id) ||
    id.includes("..") ||
    id.includes("/") ||
    id.includes("\\")
  ) {
    throw new AxiError(`Invalid job id "${id}"`, "VALIDATION_ERROR");
  }
  return id;
}

function assertPositiveInt(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new AxiError(`Invalid ${label} "${value}"`, "VALIDATION_ERROR");
  }
  return value;
}

export interface StoreOptions {
  stateDir?: string;
  homeDir?: string;
}

export function getStateDir(options?: StoreOptions): string {
  if (options?.stateDir) return options.stateDir;
  if (process.env.CREW_AXI_STATE_DIR) return process.env.CREW_AXI_STATE_DIR;
  const home = options?.homeDir ?? process.env.HOME ?? homedir();
  return join(home, ".local", "state", "crew-axi");
}

export class JobStore {
  readonly stateDir: string;
  readonly jobsDir: string;
  readonly promptsDir: string;
  readonly outputsDir: string;
  readonly tracesDir: string;
  readonly automationsDir: string;
  private readonly counterPath: string;

  constructor(options?: StoreOptions) {
    this.stateDir = getStateDir(options);
    this.jobsDir = join(this.stateDir, "jobs");
    this.promptsDir = join(this.stateDir, "prompts");
    this.outputsDir = join(this.stateDir, "outputs");
    this.tracesDir = join(this.stateDir, "traces");
    this.automationsDir = join(this.stateDir, "automations");
    this.counterPath = join(this.stateDir, "counter.json");
  }

  ensureDirs(): void {
    mkdirSync(this.jobsDir, { recursive: true });
    mkdirSync(this.promptsDir, { recursive: true });
    mkdirSync(this.outputsDir, { recursive: true });
    mkdirSync(this.tracesDir, { recursive: true });
    mkdirSync(this.automationsDir, { recursive: true });
  }

  nextJobId(): string {
    this.ensureDirs();
    let seq = 0;
    if (existsSync(this.counterPath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.counterPath, "utf8")) as { seq?: number };
        if (typeof parsed.seq === "number" && Number.isFinite(parsed.seq)) {
          seq = parsed.seq;
        }
      } catch {
        // Recover from corrupted counter by scanning existing jobs
        seq = this.maxExistingSeq();
      }
    } else {
      seq = this.maxExistingSeq();
    }
    const next = seq + 1;
    writeFileSync(this.counterPath, JSON.stringify({ seq: next }), "utf8");
    return `c-${next}`;
  }

  nextBatchId(): string {
    this.ensureDirs();
    const batchCounterPath = join(this.stateDir, "batch-counter.json");
    let seq = 0;
    if (existsSync(batchCounterPath)) {
      try {
        const parsed = JSON.parse(readFileSync(batchCounterPath, "utf8")) as { seq?: number };
        if (typeof parsed.seq === "number" && Number.isFinite(parsed.seq)) {
          seq = parsed.seq;
        }
      } catch {
        seq = 0;
      }
    }
    const next = seq + 1;
    writeFileSync(batchCounterPath, JSON.stringify({ seq: next }), "utf8");
    return `b-${next}`;
  }

  listJobsByBatch(batchId: string): JobRecord[] {
    return this.listJobs()
      .filter((j) => j.batch_id === batchId)
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }

  private maxExistingSeq(): number {
    if (!existsSync(this.jobsDir)) return 0;
    let max = 0;
    for (const file of readdirSync(this.jobsDir)) {
      const m = /^c-(\d+)\.json$/.exec(file);
      if (m) {
        const n = Number.parseInt(m[1], 10);
        if (n > max) max = n;
      }
    }
    return max;
  }

  jobPath(id: string): string {
    return join(this.jobsDir, `${id}.json`);
  }

  /** Per-job work directory: `jobs/<id>/` (sibling of `jobs/<id>.json`). */
  jobWorkDir(id: string): string {
    return join(this.jobsDir, assertSafeJobId(id));
  }

  /** `jobs/<id>/deliveries/` */
  deliveriesDir(id: string): string {
    return join(this.jobWorkDir(id), "deliveries");
  }

  /** `jobs/<id>/deliveries/v<N>/` */
  deliveryVersionDir(id: string, version: number): string {
    return join(this.deliveriesDir(id), `v${assertPositiveInt(version, "delivery version")}`);
  }

  /** `jobs/<id>/deliveries/v<N>/delivery.json` */
  deliveryJsonPath(id: string, version: number): string {
    return join(this.deliveryVersionDir(id, version), "delivery.json");
  }

  /** Pointer file `jobs/<id>/deliveries/latest` containing `v<N>`. */
  latestDeliveryPointer(id: string): string {
    return join(this.deliveriesDir(id), "latest");
  }

  /** Tracked detached preview: `jobs/<id>/dev-server.json`. */
  devServerPath(id: string): string {
    return join(this.jobWorkDir(id), "dev-server.json");
  }

  /** Detached preview logs: `jobs/<id>/dev.log`. */
  devLogPath(id: string): string {
    return join(this.jobWorkDir(id), "dev.log");
  }

  promptPath(id: string): string {
    return join(this.promptsDir, `${id}.txt`);
  }

  outputPath(id: string): string {
    return join(this.outputsDir, `${id}.txt`);
  }

  tracePath(id: string): string {
    return join(this.tracesDir, `${id}.jsonl`);
  }

  appendTrace(id: string, event: TraceEvent): void {
    this.ensureDirs();
    appendFileSync(this.tracePath(id), `${JSON.stringify(event)}\n`, "utf8");
  }

  readTrace(id: string): TraceEvent[] {
    const file = this.tracePath(id);
    if (!existsSync(file)) return [];
    const lines = readFileSync(file, "utf8").split("\n");
    const events: TraceEvent[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        events.push(JSON.parse(trimmed) as TraceEvent);
      } catch {
        // Ignore corrupt trace lines
      }
    }
    return events;
  }

  writePrompt(id: string, prompt: string): string {
    this.ensureDirs();
    const file = this.promptPath(id);
    writeFileSync(file, prompt, "utf8");
    return file;
  }

  writeOutput(id: string, output: string): string {
    this.ensureDirs();
    const file = this.outputPath(id);
    writeFileSync(file, output, "utf8");
    return file;
  }

  readOutput(job: JobRecord): string | undefined {
    if (existsSync(job.output_path)) {
      return readFileSync(job.output_path, "utf8");
    }
    return undefined;
  }

  saveJob(job: JobRecord): void {
    this.ensureDirs();
    writeFileSync(this.jobPath(job.id), JSON.stringify(job, null, 2), "utf8");
  }

  getJob(id: string): JobRecord | undefined {
    const file = this.jobPath(id);
    if (!existsSync(file)) return undefined;
    return JSON.parse(readFileSync(file, "utf8")) as JobRecord;
  }

  listJobs(): JobRecord[] {
    if (!existsSync(this.jobsDir)) return [];
    const jobs: JobRecord[] = [];
    for (const file of readdirSync(this.jobsDir)) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = readFileSync(join(this.jobsDir, file), "utf8");
        jobs.push(JSON.parse(raw) as JobRecord);
      } catch {
        // Ignore unreadable job files
      }
    }
    return jobs.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  automationPath(name: string): string {
    return join(this.automationsDir, `${name}.json`);
  }

  saveAutomation(record: AutomationRecord): void {
    this.ensureDirs();
    writeFileSync(
      this.automationPath(record.name),
      JSON.stringify(record, null, 2),
      "utf8",
    );
  }

  getAutomation(name: string): AutomationRecord | undefined {
    const file = this.automationPath(name);
    if (!existsSync(file)) return undefined;
    try {
      return JSON.parse(readFileSync(file, "utf8")) as AutomationRecord;
    } catch {
      return undefined;
    }
  }

  deleteAutomation(name: string): boolean {
    const file = this.automationPath(name);
    if (!existsSync(file)) return false;
    rmSync(file, { force: true });
    return true;
  }

  listAutomations(): AutomationRecord[] {
    if (!existsSync(this.automationsDir)) return [];
    const items: AutomationRecord[] = [];
    for (const file of readdirSync(this.automationsDir)) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = readFileSync(join(this.automationsDir, file), "utf8");
        items.push(JSON.parse(raw) as AutomationRecord);
      } catch {
        // Ignore unreadable automation files
      }
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }
}
