---
name: crew-axi
description: Orchestrate asynchronous subagent tasks by difficulty tier (low, med, hard, or custom) using crew-axi (Pueue + acpx) with zero-token blocking wait and automatic fallback chains.
---

# crew-axi

Use `crew-axi` when you want to delegate parallel or long-running tasks to background subagents by **difficulty tier** without coupling to specific model or agent CLIs.

## Standard Workflow

1. **Check queue or readiness** (optional):
   ```bash
   crew-axi
   crew-axi doctor
   ```
2. **Spawn one or more async subagent jobs** (returns immediately with `id`):
   ```bash
   crew-axi spawn --tier low --read-only "Find all callers of legacyAuth()"
   crew-axi spawn --tier hard --cwd /path/to/worktree "Implement retry state machine"
   ```
   - Use `--read-only` for research / audit / review tasks.
   - Use `--session` only when you plan to send follow-up turns via `crew-axi send <id> "<prompt>"`.
   - Use `--file <path>` for long prompts.
3. **Block without polling** until tasks complete:
   ```bash
   crew-axi wait c-1 c-2          # wait for all (default)
   crew-axi wait c-1 c-2 --any    # return as soon as any finishes
   ```
4. **Read outputs** (truncated by default to protect context):
   ```bash
   crew-axi read c-1
   crew-axi read c-1 --full       # only when full output is needed
   ```
5. **Follow-up or cancel**:
   ```bash
   crew-axi send c-1 "Add edge-case tests"   # requires --session job
   crew-axi cancel c-2                       # idempotent
   ```

## Exit Codes

- `0`: Success (or idempotent no-op)
- `1`: Runtime error (`pueued` down, timeout, or all fallback routes failed)
- `2`: Usage / validation error (missing/unknown tier, invalid flag, `send` on non-session job)
