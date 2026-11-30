# Agent Intelligence Engine (AIE)

An independent intelligence layer for [DS Bot](../ds-bot/) and other DeepSeek Harness (DSH)
agents. It decides which model serves each operation, records what that decision cost, and
reports why it was made.

Status: **preview, phases 2–7 of the plan in
[`docs/plans/2026-11-29-agent-intelligence-engine.md`](../docs/plans/2026-11-29-agent-intelligence-engine.md)**.
The engine, its tools, its DSH plugin entry and its DS Bot adapter are implemented and tested.
Browser intelligence ships as an **opt-in** provider (`aie:browser`, seven `aie_browser_*` tools:
open, snapshot, act, wait, look, shot, test); visual recognition ships as a routed vision analyzer
whose tool surface is `aie_browser_look` and the vision fallback inside `aie_browser_act`;
autonomous UI testing ships as a deterministic runner over declared checks
(`aie_browser_test`), with a model-written plan available through `planTest`. `mode: "managed"`
still behaves like `assisted`: it plans and routes, it does not own a turn.

## What it does

- **Capability-based model routing.** Classifies an operation from deterministic signals, asks
  the host's model service what each configured route can do (image input, context window,
  reasoning efforts), and picks a route. When no model map is configured, routes are derived from
  the catalog the host actually serves; prices are always configuration.
- **Automatic routing outside passive mode.** On every claimed input it selects the route for the
  coming turn before the step is prepared, so a cheap model serves simple work and a reasoning
  model serves debugging/planning. A failed turn escalates the next one to the reasoning class; a
  route whose circuit breaker is open is skipped; an unconfigured class falls back instead of failing.
- **Cost and outcome accounting.** Each turn records the route that actually ran, its usage from
  the host's message event, and its outcome; the engine prices it from your price list and reports
  per-route, per-class and per-task figures.
- **Visual understanding and UI testing (core).** A vision analyzer asks one routed model for
  structured element targets and validates the answer (confidence, clamped coordinates, box and
  alternatives); a pixel diff compares screenshots deterministically with tolerance and ignore
  regions; a UI-test runner navigates, verifies declared checks in code, captures evidence and
  classifies the first failure.
- **Execution engine.** `aie_execute` turns an objective into a plan, routes each model call,
  verifies what code can verify, retries with a stronger route after a failure, enforces per-task
  budgets and returns one structured report with per-step cost and failure class. The plan comes
  from the **decision route** when one is configured (one extra model call, `decision` class);
  a malformed answer falls back to the deterministic plan, and only `llm` and `wait` steps are
  accepted from the model — it never chooses a tool.
