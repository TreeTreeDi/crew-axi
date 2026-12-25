# crew-axi

> **AXI-native async subagent orchestrator powered by [Pueue](https://github.com/Nukesor/pueue) and [acpx](https://github.com/openclaw/acpx).**

`crew-axi` lets an orchestrator agent dispatch, wait on, and read asynchronous subagent tasks by **difficulty tier** (`low`, `med`, `hard`, or custom tiers) — completely decoupling task orchestration from underlying models and agent CLIs.

Built with [`axi-sdk-js`](https://github.com/kunchenguid/axi) and [`@toon-format/toon`](https://github.com/toon-format/toon) following the [10 AXI Principles](https://github.com/kunchenguid/axi).

---

## Why `crew-axi`?

- **Tier-based routing**: Orchestrators ask for `--tier low | med | hard` (or custom tiers like `review`) instead of hardcoding models or vendor CLIs.
- **Automatic fallback chains**: Each tier maps to an ordered list of `<agent>[:<model>[:<effort>]][?k=v&k2=v2]` candidates (or structured YAML objects with `options`). If the primary fails or hits rate limits, `crew-axi` automatically advances to the next candidate.
- **Zero-token blocking wait**: `crew-axi wait <id...>` blocks on `pueue wait` with zero LLM polling loops, supporting both `--all` (default) and `--any`.
- **Stateless by default, stateful on demand**: Runs one-shot `acpx exec` by default; pass `--session` to open a persistent `acpx` session, send follow-up turns with `crew-axi send`, or redirect mid-flight with `crew-axi steer`.
- **Composable isolation**: Does not force git worktrees; pass `--cwd <dir>` (e.g. from `treehouse`) when workspace isolation is desired.

---

## Download

Apple Silicon macOS DMGs (no Intel build yet). `CrewAXI.app` is a thin wrapper around the `crew-axi` CLI — it does not bundle Node.js, the CLI, or an auto-updater.

| Channel | What you get | Link |
|---|---|---|
| **Latest Stable Release** | Versioned `v*` GitHub Release, kept for rollback | [github.com/TreeTreeDi/crew-axi/releases/latest](https://github.com/TreeTreeDi/crew-axi/releases/latest) |
| **Preview Release (`main`)** | Rolling prerelease overwritten on each successful `main` publish | [github.com/TreeTreeDi/crew-axi/releases/tag/preview](https://github.com/TreeTreeDi/crew-axi/releases/tag/preview) |

**Prerequisites** (install these before launching the app; the window prompts if they are missing):

1. **Node.js 20+** — `brew install node` (or upgrade with `brew upgrade node`)
2. **`crew-axi` CLI** — `npm install -g crew-axi`

**First launch (ad-hoc signed builds):** Gatekeeper may block the app. Right-click `CrewAXI.app` → **Open**, or:

```bash
xattr -cr /Applications/CrewAXI.app
```

Intel Macs, Developer ID signing, and notarization are assessed in [docs/macos-release-notes.md](docs/macos-release-notes.md). OPPO Sans 4.0 is a local system font name only; font binaries and `.dmg` files are not committed.

---

## Quick Start

### Prerequisites

1. **Node.js** `>= 20`
2. **Pueue** (`pueue` + `pueued`):
   ```bash
   brew install pueue && brew services start pueue   # macOS
   # or: cargo install pueue && pueued -d            # Linux
   ```
3. **acpx**:
   ```bash
   npm install -g acpx
   ```

### Install

```bash
npm install -g crew-axi
# or from source:
git clone https://github.com/shane/crew-axi.git
cd crew-axi && npm install && npm run build
```

### Verify Environment

```bash
crew-axi doctor
```

### Dispatch & Wait

```bash
# 1. Enqueue async tasks (returns immediately with job IDs)
crew-axi spawn --tier low --read-only "Scan src/ for deprecated token helpers"
crew-axi spawn --tier hard "Refactor retry state machine and add unit tests"

# 2. Zero-token blocking wait (default: --all, optional: --any)
crew-axi wait c-1 c-2

# 3. Read truncated summary (or pass --full for complete output)
crew-axi read c-2
crew-axi read c-2 --full

# 4. Persistent session workflow
crew-axi spawn --tier med --session "Audit auth middleware"
crew-axi wait c-3
crew-axi send c-3 "Now patch the race condition we found"

# 5. Mid-flight redirect (requires --session)
crew-axi spawn --tier hard --session "Implement retry state machine"
crew-axi steer c-4 "Also add backoff jitter"            # queue via acpx --no-wait
crew-axi steer c-4 --interrupt "Stop. Write tests first" # cancel current turn, then continue
crew-axi wait c-5
```

---

## Configuration

`crew-axi` merges global config (`~/.config/crew-axi/config.yaml`) with optional project-level overrides (`.crew-axi.yaml` in the current or any ancestor directory) field by field.

```yaml
group: crew-axi
parallel: 4
default_timeout: 900

# Route syntax (two equivalent forms):
#   A. Compact query string: <agent>[:<model>[:<effort>]][?k=v&k2=v2]
#   B. Structured YAML object: { agent, model?, effort?, options?: { ... } }
#
# Route options are forwarded to ACP via `acpx [agent] set -s <session> <key> <value>`
# (one-shot exec jobs with options automatically use and close an ephemeral session).
tiers:
  low:
    - grok-build:grok-4.6?fast=true
    - agent: grok-build
      model: grok-4.5
      options:
        fast: true
  med:
    - antigravity:gemini-4-neon
    - grok-build:grok-4.6
  hard:
    - codex:gpt-6.2-sol:high
    - antigravity:gemini-4-neon
  review:
    - codex:gpt-6.2-sol:medium
    - claude:sonnet

# Optional custom ACP agent commands (passed via `acpx --agent "<cmd>"`)
agents:
  antigravity: agy acp

# Optional Multica backend. OFF by default — omit or set enabled: false
# for 100% standalone crew-axi (zero Multica CLI calls).
# multica:
#   enabled: false
#   cli_bin: multica
#   server_url: https://api.multica.ai
#   workspace: acme
#   default_project: website
#   default_agent: backend
#   issue_template: |
#     ## Context
```

Update config from the CLI:

```bash
crew-axi config show
crew-axi config set tier.low "grok-build:grok-4.6?fast=true, grok-build:grok-4.5?fast=true"
crew-axi config set tier.hard "codex:gpt-6.2-sol:high, antigravity:gemini-4-neon"
crew-axi config set parallel 6
crew-axi config set tier.review "codex:gpt-6.2-sol:medium" --project
```

---

## CLI Reference

| Command | Description |
|---|---|
| `crew-axi` | Content-first queue dashboard (counts + active/recent jobs + next actions) |
| `crew-axi spawn --tier <t> "<prompt>"` | Enqueue an async subagent job (`--cwd`, `--session`, `--read-only`, `--timeout`, `--file`) |
| `crew-axi wait <id...> [--any] [--timeout <sec>]` | Block until all (or any) listed jobs finish |
| `crew-axi read <id> [--full]` | Read job output (truncated by default with byte/line hint) |
| `crew-axi send <id> "<prompt>"` | Send a follow-up prompt to a `--session` job |
| `crew-axi steer <id> "<prompt>" [--interrupt]` | Redirect a running `--session` job (`acpx --no-wait`, or cancel then continue) |
| `crew-axi cancel <id...>` | Cancel queued/running jobs (idempotent, exits `0`) |
| `crew-axi config show` | Print merged global + project configuration with sources |
| `crew-axi config set <key> <value> [--project]` | Update `tier.<name>`, `parallel`, `default_timeout`, or `group` |
| `crew-axi doctor` | Verify `pueue`, `pueued`, `acpx`, and configured tier chains |

### Exit Codes

- `0`: Success (including idempotent no-op such as cancelling an already-finished job)
- `1`: Runtime error (`pueued` unreachable, all fallback routes failed, wait timeout)
- `2`: Validation / usage error (unknown flag, unknown tier, calling `send`/`steer` on an `exec` job)

---

## AXI Principles Compliance

- **Compact TOON stdout**: All commands emit structured TOON via `axi-sdk-js` + `@toon-format/toon`.
- **Content-first home**: Running `crew-axi` with no arguments shows pre-aggregated queue counts, active jobs, and actionable `next` commands.
- **Deterministic empty states**: Empty queues and empty outputs return explicit messages and next steps instead of blank output.
- **Bounded output + `--full`**: `read` truncates large responses with byte/line counts and the exact `--full` command.
- **Structured errors & exit codes**: Machine-readable error codes, recovery suggestions, and strict `0 / 1 / 2` exit codes.

## License

MIT © 2026
