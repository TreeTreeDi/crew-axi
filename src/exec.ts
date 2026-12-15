import { execFile } from "node:child_process";
import type { ExecFn, ExecOptions, ExecResult } from "./types.js";

export const defaultExec: ExecFn = (
  command: string,
  args: string[],
  options?: ExecOptions,
): Promise<ExecResult> => {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd: options?.cwd,
        timeout: options?.timeoutMs,
        env: options?.env ?? process.env,
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ exitCode: 0, stdout: String(stdout), stderr: String(stderr) });
          return;
        }
        const err = error as NodeJS.ErrnoException & {
          code?: number | string;
          killed?: boolean;
          signal?: string;
        };
        if (err.code === "ENOENT") {
          resolve({
            exitCode: 127,
            stdout: String(stdout),
            stderr: String(stderr || `Command not found: ${command}`),
          });
          return;
        }
        if (err.killed && err.signal) {
          resolve({
            exitCode: 124,
            stdout: String(stdout),
            stderr: String(stderr || `Process terminated by ${err.signal}`),
          });
          return;
        }
        const numericCode =
          typeof err.code === "number" ? err.code : 1;
        resolve({
          exitCode: numericCode,
          stdout: String(stdout),
          stderr: String(stderr || err.message),
        });
      },
    );
  });
};
