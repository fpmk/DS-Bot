# Agent Intelligence Engine (AIE): an independent intelligence layer for DS Bot

- Date: 2026-11-29
- Status: **approved 2026-11-29; phases 2–3 implemented in `agent-intelligence-engine/`, phases 5–8 not started**
- Related: [Bot plugins](2026-11-22-bot-plugins.md), [Browser plugins](2026-10-21-browser-plugins.md), [Bot models](2026-11-13-bot-models.md), [Bot runtime](2026-10-10-bot-runtime.md), [Computer use](2026-11-04-computer-use.md), [Async work](2026-11-16-async-work.md), [Context and memory](2026-10-09-context-and-memory.md)
- Code (planned): `agent-intelligence-engine/` as a sibling package of `ds-bot/` and `link/`

## Why

DS Bot is a team of long-lived Bots on top of DeepSeek Harness (DSH). Every Bot is a DSH root
Session driven by DSH's agent loop, with one model fixed in its profile and a tool set scoped to
that Bot. Quality and cost therefore depend entirely on two things the host does not optimize:

1. **One model per Bot for every operation.** A greeting and a browser-recovery step run on the
   same model, with the same reasoning effort. There is no complexity classification, no
   capability-based selection, no escalation after a failed step and no fallback across providers.
   `models.js` re-*selects* a model when a route disappears; it never *routes* a request
   (`ds-bot/src/host/models.js:1-3, 444-450, 1026-1044`).
2. **No verification inside the loop.** A failed tool call becomes an error string for the model.
   Browser actions return a fresh 40 000-character ARIA snapshot, not an assertion
   (`browser/session.js:295-330, 658-667`). Nothing decides, in code, whether an action achieved
   its goal before the next LLM call.

The same audit found four more gaps the proposed package targets: vision is only reachable by
text-substituting images through an OCR-style call (`images.js:75-163`), there is no coordinate
path in the browser, there is no autonomous test planner/executor/reporting, and there is no
task-level cost, latency or verification report (the usage ledger counts tokens only —
`usage.js:64-70`).

Building this inside `ds-bot/` would make the host bigger and couple it to individual providers.
This document proposes an **independent, versioned package** that plugs into DS Bot through its
existing plugin contract, and into any other DSH composition through DSH's own plugin contract.

## Audit: what already exists, and what AIE must not rebuild

Measured on `feat/agent-vm` @ 2f25430c: 391 JS files under `ds-bot/src`, ~62.6k lines in
`ds-bot/src/host`, 65 design plans, DSH pinned at 0.2.2-rc.5.

