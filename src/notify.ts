import { spawn } from "node:child_process";

export interface NotifyResult {
  exitCode: number;
  stderr: string;
}

export type NotifyFn = (cmd: string, env: NodeJS.ProcessEnv) => Promise<NotifyResult>;

/** Run a Manager notify hook. Stdout is drained so it cannot mix with CLI JSON/TOON. */
export function defaultNotify(cmd: string, env: NodeJS.ProcessEnv): Promise<NotifyResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, {
      shell: true,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stdout?.resume();
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += String(chunk);
    });
    child.on("error", (err) => {
      resolve({ exitCode: 1, stderr: err.message });
    });
    child.on("close", (code) => {
      resolve({
        exitCode: typeof code === "number" ? code : 1,
        stderr,
      });
    });
  });
}
