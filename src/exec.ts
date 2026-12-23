import { execFile, spawn } from "node:child_process";
import type { ExecFn, ExecOptions, ExecResult } from "./types.js";

function spawnStreaming(
  command: string,
  args: string[],
  options: ExecOptions,
): Promise<ExecResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let stdoutBuf = "";
    let stderrBuf = "";
    let timedOut = false;
    let settled = false;

    const finish = (res: ExecResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(res);
    };

    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer =
      options.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            try {
              child.kill("SIGTERM");
            } catch {
              // ignore
            }
          }, options.timeoutMs)
        : undefined;

    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stdout += text;
      if (options.onStdoutLine) {
        stdoutBuf += text;
        const lines = stdoutBuf.split("\n");
        stdoutBuf = lines.pop() ?? "";
        for (const line of lines) {
          options.onStdoutLine(line);
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stderr += text;
      if (options.onStderrLine) {
        stderrBuf += text;
        const lines = stderrBuf.split("\n");
        stderrBuf = lines.pop() ?? "";
        for (const line of lines) {
          options.onStderrLine(line);
        }
      }
    });

    child.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") {
        finish({
          exitCode: 127,
          stdout,
          stderr: stderr || `Command not found: ${command}`,
        });
        return;
      }
      finish({ exitCode: 1, stdout, stderr: stderr || err.message });
    });

    child.on("close", (code) => {
      if (options.onStdoutLine && stdoutBuf) {
        options.onStdoutLine(stdoutBuf);
        stdoutBuf = "";
      }
      if (options.onStderrLine && stderrBuf) {
        options.onStderrLine(stderrBuf);
        stderrBuf = "";
      }
      if (timedOut) {
        finish({
          exitCode: 124,
          stdout,
          stderr: stderr || "Process timed out",
        });
        return;
      }
      finish({
        exitCode: typeof code === "number" ? code : 1,
        stdout,
        stderr,
      });
    });
  });
}

export const defaultExec: ExecFn = (
  command: string,
  args: string[],
  options?: ExecOptions,
): Promise<ExecResult> => {
  if (options?.onStdoutLine || options?.onStderrLine) {
    return spawnStreaming(command, args, options);
  }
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
