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
   crew-axi spawn --tier med --sop development "Implement the settings toggle"
   ```
   - Use `--read-only` for research / audit / review tasks.
   - Use `--session` for multi-minute tasks (reviews, browser checks, refactors) or whenever you plan to send follow-up turns (`send`) or redirect mid-flight (`steer`).
   - Use `--file <path>` for long prompts.
   - Use `--sop <id>` to snapshot a standing operating procedure onto the job (project `.crew-axi/sops/<id>.md` overrides `~/.config/crew-axi/sops/<id>.md`). `--sop` defaults to `--session`; pass `--no-session` to keep a one-shot exec job. Optional `--delivery-mode direct|inbox|on_demand` overrides the SOP default. `--delivery-mode` without `--sop` is a validation error.
   - **Do not pass `--sop` unless you intend to apply an SOP.** Omitting `--sop` never auto-applies `config.yaml` `default_sop`; prompt, session default, and job state stay unchanged.
   - **Never recursively invoke `crew-axi`** from inside a subagent spawned by `crew-axi`.
3. **Block without polling** until tasks complete:
   ```bash
   crew-axi wait c-1 c-2          # wait for all (default)
   crew-axi wait c-1 c-2 --any    # return as soon as any finishes
   crew-axi wait c-1 --json       # machine-readable JSON (default is TOON)
   crew-axi wait c-1 --notify-cmd 'osascript -e "display notification \"$CREW_JOB_ID\""'
   ```
   - `wait --timeout <sec>` only wakes the caller; the job **keeps running** in the background until its own execution timeout.
   - `--notify-cmd` runs once when wait resolves, with `CREW_JOB_ID`, `CREW_STATUS`, `CREW_DELIVERY_STATUS`, `CREW_DELIVERY_VERSION`, and `CREW_INBOX_REQUIRED`. A non-zero notify exit warns on stderr and does not corrupt stdout.
   - Pass `--json` on Manager commands (`spawn`, `wait`, `status`, `delivery`, `revise`, `accept`, `read`) for JSON; omitting it keeps compact TOON.
4. **Supervise on timeout, then read outputs**:
   ```bash
   crew-axi trace c-1             # compact live progress snapshot (0 guessing)
   crew-axi trace c-1 --limit 12  # show more recent tool steps
   crew-axi status c-1            # execution + delivery_status
   crew-axi read c-1              # truncated by default
   crew-axi read c-1 --full       # only when full output is needed
   ```
   - When `wait` times out, **run `crew-axi trace <id>` first** instead of immediately calling `cancel`:
     - Progressing on-track → call `crew-axi wait <id> --timeout 300` again.
     - Drifting or over-digging → call `crew-axi steer <id> --interrupt "<redirect>"` (for `--session` jobs) or `cancel`.
5. **SOP closed loop** (`--sop` jobs only):
   ```bash
   crew-axi delivery c-1                 # latest DeliveryRecord
   crew-axi delivery c-1 --version 2     # a specific version
   crew-axi revise c-1 "Fix the padding" # vN+1 + follow-up turn
   crew-axi accept c-1 --note "Looks good"
   ```
   - `revise` sets `delivery_status=revision_requested`, allocates `v<N+1>/`, and dispatches a follow-up (session `send` when the job has a persistent session; otherwise a re-enqueue with the exact `v<N+1>/delivery.json` path and feedback).
   - `accept` sets `delivery_status=accepted` and `inbox_required=false`. If a detached preview was started with `crew-axi dev-start`, accept stops that tracked process group only (`jobs/<id>/dev-server.json`).
   - Local previews for SOP jobs must be started detached so they survive after the worker exits:
     ```bash
     crew-axi env show --cwd .           # resolved .crew-axi/env.yaml / package.json scripts
     crew-axi dev-start c-1 --auto       # port isolation + HTTP readiness probe
     crew-axi status c-1 --json          # includes dev_alive when a url/pid is present
     crew-axi dev-stop c-1
     crew-axi cleanup                    # or: crew-axi dev-stop --expired
     ```
     Tracking file: `~/.local/state/crew-axi/jobs/<id>/dev-server.json`. Logs: `dev.log`.
     `--auto` never emits a fake `dev_url`: spawn/readiness failure returns the log tail
     and stops the process group. Cleanup never signals untracked PIDs and never runs
     `git reset` / `git checkout` / `git clean`. Accept stops the tracked preview only.
6. **Follow-up, steer, or cancel**:
   ```bash
   crew-axi send c-1 "Add edge-case tests"              # requires --session job
   crew-axi steer c-1 "Also cover the timeout path"     # queue append (acpx --no-wait)
   crew-axi steer c-1 --interrupt "Stop. Write tests first"
   crew-axi cancel c-2                                  # idempotent
   ```

## Tier Routing & ACP Config Options

Each tier maps to an ordered fallback chain supporting two equivalent route syntaxes:

- **Compact query string** (works in YAML and one-line `config set`):
  ```bash
  crew-axi config set tier.low "grok-build:grok-4.6?fast=true, grok-build:grok-4.5?fast=true"
  ```
- **Structured YAML object** (in `~/.config/crew-axi/config.yaml` or `.crew-axi.yaml`):
  ```yaml
  tiers:
    low:
      - agent: grok-build
        model: grok-4.6
        options:
          fast: true
          reasoning_effort: low
  ```

Options are forwarded via ACP `set` (`acpx [agent] set -s <session> <key> <value>`). For one-shot `exec` jobs with options, `crew-axi` automatically creates an ephemeral session, applies options, runs the prompt, and closes the session.

## Exit Codes

- `0`: Success (or idempotent no-op)
- `1`: Runtime error (`pueued` down, timeout, or all fallback routes failed)
- `2`: Usage / validation error (missing/unknown tier, invalid flag, `send`/`steer` on non-session job)