| Area | Existing implementation | AIE decision |
| --- | --- | --- |
| Agent loop | DSH `dsh-agent-loop`: turns, steps, model selection, tool batches, durable session log. DS Bot only enqueues messages and observes `session/event` (`turns.js:1240-1716`) | **Reuse.** Never write a second loop. |
| Model calls | DSH `ctx.llm`: provider-neutral streaming, adapters, `resolveModelInfo` (context window, reasoning efforts, input modalities), per-provider `retryPolicy` via `dsh-llm-retry`, `token-meter` | **Reuse.** AIE adds routing on top, not a wire layer. |
| Per-Bot model | `bot.model` + `bot.effort` in `state.json`, applied through `sessionController.selectModel` to every Session the Bot owns (`models.js:552, 676-744`) | **Reuse as the durable default** a policy can override per step. |
| Retry / failure codes | DSH retry policy plus DS Bot's `agent/request-error` listener that caps `always` mode and handles malformed responses (`models.js:47-58, 161-206`); fatal codes are deliberately non-retryable (`models.js:20-31`) | **Reuse and respect.** AIE must not double-spend the retry budget. |
| Provider routes and keys | DSH settings namespaces (`llm-pi-ai`, DeepSeek adapters); DS Bot only edits settings, never reads a key back (`providers.js:1-4, 329`) | **Reuse.** AIE manages route *profiles*, not HTTP clients. |
| Usage ledger | `usage.sqlite`, one row per attempt, per Bot/group/aux kind, 15-minute slots, tokens only (`usage.js:1-12, 64-70, 122-133`) | **Reuse for tokens; add an AIE task ledger for cost/latency/success.** No pricing data exists in DSH (`dsh-llm-pi-ai/src/catalog.ts:33-36,955`). |
| Browser | Playwright 1.64.1, ARIA snapshot (`ariaSnapshot({mode:'ai'})`, 40k cap), `aria-ref` handles, per-Bot Chromium profile, desktop CDP pane, write grants, handoff/holds, live JPEG frame (`browser/session.js`, `browser-plugins.js:239-259`) | **Reuse the lifecycle and safety; replace the session's action layer** via the documented `openSession` hook. |
| Browser slot | Exclusive, team-wide, hot-swappable: `builtin:readonly/refs/script/task`, MCP providers (`browser-plugins.js:1-4, 262-301`) | **Add an opt-in provider; keep `builtin:refs` the default until parity is proven.** |
| Screenshots | JPEG q32, dropped when >180 000 bytes, viewport only, no dimensions/DPR/scroll recorded (`browser/session.js:669-677`, `browser/mount.js:48-64`) | **New session records viewport metadata and can capture full page.** |
| Computer use | DSH CUA providers (`cua-macos`, `cua-driver-native`) mounted by DS Bot, per-Bot level off/view/background/foreground, one foreground holder, leases, explicit takeover/hand-back (`computer/index.js:16-21, 877-1178`, `computer/leases.js`) | **Reuse unchanged.** AIE adds no desktop driver in phase 1. |
| Context | DSH compaction taken over by DS Bot for Bot sessions, checkpoints, handoff packs, per-Bot/group memory (`parts.js:478-539, 1638-1672`; `memory.js`) | **Reuse.** AIE keeps only execution knowledge. |
| Parallel work | Bots cannot start DSH subagents/workflows (hidden and refused — `tools.js:28-46, 2373`). Parallelism is other Bots plus a Bot's own background tasks in extra Sessions (`bot-tasks.js:1-8, 1088`) | **Respect the policy.** Managed-mode parallelism runs inside the turn or through DS Bot tasks, never hidden child agents. |
| Plugin contract | `ds-bot/plugin-sdk`: `defineBotPlugin`, `defineBrowserProvider`, exclusive slots, per-Bot tool-prefix masking, consent fingerprint, kill list, registry (`plugins/sdk.js`, `plugins/index.js:3070-3089`) | **Use it.** One package registers as a DSH plugin and, when DS Bot is present, as a DS Bot plugin. |
| Monitoring | Plugin panel, browser holds/live frame, computer leases/cursor, activity rows | **Extend read-only through AIE tools and its own trace store.** |

## Decided behavior

### 1. Shape: one package, two contracts, three registration points

`agent-intelligence-engine/` is a sibling package. It exports:

- `agent-intelligence-engine/core` — host-agnostic TypeScript: classification, routing policy,
  pricing, planning, verification, recovery, models for traces and reports. No DSH import.
- `agent-intelligence-engine` (main) — the DSH plugin: `name`, `inject`, `apply(ctx, config)`,
  `Config`. It provides `ctx.agentIntelligence`, listens to DSH agent events and registers tools.
- `agent-intelligence-engine/ds-bot` — the DS Bot adapter: `defineBotPlugin` descriptors and an
  optional `defineBrowserProvider`, registered through `ctx.dsBotPlugins` / `ctx.dsBotBrowser`
  when those services exist.

Installation has two supported paths, both without touching DS Bot:

1. `dsh plugin --profile <profile> add agent-intelligence-engine` (or the desktop app's
   **Plugins → Add plugin**). DS Bot sees it as an installed `dsh` bundle.
2. A DS Bot plugin-catalog entry (registry schema v1, `kind: "dsh"`) for one-click install.

If AIE fails to load or fails a health check, nothing in DS Bot changes: it is one DSH plugin row
and a DS Bot plugin descriptor whose `mount()` can throw without affecting the host
(`plugins/index.js:465-490`). Tools disappear; hooks stop.

**Two additive host changes are required, both small and backwards compatible:**

- pass the browser write gate into `openSession` options in `browser/mount.js` (3 lines), so a
  custom session can call the same approval gate as the builtin session; today only the builtin
  session reaches `gateScope` (`browser/session.js:360-365`);
- export that gate helper (or the extended option type) from `ds-bot/plugin-sdk`.

Everything else uses documented seams: `ctx.llm`, `ctx.agents`, `agent.model.select`,
`agent/request-error`, `agent/pre-step`, `tools/*`, `ctx.dsBotPlugins`, `ctx.dsBotBrowser`.

### 2. Three integration modes