- **Provider-compatible tool declarations.** DSH's own tools may carry JSON Schema that a
  strict provider refuses (Gemini rejects a `$ref` loop through required fields, which the
  computer-use tool's recursive argument has). The plugin normalizes declarations at the
  request boundary — definitions inlined, a cycle sent as "any value", `const` as a
  one-value `enum` — and only re-issues a request that actually changed. This is a plugin
  concern on purpose: DSH and DS Bot stay unpatched.
- **Passive tools.** `aie_status`, `aie_dashboard`, `aie_route`, `aie_execute` and `aie_metrics` are available to agents. Nothing
  changes unless a tool is called or `apply: true` is requested.

## What it does not do

- It does not write provider adapters. Providers come from DSH adapters
  (`dsh-llm-deepseek`, `dsh-llm-pi-ai`); a route is a `provider/model` pair or an alias.
- It does not route in `passive` mode: passive registers the tools and nothing else. `assisted`
  (and `managed`) route each turn at the claim boundary. An agent step inside a turn is not
  re-routed; a mid-turn escalation waits for the next turn. The engine's **own** model calls
  inside a turn are routed, on the fixed internal classes described below.
- DS Bot's desktop app cannot host a plugin's DSH settings page: it renders its own bundled
  frontend and never loads DSH client modules. That is why the in-chat settings card exists; a
  nav-based page inside DS Bot's own Settings would be a DS Bot core feature, not a plugin one.
- The browser provider is **opt-in**: it registers into DS Bot's exclusive browser slot but
  `builtin:refs` stays the default until you switch, and it needs `playwright-core`, which this
  package now depends on.
- It does not validate a configured route against the catalog; a mistyped `provider/model` is
  returned and fails later at request time. Derived routes come from the catalog, so they do exist.
- It does not persist metrics to disk. The ledger is in memory and is rebuilt per process.
- Prices are estimates from your configuration. DSH publishes no prices, so an unpriced route
  reports `undefined` cost rather than an invented number.

## Routing inside a turn

A turn is routed **once**, at its boundary: the engine picks the model the *agent* will use for
that turn, and a long turn keeps that route. Everything the engine does *inside* the turn is a
different kind of call, and it does not inherit the turn's route. The split is explicit:

| What is being called | Class | Why |
| --- | --- | --- |
| The turn itself (planning/reasoning/analysis the user asked for) | the turn's own route | The turn is the thing being routed; `decision` and `reasoning` stay turn-level |
| `planTest` — writing a UI-test plan | `fast` | Planning a test is bounded instruction-following, not analysis |
| Vision locate/analyze — `analyzeScreenshot`, `aie_browser_look` | `fast` | One structured answer from a screenshot |
| Vision re-check of an earlier decision | `economy` | Confirming what was already found is cheap |
| Every step inside `aie_execute` | `fast` | Internal plan steps are not the turn |
| Retry after a failed internal call | `economy` | A retry is cheaper than another strong call |

The mapping is data, not a convention: `INTERNAL_ROUTE_CLASS` in `src/core/service.ts` is exported
and tested, `routeInternal(purpose)` applies it, and the execution engine is handed a router that
forces `execution-step` (`fast`) and `cheap-retry` (`economy`) so a plan cannot spend a turn's
route on its own steps. A purpose that is not in the map is a turn-level call and is never
overridden.

So one turn looks like: **agent turn on its route → engine's internal call(s) on `fast`/`economy`
→ agent continues on its route**. A failure inside an internal call escalates inside its own class
and does not change the turn.

## Install

As a DSH bundle:

```sh
dsh plugin --profile <profile> add agent-intelligence-engine
```

The bundle patch mounts one row (`agent-intelligence-engine`). When DS Bot is installed in the
same profile, the engine also registers a DS Bot plugin row so `aie_*` tools can be switched off
per Bot and appear in the plugin panel. With DS Bot absent it still provides its service and tools
to any DSH agent. Removing the package removes both; DS Bot is unaffected either way.

## Configure

```yaml
- id: agent-intelligence-engine
  name: agent-intelligence-engine
  config:
    mode: assisted
    # Optional: omit and the engine derives routes from the models DSH serves.
    models:
      fast: deepseek/deepseek-flash
      economy: qwen/qwen-flash
      reasoning: deepseek/deepseek-pro
      vision: gemini/gemini-flash
    modelAliases:
      cheap: { provider: qwen, model: qwen-flash }
    pricing:
      - provider: deepseek
        model: deepseek-flash
        inputPerMillion: 0.10
        cachedInputPerMillion: 0.02
        outputPerMillion: 0.40
        updatedAt: '2026-11-29'
        source: provider price page
    routing:
      maxEscalationsPerTask: 2
      breakerFailureThreshold: 3
      breakerCooldownMs: 60000
    limits:
      maxConcurrentTasks: 2
      maxCostUsdPerTask: 0.25
      maxLlmCallsPerTask: 40
```

`models` accepts `provider/model`, an alias name, or `{ provider, model, reasoningEffort? }`.
An invalid configuration fails plugin activation with the exact path, for example
`Invalid configuration at config.mode: must be one of passive, assisted, managed`.

## Settings (GUI)

There are two GUI surfaces, because the two DS Bot front ends differ:

- **DS Bot desktop app / Web-UI app:** ask any Bot *"open the Agent Intelligence Engine settings"*.
  The Bot calls `aie_settings_view`, renders DS Bot's declarative widget card with a mode choice,
  auto-route toggle, route choices, budget numbers and **Save**, then applies the submitted values
  with `aie_config`. The card is a normal DS Bot view: no HTML, no scripts, and the answer returns
  to the Bot. A system-prompt line teaches Bots this flow.
- **DSH Web / DSH Desktop (the DSH front end, not DS Bot's own app):** a real
  **Settings → Agent Intelligence Engine** page, backed by the plugin's volatile `Config` fields.

## Settings page in DSH's own front end

**Settings → Agent Intelligence Engine** in DS Bot (or the DSH Plugins page where DS Bot is not
installed) edits everything the engine needs:

![Agent Intelligence Engine settings page](docs/settings-page.png)

- integration mode, auto-routing on/off;
- one route per class (`fast`, `economy`, `reasoning`, `vision`, `decision`) chosen from a dropdown of the
  models DS Bot is connected to, with **Auto** to derive it from the served models and a
  **Custom route…** escape hatch;
- per-task cost and LLM-call budgets, and price cards as JSON.

A save writes the profile's configuration and the running engine picks it up within about a second
— no restart and no file editing. Provider routes and API keys are still **Settings → Models**:
the engine routes to whatever DSH serves there. The `aie_config` tool remains for scripted use.

## Tools

| Tool | Use |
| --- | --- |
| `aie_status` | Mode, health, configured routes, open breakers, metrics summary |
| `aie_dashboard` | Draw a read-only card in the chat: routes in effect, completed turns, route decisions, success rate, estimated cost, open breakers and the last routed turns |
| `aie_route` | Classify and route one operation; `apply: true` with `agentId` applies the decision to a live agent between steps |
| `aie_execute` | Plan (decision route), act, verify, recover and report one task; each internal call runs on its own class. The report carries `accounting` — wall time, model calls and the route of every call |
| `aie_metrics` | Metrics and, with `taskId`, that task's budget plus the same `accounting` shape built from the ledger |
| `aie_browser_*` | Seven browser tools registered only when the opt-in provider takes DS Bot's browser slot (see below); `aie_browser_test` runs a declarative flow plus checks with measured conditions |

## Honest accounting

A task report is only useful if its cost is measurable, so `aie_execute` returns
`accounting` next to the report it already returned:

```json
"accounting": {
  "taskId": "qa-run-1",
  "wallMs": 4210,
  "modelCalls": 3,
  "routes": [
    { "step": "op-1", "route": { "provider": "deepseek", "model": "deepseek-flash" }, "durationMs": 1330 },
    { "step": "op-2", "route": { "provider": "deepseek", "model": "deepseek-flash" }, "durationMs": 1180 }
  ]
}
```

- `wallMs` is measured wall time for the task, not a sum of estimates.
- `modelCalls` is the number of model calls that actually completed.
- `routes` names the provider/model of each call, in order, with its own duration. The turn's
  planning call and the internal calls are both in the list, so a mixed task is readable.

`aie_metrics` with a `taskId` returns the same shape from the ledger (attempt records know calls
and latencies), and a UI-test report can carry it too: the runner makes no model call of its own,
so the owner of the planning/vision call attaches them with `withModelAccounting(report, calls)`.
The DS Bot browser provider is the natural caller; until its tool passes them, a UI-test report
reports no accounting rather than inventing one.

## Why `modelsKnown` or `pricingCards` can read 0

These two numbers answer different questions and are reported separately:

- **`modelsKnown`** is what *discovery* found: models the host's `llm` service reports through
  `listProviders()`/`listModels()`. It is 0 when no model service is attached, or when the host
  serves no catalog. Discovery used to read 0 while the host did serve models, because DSH names a
  provider `{ id, name }` and `name` is a label, not the route key `listModels` expects; the source
  is now normalized to the route `id`. If it is still 0, use `routesConfigured` (below): configured
  routes run regardless of discovery.
- **`routesConfigured`** (in `aie_status`, above the dashboard table) is the distinct
  `provider/model` pairs the **configuration** names. It is known even when discovery has not
  answered, so a status read can distinguish "the host tells me nothing" from "nothing is set".
- **`pricingCards`** is the number of price cards in the configuration. **0 is correct there**:
  DSH publishes no prices, and the engine deliberately does not invent them. With no price card a
  route still runs and its cost is reported as unknown (`pricedAttempts` stays 0) instead of a
  fabricated number. Add prices in the settings page or with `aie_config` `pricing` if you want
  estimated cost.

## Browser provider (opt-in)

When DS Bot serves its browser slot, the engine registers a provider (`aie:browser`) with seven
tools: `aie_browser_open`, `aie_browser_snapshot`, `aie_browser_act`, `aie_browser_test`,
`aie_browser_wait`, `aie_browser_look`, `aie_browser_shot`. With a vision model attached,
`look` returns screenshot-grounded coordinates and `act` falls back to them when the DOM cannot
resolve a named target — vision proposes, the act then verifies the effect like any other action. The snapshot carries refs, roles, names, boxes, viewport/DPR/scroll, and
obstruction; `act` resolves DOM-first, scrolls into view, refuses an obstructed click, verifies the
effect and retries once with a fresh observation.

A test declares its work as data, never as code: `aie_browser_test` takes an optional **flow**
(`open`, `act`, `wait`, `assert`, `shot`, `viewport` in order) and then a list of checks. A check is
a condition plus optional **measurements**, and the measurements are returned as numbers:

- conditions: `url`, `text`, `element`, `attribute`, `style`, `geometry`, `equal`, `scroll`,
  `console` — presence/state checks stay the portable core, and the numeric kinds exist where a
  provider can expose the value;
- measurements: `geometry` (size/box), `equal` (two targets share a size within a tolerance),
  `square` (rendered square within a tolerance), `scroll` (overflow on an axis, in pixels), `style`
  (computed properties), plus `attributes`, `count` and `duration` where the driver can read them.

A measurement a provider cannot expose is reported as unknown, never as passing, and an assertion
on it therefore does not silently go green. Writes still go through DS Bot's approval gate:
the host now passes it into a custom `openSession`, so a third-party session is not a way around
the gate. Switch to it in the Plugins panel's browser slot; `builtin:refs` remains the default.

## Programmatic API

```ts
import { AgentIntelligence } from 'agent-intelligence-engine'

const engine = new AgentIntelligence({
  config: { mode: 'assisted', models: { fast: 'deepseek/deepseek-flash' } },
  llm: ctx.llm,
})

const decision = engine.route({ text: 'open the settings page', taskId: 't-1' })
await engine.applyToAgent(agent, decision)          // between steps only

// A call the plugin makes for itself does not inherit the turn's route.
const internal = engine.routeInternal('ui-test-plan', { text: 'submit the form' })
internal.routeClass                                  // 'fast'

engine.recordAttempt({ route: decision.route!, routeClass: decision.routeClass, category: decision.category, ok: true, taskId: 't-1', usage: { inputTokens: 900, outputTokens: 120 } })
engine.budget('t-1')
engine.status()
```

Inside DSH the same object is the `agentIntelligence` service, so other plugins can inject it
instead of importing this package.

The mapping itself is `INTERNAL_ROUTE_CLASS`, and the accounting helpers `accountingOf(report)` /
`accountingFromAttempts(taskId, attempts)` are exported from `src/core/service.ts` (compiled to
`lib/core/service.js`) for an in-package caller such as the browser provider; `withModelAccounting`
is re-exported from the package root through `testing`.

## Benchmark

```sh
node bench/run.mjs
```

Compares fixed strategies with the routed one on one declared workload. It measures decisions, not
providers: every latency, price and quality is a declared model card, so a run is deterministic.

## Development

```sh
npm ci          # TypeScript for the build
npm run build   # src/ → lib/ (committed; the installed package runs lib/)
npm test        # unit tests against lib/
npm run lint    # oxlint from the repository's existing installation
npm run check   # typecheck + lint + stale-build check + tests
```

`lib/` is committed because DSH requires Node ≥ 24.9 and Node does not strip types inside
`node_modules`; the installed package must run compiled JavaScript. Change `src/`, run
`npm run build`, and commit both.

## Licence

Apache-2.0, the same as DS Bot.
