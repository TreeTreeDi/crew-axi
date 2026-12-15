import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { JobRecord } from "./types.js";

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
  private readonly counterPath: string;

  constructor(options?: StoreOptions) {
    this.stateDir = getStateDir(options);
    this.jobsDir = join(this.stateDir, "jobs");
    this.promptsDir = join(this.stateDir, "prompts");
    this.outputsDir = join(this.stateDir, "outputs");
    this.counterPath = join(this.stateDir, "counter.json");
  }

  ensureDirs(): void {
    mkdirSync(this.jobsDir, { recursive: true });
    mkdirSync(this.promptsDir, { recursive: true });
    mkdirSync(this.outputsDir, { recursive: true });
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

  promptPath(id: string): string {
    return join(this.promptsDir, `${id}.txt`);
  }

  outputPath(id: string): string {
    return join(this.outputsDir, `${id}.txt`);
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
}