| Mode | What it may do | What it may not do |
| --- | --- | --- |
| `passive` | Provide tools and a service (`aie_*`: route preview, screenshot analysis, test run, metrics). | Register listeners, select models, touch turns. Zero behavior change unless a Bot calls a tool. |
| `assisted` | Observe `agent/request-error` and step outcomes; recommend and apply a route for the **next** step; capture evidence around tool calls; add verification hints at `agent/pre-step`. | Retry a request itself; rewrite a request envelope; change a route mid-step (the loop rejects it — `agent-loop` docs, "Select a model"). |
| `managed` | Route each step of a task AIE owns, plan/verify/recover, enforce per-task budget and concurrency, return a structured report. Optionally route an opted-in Bot's own turn at step boundaries. | Own the Bot's conversation, hide work from the operator, or start DSH child agents. |

Mode is configuration, not code: one package, one policy object. Routing policy and mode can
differ per profile (two DS Bot instances, two configurations) and per Bot (AIE's own store keyed
by Bot id, because DS Bot's per-Bot enablement only masks tool prefixes).

### 3. Model router

The router answers one question: **which `{provider, model, reasoningEffort}` should serve the
next operation?** It never edits a request in flight.

Inputs: task category and complexity, required capabilities (tools, vision, context length),
provider availability and credential health, recent latency, observed success rate, estimated
cost, failure streak, and policy overrides.

Decision procedure, in order:

1. Build candidates from `ctx.llm.listProviders()` / `listModels()` / `resolveModelInfo()` —
   capability discovery, never a hardcoded catalog. Invalidate on `llm/models-updated` and
   `llm/adapters-updated`.
2. Filter: capability match, context window fits the measured need, provider healthy (circuit
   breaker not open), route has a key.
3. Score: capability fitness, historical success for this category, p50 latency, estimated cost,
   policy multiplier. Deterministic and explainable; every decision records its reason.
4. Apply with `agent.model.select({provider, model, reasoningEffort})` at a step boundary. An
   equal selection is a no-op; a changed one is durable and replays correctly.

Escalation ladder (bounded, cost-aware): `fast` → `fast` with higher effort → `reasoning` →
`reasoning` with higher effort. Triggers: repeated transient failure after DSH's own retry policy
is exhausted, a verification failure with low confidence, or an explicit "stuck" signal (loop
guard, repeated identical calls). Every task records at most two escalations by default.

Fallback: when a route is unavailable (`NO_ADAPTER`, `UNKNOWN_MODEL`, credential failure) or its
breaker is open, the next candidate in the same capability class serves the next step. Quota and
authentication failures are not retried, matching DS Bot's blocking policy (`turns.js:21, 1040`).

Initial matrix (aliases are configuration, not constants):

| Operation | Class | Default alias |
| --- | --- | --- |
| Simple command, acknowledgement, URL compare | `fast` | `deepseek-flash` |
| Navigation, browser interaction, DOM analysis | `fast` + tools | `deepseek-flash` |
| Screenshot analysis, element recognition | `vision` | `gemini-flash` |
| Task planning, debugging, recovery, test analysis | `reasoning` | `deepseek-pro` |
| Final verification | `fast`, escalating to `reasoning` when confidence is low | `deepseek-flash` |
| Cheap bulk/extraction work when a `fast` route is rate-limited | `economy` | `qwen-flash` |

Providers: **AIE does not write provider wire adapters in phase 1.** DSH already owns that seam
(`dsh-llm-deepseek`, `dsh-llm-pi-ai` with OpenAI-compatible and Anthropic routes); DeepSeek, Qwen,
Gemini, OpenAI and MiniMax are reachable as route profiles with credential references. AIE's
`providers/` module is a route-profile manager plus a capability/pricing registry, and an adapter
plug-in point for a provider that needs custom wire code. This is a deliberate deviation from the
"five independent HTTP adapters" brief: two implementations of the same provider would diverge,
and the DSH adapters are the only path whose retry, usage and request headers DS Bot already
trusts.

Cost: DSH publishes no prices, so AIE owns a configurable rate table (`provider/model/unit`,
input, cached input, output) with `updatedAt` and a source note. Cost figures are labelled
estimates. AIE's ledger records per attempt: route, purpose, tokens, cached tokens, latency,
outcome, task id, agent id, Bot id.

### 4. Execution engine

Two tiers, deterministic first:

- **Deterministic operations** (URL and text comparison, element visibility/enabled checks,
  waiting for a condition, assertions, screenshot diff, DOM diff, batching) run in code. No LLM
  call is made for them.
- **Model operations** (intent classification when ambiguous, planning, recovery decisions,
  ambiguous element grounding) call a routed model once per decision point.

Task lifecycle: receive → classify → plan (reusable plan templates per objective shape) →
per-step route/act/verify → recover on failure (gather evidence, change approach, escalate) →
validate final state → structured report. Independent operations run concurrently under a
per-task concurrency cap; dependent ones stay ordered.

Reports are JSON (stable schema, versioned) plus a short markdown summary, with per-step evidence:
route used, latency, tokens, cost estimate, action, verification result, screenshots/attachments.

### 5. Browser intelligence

Delivered as an **optional browser-slot provider** (`agent-intelligence-engine/ds-bot` exports a
`defineBrowserProvider` descriptor) so it inherits DS Bot's per-Bot profile, desktop CDP pane,
write approvals, handoff/hold cards and screenshot attachments. `builtin:refs` remains the
default; switching is a deliberate operator action.

The provider supplies its own `openSession` and tools:

- **DOM-first.** Structured snapshot beyond the ARIA text form: per element `{role, name, label,
  placeholder, tag, bbox, visible, enabled, inViewport, obstructedBy, candidates}`; ambiguity and
  duplicates surfaced instead of silently resolved; handles anchored to role+name+path and
  backend node, refreshed when the page changes.
- **Actions.** `click`, `type`, `select`, `press`, `scroll`, `hover`, `drag`, plus coordinate
  actions. Every write goes through the host write gate before it runs.
- **Reliability.** Stale-handle detection, scroll-into-view, overlay/hit-target check via
  `elementFromPoint`, expected-state verification with a bounded wait (no fixed 150 ms sleep),
  and — on failure — a different strategy with the evidence attached. The same failed click is
  never repeated blindly.
- **Vision.** When DOM cannot disambiguate, capture a screenshot with recorded
  `{width, height, dpr, scrollX, scrollY, fullPage}`, ask a vision route for structured targets,
  convert normalized boxes to CSS pixels, then re-resolve the target in the DOM by geometry and
  role before acting. Coordinates are only used when DOM resolution fails.
- **Hybrid.** Vision proposes → DOM confirms → Playwright acts → local verification decides
  success; confidence below threshold gathers more evidence instead of acting.
- **Verification primitives.** `expectUrl`, `expectText`, `expectElement`, `waitFor`,
  `networkIdle`, `domDiff`, `visualDiff` (tolerance and ignored regions configurable).

Parallel runs get their own browser context from AIE (not the Bot's shared profile) so a test run
does not fight the Bot's own tab; DS Bot's per-Bot serialization stays intact for normal use.

### 6. Visual understanding

`analyzeScreenshot({image, target?, viewport})` returns the schema the brief asks for, plus
evidence:

```json
{
  "target": "Connect Wallet",
  "elementType": "button",
  "location": { "x": 820, "y": 420 },
  "bbox": { "x": 764, "y": 398, "width": 112, "height": 44 },
  "screenshot": { "width": 1280, "height": 900, "dpr": 1, "scrollX": 0, "scrollY": 0 },
  "confidence": 0.96,
  "interaction": "click",
  "expectedResult": "Wallet selection modal opens",
  "alternatives": [],
  "model": "gemini-flash",
  "costEstimateUsd": 0.0004
}
```

Cost guards: the analyzer is skipped when the DOM already identifies the target above a
confidence threshold; screenshots are downscaled to the route's image budget before upload;
results are cached by image hash; grid/set-of-marks preprocessing improves grounding without
extra calls.

### 7. Autonomous UI testing

`testing.run({objective, baseUrl, maxSteps, allowWrites})`:

1. plan the flow (template for common shapes; reasoning model only for ambiguous objectives);
2. execute through the browser provider and verify every important state with assertions, not
   model judgement;
3. capture evidence per step (screenshot, DOM summary, final URL, action log);
4. classify each failure as application defect, network failure, environment problem, test
   infrastructure failure, or uncertain — from deterministic signals, escalating to a reasoning
   route only when the signals disagree;
5. retry or investigate once, then report.

Reports: JSON + markdown, saved under AIE's data directory; Playwright test-file export is a later
option behind the driver interface, not a dependency. Safety: base URL allowlist and
`allowWrites: false` by default; destructive actions (delete, pay) refused the same way the
browser provider refuses them today.

### 8. Context and persistent knowledge

AIE stores only execution knowledge — reusable plans, per-application structure notes, error
history, checkpoints, route statistics. Conversation context stays where it is: DSH session logs
and DS Bot's checkpoints/memory. Every record is namespaced by profile, Bot and task; a task's
context is never readable by another task except through an explicit summary. Writes use DS Bot's
`pluginDataDir(botId)` when registered as a DS Bot plugin and a profile-scoped directory
otherwise; never `~/.dsh`, never another profile's data. Secrets are referenced, never stored;
traces redact tool arguments that match DS Bot's secret-shape rules.

### 9. Parallel execution

- Inside one turn: bounded concurrent deterministic/browser/vision operations, each with its own
  budget slice.
- Across tasks: AIE's orchestrator splits a complex objective, assigns subtasks, runs independent
  ones concurrently, collects results and produces a consolidated report.
- For Bots, parallelism is expressed as **DS Bot tasks** (visible in the sidebar, stoppable), not
  hidden child agents. AIE never registers DSH subagent/workflow tools into a Bot session.
- Isolation: each agent/task has its own context, route policy, browser context, budget and
  metrics row. Provider connections (HTTP clients) may be shared; mutable state is not.

### 10. Monitoring and human control

Reused: browser holds/handoff (a user hold already blocks every tool —
`browser/mount.js:260,323`), computer-use leases and takeover, the plugin panel row, the live
browser frame. Added by AIE:

- `aie_status` — mode, health, active tasks, current route decisions, breaker state;
- `aie_metrics` — per task/Bot/route: TTFT, time to first action, total time, model latency, tool
  latency, LLM calls, tokens (incl. cached), cost estimate, retries, success rate, click accuracy,
  recovery rate;
- `aie_trace` — read one execution trace with evidence links;
- `aie_pause` / `aie_resume` — cooperative checkpoints between operations (a running action is
  never cut in half), and explicit `takeover`/`handback` that release browser/desktop resources
  the same way the host does today;
- notifications through DS Bot's existing delivery path when a task needs a human.

All read-only surfaces are also available as a service so a future panel does not need tools.

### 11. Lifecycle, health and compatibility

- `Config` schema with defaults; unknown keys rejected; validation errors name the field.
- `health()` reports: mounted, mode, adapter list, route table version, last error, circuit
  breakers. `aie_status` exposes it; a failed health check degrades the plugin to `passive`
  instead of disappearing.
- Fail-open: every listener and tool wrapper is guarded; an AIE exception never breaks a Bot turn
  or a browser action — it is recorded and the host behavior continues.
- Graceful shutdown through `ctx.effect`: stop accepting tasks, finish or cancel active ones,
  flush the ledger, close browser contexts, dispose tool registrations.
- Version compatibility: `engines.dsh`, a peer range for `ds-bot` (optional), and a public
  `AIE_API_VERSION` in the service. Installed bundles are pinned exactly (DS Bot's consent
  fingerprint re-prompts on every upgrade by design — `plugins/consent.js:48-68`).

## Public API (illustrative, final shape after approval)

```ts
import { AgentIntelligenceEngine } from 'agent-intelligence-engine'

const intelligence = new AgentIntelligenceEngine({
  mode: 'assisted',                       // passive | assisted | managed
  models: { default: 'deepseek-flash', fast: 'qwen-flash', reasoning: 'deepseek-pro', vision: 'gemini-flash' },
  features: { modelRouting: true, browserIntelligence: true, visualRecognition: true, autonomousTesting: true, recovery: true },
  policy: { escalation: { maxHops: 2 }, budget: { maxCostUsdPerTask: 0.25, maxLlmCallsPerTask: 40 } },
})

await bot.use(intelligence)               // DS Bot adapter: registers tools, per-Bot policy, optional browser provider

await intelligence.execute({ objective: '…' })                 // managed task, returns a structured report
await intelligence.browser.click({ target: 'Connect Wallet' }) // via the active browser provider
await intelligence.vision.analyzeScreenshot({ image, target })  // structured targets
await intelligence.testing.run({ objective: 'Test wallet connection flow' })
await intelligence.metrics({ from, to, groupBy: 'route' })
```

As a DSH plugin, the same engine is reachable as `ctx.agentIntelligence`, so other plugins can
consume it without importing host internals.

## Phased plan and MVP cut

| Phase | Delivers | Exit criteria |
| --- | --- | --- |
| 1. Audit (this doc) | Architecture map, gaps, proposal | Approval |
| 2. Foundation | Package skeleton, DSH plugin entry, DS Bot adapter, config, lifecycle, health, `passive` tools, CI (test + lint + typecheck) | Installs into two profiles; two Bots use it with different policies; DS Bot unchanged with AIE removed |
| 3. Router | Capability discovery, classifier, policy, step-boundary application, escalation, fallback, breakers, cost ledger, `aie_route`/`aie_metrics` | Simple operations stop using reasoning models; a failing fast route escalates once; cost per task recorded; **spike proves step-boundary selection ordering** |
| 4. Execution engine | Plan/act/verify/recover loop, batching, reports, budgets | A 5-step task runs with per-step routes, one recovery, and a report |
| 5. Browser intelligence | Provider with structured DOM snapshot, coordinate actions, verification, vision grounding, hybrid | Real Chromium tests: reliable click, stale-handle recovery, overlay detection, hybrid fallback; write approvals still enforced |
| 6. UI testing | Planner, executor, assertions, evidence, classification, report | End-to-end test run with one real defect and one infrastructure failure correctly classified |
| 7. Parallel + monitoring | Orchestrator, isolation, budgets, traces, pause/takeover | Two tasks concurrently with isolated contexts and per-agent metrics; takeover stops input |
| 8. Benchmarks | Harness on top of `dev/llm-tap.mjs`, `dev/mock-llm.mjs`, `dev/bench.sh`; routing A/B | Report: latency, success, cost, calls, click accuracy, recovery rate before/after |

**Recommended MVP: phases 2–3, then 4.** The router is the smallest surface with the largest
effect, and it is the only part that does not depend on the browser rewrite. Phase 5 is the
riskiest and should not start before the router and the step-ordering spike are proven.

## Out of scope (this proposal)

- No DSH or DS Bot core patches beyond the two additive browser-gate exports.
- No five bespoke provider HTTP clients; no secret storage of its own.
- No hidden child agents or DSH subagent/workflow tools in Bot sessions.
- No replacement of `builtin:refs` as the default browser provider.
- No desktop (computer-use) driver of its own; DS Bot's CUA providers stay authoritative.
- No new DS Bot UI panel in phase 1; status and metrics are tools and a service. A panel needs a
  client contribution API that the plugin SDK does not have yet (`plugins/sdk.js` has none).
- No multi-tenant or remote AIE service: modular monolith in one process, as the brief allows.

## Known limits and risks

1. **Step-boundary routing is the load-bearing assumption.** `agent.model.select()` is durable and
   sanctioned, but changing a route after a step has begun is rejected; AIE must select between
   steps. If event ordering does not guarantee a selection lands before the next step, routing
   falls back to turn boundaries. A spike answers this in phase 3; the plan does not depend on
   per-step routing for its MVP.
2. **Retry interplay.** DS Bot already listens on `agent/request-error` and caps `always` retries
   (`models.js:161-206`). AIE must change the route for the *next* attempt, not re-run the request;
   otherwise the retry budget is spent twice.
3. **`llm/stream` rewriting is a trap.** It can change provider/model in flight, but the durable
   selection, the usage ledger's attribution and DS Bot's healing logic would disagree
   (`usage.js:84-91`). AIE will not use it for routing.
4. **Custom browser sessions and the write gate.** Until the gate is passed into `openSession`, a
   third-party session bypasses approvals. This is why the two-line host change is a precondition
   for phase 5, not an optimization.
5. **Slot semantics.** The browser slot is exclusive and team-wide, so a Bot cannot have its own
   backend, and AIE cannot extend `builtin:refs` in place. Choosing AIE's provider is an operator
   decision with a visible trade-off.
6. **Consent and upgrades.** Every AIE upgrade changes the consent fingerprint and stops the
   plugin until re-approved. "Upgrade independently" is possible, not silent.
7. **Trust.** A native plugin gets `host.rt` and the root context; there is no sandbox
   (`SECURITY_MODEL.md:75`). AIE is fully trusted code, and should be reviewed as such.
8. **Cost accuracy.** No provider pricing exists downstream; AIE computes estimates from a
   versioned rate table. Figures are for routing decisions and budget enforcement, not billing.
9. **Browser parallelism.** AIE's own contexts avoid the per-Bot serialization, but they do not
   share the Bot's logged-in profile unless explicitly configured; a test that needs the user's
   session must reuse the Bot profile and serialize.
10. **Delegation policy.** DS Bot refuses DSH subagents for Bots on purpose. Managed mode's
    parallelism therefore surfaces as tasks, which is slower than invisible fan-out and is a
    product decision, not an oversight.

## Acceptance criteria mapping

Met by phases 2–4: independent package (1), two instances (2), unified provider interface (3),
different routing policies (4), no expensive model for simple operations (5), escalation (6).
Met by phase 5: DOM reliability (7), visual recognition (8), hybrid (9), recovery (12).
Met by phase 6: autonomous UI tests (10). Met by phase 7: concurrency (11), human takeover (13).
Met by phases 2, 7, 8: metrics (14). Met throughout: existing DS Bot behavior (15), independent
upgrade (16).

## Decisions requested

1. Approve the package shape (sibling `agent-intelligence-engine/`, DSH plugin + DS Bot adapter,
   TypeScript with `tsc` build and `node --test` type-stripped tests, following `link/`).
2. Approve the two additive browser-gate exports (the only host change).
3. Confirm the provider strategy: route profiles on DSH adapters instead of five wire adapters.
4. Confirm managed-mode parallelism uses visible DS Bot tasks, never hidden child agents.
5. Confirm `builtin:refs` stays the default browser provider; AIE's is opt-in.
6. Approve the MVP cut: phases 2–4 first, then a separate decision for 5–8.

Decided 2026-11-29: the maintainer approved the package shape, the provider strategy, the DS Bot
task rule and the opt-in browser provider, and chose to start with phases 2–3. The browser-gate
exports are approved but deferred to phase 5, because nothing before it needs them.

## Implementation status (phase 2–3, `feat/agent-intelligence-engine`)

Implemented in `agent-intelligence-engine/`:

- package with a DSH plugin entry (`name`, `inject: ['tools']`, `apply`), a `agentIntelligence`
  service, a bundle patch, locales and an original icon;
- DS Bot adapter registering the plugin row through `ctx.dsBotPlugins` when the service exists, so
  `aie_*` tools are switchable per Bot (the tools themselves register on the DSH tools service, so
  the engine also works without DS Bot);
- config resolution, defaults, validation, health reporting and graceful disposal;
- capability discovery over `ctx.llm`, deterministic classifier, alias/route resolution, policy
  scoring with capability filters, escalation ladder, circuit breakers, cost estimation from a
  configured price list, in-memory metrics and per-task budgets;
- passive tools `aie_status`, `aie_route`, `aie_metrics`; `aie_route apply=true` applies a decision
  to a live agent between steps;
- 23 unit tests, typecheck, lint and a stale-build check.

Deviations found while implementing (all within the approved shape):

- **No `Config` schema export.** The package keeps zero runtime dependencies, so it validates its
  own config in `apply` and fails activation with the exact path. A schemastery `Config` can be
  added once the engine needs the DSH settings UI.
- **Tools register on the DSH tools service, not `host.registerTool`.** One registration works with
  and without DS Bot; the DS Bot row exists for per-Bot switching, which masks by tool prefix.
- **`lib/` is committed.** DSH requires Node ≥ 24.9, but Node refuses type stripping inside
  `node_modules`, so the installed package must run compiled JavaScript. `npm run build` writes
  `lib/`; `scripts/check-build.mjs` fails when it is stale.
- **Auto-routing landed at the claim boundary.** `routing.autoRoute` defaults to true but only
  acts outside `passive` mode: on `agent/inbox/claimed` the engine classifies the input and calls
  `agent.model.select()` before the step is prepared, and `turn/end` records the route that ran
  (`request/header`), the usage (`assistant/message`) and the outcome. A failed turn escalates the
  next one to the reasoning class. The ordering is the documented one (turn opens before the claim,
  the model is captured before prompt assembly); a live loop-driver test through
  `dsh-agent-loop-testkit` is still owed, and per-step routing inside a turn is not attempted.
- **Routes are derived from the catalog when unset.** `fast`/`economy`/`default` prefer a plain
  text model, `reasoning` a model that advertises reasoning efforts (largest context as fallback),
  `vision` a model that accepts images. Config still wins per class.

Phase 4 landed in the same branch: a host-agnostic execution engine (`plan → route → act →
verify → recover → report`) with deterministic assertions, batched operations, per-task cost/call
budgets, failure classes, escalation on retry, and an `aie_execute` tool whose model calls use the
host's `llm.stream` through a small collector. The planner is template-based until phase 6 adds
the test planner.

Phase 5 started with its testable foundation, host-agnostic and driver-based: a structured
snapshot model with viewport metadata, DOM target resolution (ref, role+name, partial text,
point hit-test, ambiguity and obstruction reported instead of guessed), deterministic condition
verification with polling, and a recovery-aware action layer that scrolls into view, refuses an
obstructed click, verifies the effect and retries once with a fresh observation instead of
repeating the same click.

Phase 5b landed: a Playwright-backed driver (persistent per-Bot profile or CDP attach), a
structured DOM snapshot with viewport metadata, coordinate pointing, and a DS Bot browser-slot
provider (`aie:browser`) with five tools. The approved host change is in: `mountBrowserPlugin`
passes `authorize(action)` into `openSession`, so a custom session can ask the same write gate as
the builtin one. `builtin:refs` stays the default; the provider is opt-in.

Phase 5c/6 core landed: a vision analyzer that validates the model's structured answer
(confidence filter, coordinate clamping, fenced/prose JSON, alternatives) and a deterministic
pixel diff with tolerance and ignore regions; and a UI-test runner that navigates, verifies
declared checks in code, captures screenshot evidence, stops at the first failure and classifies it
as application, network, environment, infrastructure or uncertain. Both are host-agnostic and
covered by fake drivers/images. The live vision model call and the tool surface are not wired yet.

Phase 7 core landed: `TaskOrchestrator` runs independent subtasks with bounded concurrency,
per-task budgets, failure isolation and an aggregated cost/call report; `TraceStore` keeps a
bounded, filterable execution trace; `aie_config` changes mode, route classes, routing, limits
and prices at runtime (validated as a whole, in-memory for the process); and the browser provider
gained `aie_browser_test`, which runs a planned UI test in the current session with evidence and
failure classification.

Phase 8 core landed: a deterministic benchmark harness that compares fixed and routed strategies on
one workload with declared model cards (latency, price, quality), reporting success rate, calls,
latency, cost and cost per successful workflow, plus `bench/run.mjs` which shows the routed strategy
keeping the reasoning-only success rate at roughly half its cost and latency on the sample workload.

Phase 7 persistence landed: `aie_config persist: true` stores the editable configuration subset in
`<DSH_HOME>/aie/config.json`, and the engine applies it at boot; an invalid stored patch is reported
and ignored instead of breaking activation. A GUI settings page is still absent — the tool is the
current surface.

Phase 6 planner landed: `planTest` asks a reasoning model for a JSON test plan (whitelisted
actions, data-only conditions), validates every step and falls back to a template plan with the
reason when the answer is unusable; `runTestPlan` executes it with code-driven assertions, evidence
and the app/network/environment/infrastructure/uncertain classification. A model cannot introduce
selectors or scripts: unknown actions are dropped and custom conditions are rejected.

Hybrid interaction landed: when the DOM cannot resolve a named target, `aie_browser_act` asks
`aie_browser_look` (vision) for a viewport-tied point, clicks it and verifies the effect exactly like
a DOM action; coordinates are only used after vision grounds them, and the result says which
strategy ran. The vision model is injected, so the attachment-based live call still needs wiring.

The ordering risk is now verified, not assumed: a live test mounts the production agent-loop
driver through `dsh-agent-loop-testkit`, installs the auto router on a real Cordis context, claims
input through the driver's own claim operation and asserts that `agent.model.current()` is the
routed `fast-co/fast-1` the moment the claim returns. It skips when no DSH harness is installed.

The attachment-based vision call is wired: a screenshot is admitted to DSH's attachment store and
one routed model call carries it as an image block, so hybrid clicking is live when a vision route
exists; a host without the attachment service keeps vision off rather than half-working.

Final end-to-end check in a throwaway DSH profile with DS Bot installed: the engine mounted, health
reported `llm`, `agents` and `dsBot` attached, all five tools (`aie_status`, `aie_route`,
`aie_execute`, `aie_config`, `aie_metrics`) resolved through the real tool registry, and the
`aie:browser` provider registered in the browser slot beside the builtins while `builtin:readonly`
stayed active — the opt-in default held.

The GUI has two surfaces. In **DS Bot's own front ends (desktop app and its web UI)** the app
renders its own bundled SPA and never loads DSH client modules, and its engine settings service
does not list the engine's namespace, so a nav page cannot come from the plugin. Instead Bots
render an interactive settings card: `aie_settings_view` returns a declarative DS Bot view
(mode choice, auto-route toggle, four route choices from the connected models, budget numbers,
Save) and a mapping; the Bot renders it with `show_view`, and applies the submitted inputs with
`aie_config`. A system-prompt line teaches that flow. In **DSH Web / DSH Desktop** the plugin still
ships a real settings page: the plugin exports a `Config` schema with volatile fields (a
hand-written `client.js` module-loader artifact registers `Settings → Agent Intelligence Engine`,
editing mode, auto-routing, the four route classes (picked from the live model catalog, including
the local-agent routes DS Bot connects, with Auto and a custom escape hatch), budgets and price
cards). A save writes the
profile patch; volatile fields arrive as live references (`{ get() }`), and a one-second sync applies
them to the running engine without a restart. Verified in a throwaway DS Bot profile with a
headless browser: the section renders (`agent-intelligence-engine/docs/settings-page.png`
captured from that run), a save reached the profile patch, and changing the mode in the page moved
the running engine from `managed` to `assisted` within one sync tick.
