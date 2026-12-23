# Research: Subagent Verification Loops & Automatic Tier Escalation

Primary-source notes synthesized for `crew-axi` design decisions.

## 1. Subagent Verification & Retry Loops

Across production coding-agent harnesses and Anthropic's workflow guidance, the consensus pattern is **verify after completion using deterministic gates first, and only use LLM evaluators for subjective criteria**.

| Aspect | Consensus Pattern | Notes |
| --- | --- | --- |
| When to verify | After subagent finishes (gated handoff) | Independent tasks fan out in parallel; dependent tasks wait for the upstream task's verification gate to pass before starting. |
| How to verify | Deterministic first, LLM second | Run tests, typecheckers, linters, or builds (`pytest`, `tsc`, `cargo test`) as an exact, low-cost oracle. Reserve LLM-as-a-judge / evaluator-optimizer loops for subjective spec or style checks. |
| Retry on small failure | Resume same session (`steer` / `send`) | Useful for localized 1-shot fixes where the subagent already has the relevant files in context. Cap at 1–2 rounds. |
| Retry on repeated failure / loop | Fresh-context respawn with diff + error log | Avoids context rot and prevents a stuck agent from repeating the same broken assumption. Pass only the task spec, current diff, and the raw failure output. |

### Primary Sources
- **Anthropic — *Building Effective Agents*** (Orchestrator-Workers & Evaluator-Optimizer workflows, verification loops): https://www.anthropic.com/research/building-effective-agents
- **Open-source coding-agent verification harnesses**: Deterministic sandbox checks (`test` / `lint` / `typecheck`) paired with bounded repair loops before advancing or committing.

---

## 2. Automatic Task Tier Escalation & De-escalation

Two complementary strategies dominate open-source LLM routing systems:

1. **Pre-generation Routing** (decide tier *before* calling a model)
   - Classifiers or rules inspect the prompt, task type, or metadata and dispatch directly to `economy`, `balanced`, or `frontier`.
   - Examples:
     - **RouteLLM** (`lm-sys/RouteLLM`): open-source framework for training and evaluating preference-based routers between weak and strong models.
     - **GitHub Agentic Workflows (`gh-aw`)**: staged inline sub-agent routing using tier labels (`router/economy`, `router/balanced`) and sidecar selection with tier fallback.
2. **Post-generation Cascading** (start cheap, escalate *only* when validation fails)
   - Pioneered by **FrugalGPT** (Stanford): call a cheap/fast model first; run a validator/scorer; if it fails the threshold, escalate the context to a stronger tier.
   - Open-source repositories:
     - **`lemony-ai/cascadeflow`**: cascading runtime for AI agents with complexity analysis, semantic quality validators, and multi-turn sub-agent loop tracking.
     - **`eth-sri/cascade-routing`**: research implementation unifying model routing and cascading with modular quality/cost estimators.
     - **`vit5411/model-routing-agent`**: tiered `cache → classify → escalate` router with verification-gated escalation for misclassifications.
     - **`slavabars/decision-cascade`**: local decision engine with calibrated cheap-to-strong cascade protocol for agent tool execution.
     - **LiteLLM / Gateway fallbacks**: native provider fallback and cascading proxy rules for reliability (429/5xx) and quality thresholds.

### Why Coding Agents Prefer Verification-Gated Cascading
General chat routing relies on learned judges to guess whether an answer is "good enough." Coding agents have an advantage: **compilers, typecheckers, and test suites are free, deterministic oracles**. Trying `low` first and escalating to `med` / `hard` only when `--verify` fails captures most of the cost and latency savings without opaque ML classifiers.

### Guardrails Against Infinite Escalation Loops
Common production failure mode: cycling between models or retrying identical broken patches without progress. Mitigations used across open-source harnesses:
- **Hard iteration caps** per tier (e.g., max 1–2 attempts on `low`, max 1–2 on escalated `med`/`hard`, then fail fast for human review).
- **Failure-signature change detection**: compare normalized error output across attempts; abort or escalate immediately if the exact same failure repeats.
- **Honest tier attribution**: log every attempt's route, tier, outcome, and elapsed time so teams can see which task classes actually pass on `low`.

### Safe Automatic De-escalation (自动降档)
Blindly downgrading mid-task risks silent regressions. Two safe patterns work in practice:
- **Rule-based pre-downgrade**: route strictly read-only lookup, search, and summarization tasks (`--read-only`) to `low` by default.
- **Plan-then-Execute split**: let a stronger model produce the plan/spec and hand bounded, mechanical sub-tasks down to `low` with a deterministic verification command.

---

## 3. Concrete Design Proposal for `crew-axi`

`crew-axi` already owns the queue (`pueue`), fallback chains (`tiers`), job store, and `Stats` dashboard. Minimal high-leverage additions:

1. **Verification-gated auto-escalation (`--verify` + `--escalate`)**
   ```sh
   crew-axi spawn --tier low --verify "npm test" --escalate med,hard "..."
   ```
   - Run the task on `low`.
   - When the agent finishes, run the deterministic `--verify` command in `cwd`.
   - If exit code is `0`, mark `done`.
   - If exit code is non-zero, spawn a fresh-context retry on the next tier (`med`, then `hard`) with the prompt, current diff summary, and tail of the verifier output.
   - Stop early if the normalized verifier error signature does not change or the ladder is exhausted.

2. **Manual one-shot escalation (`retry --escalate`)**
   ```sh
   crew-axi retry <id> --escalate
   ```
   - Lets an orchestrator agent or human promote a failed or weak `low` result to `med`/`hard` in one command, preserving the original prompt and attaching the failure/diff context.

3. **Tier reliability telemetry in `Stats`**
   - Track **first-pass success rate** (passed on initial tier without escalation) and **escalation rate** per tier.
   - Gives an objective answer to: *"Is `low` stable enough for this task type, or should it move to `med`?"*
