#!/usr/bin/env node
/**
 * Spawn a detached child with the same flags as `spawnDetachedProcess`,
 * persist { pid, pgid }, then exit so tests can prove keepalive.
 */
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const logPath = process.argv[2];
const recordPath = process.argv[3];
const cwd = process.argv[4];
const command = process.argv[5];
const args = process.argv.slice(6);

if (!logPath || !recordPath || !cwd || !command) {
  process.stderr.write("usage: detached-parent.mjs <log> <record> <cwd> <command> [args...]\n");
  process.exit(2);
}

mkdirSync(dirname(logPath), { recursive: true });
const fd = openSync(logPath, "a");
const child = spawn(command, args, {
  cwd,
  detached: true,
  stdio: ["ignore", fd, fd],
  env: process.env,
});
closeSync(fd);
if (child.pid === undefined) {
  process.stderr.write("failed to spawn detached child\n");
  process.exit(1);
}
child.unref();
const record = {
  pid: child.pid,
  pgid: child.pid,
  cwd,
  started_at: new Date().toISOString(),
  ttl_minutes: 60,
};
writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ pid: child.pid, pgid: child.pid })}\n`);
