# twoptimizer Development Instructions

This policy applies to this repository.
Keep these instructions aligned with the README, hooks, build configuration and CI.

## Vocabulary

In every reply, teach the user the standard terminology and domain-specific
vocabulary relevant to the task. When the user describes something informally,
give its accepted name so they can look it up and discuss it. At first use,
expand abbreviations and explain each term in plain language using the current
work as context. Distinguish project-specific names from widely used terms.

## Working Policy

Read `README.md`, the relevant source, build configuration, hooks and CI before
editing. Inspect the branch and worktree; preserve unrelated user changes and
keep the work focused on the requested outcome. Finish implementation,
verification and documentation together.

Review the technical assumptions behind user requests and suggest concrete
improvements when evidence supports them. Distinguish preferences, measured
results and hypotheses; explain material tradeoffs while continuing authorized
work without unnecessary approval requests.

Prefer small, clear changes that fit the existing design. Keep entry points thin,
put reusable behavior in testable modules, and refactor excessive complexity
instead of suppressing checks. Do not weaken warnings, type checks, safety rules,
coverage thresholds or tests to make a change pass. Review every autofix,
especially fixes that can change behavior.

Use the latest stable compatible languages, runtimes, tools and dependencies when
selecting or upgrading them. Verify choices against current primary sources and
document compatibility constraints. Respect the existing pinned environment for
routine work; keep dependency upgrades intentional and include the relevant lock
files. Clarify consequential library choices or missing constraints with the user
before adopting them.

## Verification Policy

Use the repository's existing build, lint and test commands. Add meaningful
regression tests for bug fixes and cover new behavior, boundaries and failure
paths. Prefer observable behavior over tests that duplicate implementation.
Use the existing property and mutation testing tools where they help validate
invariants or expose weak assertions.

Run focused checks while iterating. Before committing code, run the repository's pre-commit and pre-push gates and the relevant build, including the
release build when compilation, packaging or performance is affected. Review
autofixes and rerun affected checks after the final edit. Run configured manual
mutation checks when changing critical logic or assessing test quality.

For documentation-only changes, verify commands and paths against the actual
configuration, check formatting and links, and run hooks on the changed files.
Hooks configured to always run still apply. Do not add artificial tests or run
unrelated builds merely to validate prose. Changes to executable examples,
configuration or build instructions may require the corresponding commands.

All required checks must pass before committing. If a required check cannot run,
report the blocker and leave the affected work uncommitted unless the user
explicitly accepts that verification gap. Record exact commands, results and
limitations; distinguish static review, local tests, builds, CI and runtime proof.
Never report an unrun check as passing.

## Performance Policy

Treat performance as part of design, alongside correctness and maintainability.
Consider algorithmic cost, allocations, data layout, I/O, concurrency, dependency
weight and build cost. Prefer efficient supported options, but justify tradeoffs
with evidence and avoid speculative complexity.

Before optimization, establish the workload, baseline and success metric. Clarify
missing latency, throughput, memory, startup or resource constraints with the user
when they affect the approach. Profile to identify the bottleneck, then compare
baseline and candidate on representative inputs using the same toolchain,
dependencies, flags and environment.

Use optimized production builds for performance measurements and test their
correctness. Keep debug, coverage and instrumentation overhead out of the final
comparison. Use repeated runs and appropriate warmups; record variability, relevant
tail latency, peak memory, output size and build cost. Preserve reproducible
commands and results, and report regressions as well as gains. A greeting or
pipeline smoke test is not evidence of an application speedup.

Keep profile-guided optimization optional. Separate training inputs from evaluation
inputs, regenerate profiles after relevant source/toolchain/workload changes, and
check the final optimized artifact. Use only modes supported by this template.
Retain the baseline when gains are within noise or violate agreed constraints.
Respect host resource limits and run competing benchmarks or profiling builds
serially.

## Commit Message Policy

Create git commits automatically as work reaches coherent checkpoints unless the
user explicitly asks not to commit, the worktree contains user-owned changes that
cannot be safely separated, or verification has not reached a reasonable commit
point. Keep commits as granular as practical: one commit per independently
reviewable feature, fix, test, documentation update, refactor, performance change,
build change, CI change, chore or revert. Do not mix unrelated concerns to reduce
commit count, or split a behavior change from the tests, documentation and
generated artifacts needed to understand and verify it. Every commit must pass
the required checks and tests described above before it is made.

Every commit must use a Conventional Commits subject and a highly descriptive
body. Use the type matching the change: `feat`, `fix`, `test`, `docs`,
`refactor`, `perf`, `build`, `ci`, `chore` or `revert`. The body is mandatory:
commit descriptions are the durable audit trail and are used for internal logging.

Use this structure:

```text
<type>[optional scope]: <concise imperative subject>

Task:
- <what the user requested and what changed>

Why:
- <why this matters, what risk it reduces or what workflow it enables>

Approach:
- <how the work was done and why it was preferred over reasonable alternatives>

Verification:
- <exact commands and results, or explicitly accepted verification limitations>
```

Use specific evidence such as affected options, issue numbers and generated files.
Avoid vague subjects such as `fix`, `update` or `changes`, bodies that merely
repeat the subject, and unsupported verification claims. A future reader must be
able to understand the task, motivation and implementation from the commit alone.

## Build and Test Commands

Run commands from this repository's root. Use uv with the committed dependency
lock; `nix develop --command "$SHELL"` supplies an optional environment.

```sh
uv sync --locked
uv run --frozen prek run -a
uv run --frozen prek run -a --hook-stage pre-push
uv build
```

Use `uv run --frozen pytest <path> --no-cov` for focused tests. Hooks run Ruff formatting/linting,
ty and pytest with branch coverage and an 80% coverage gate. Ruff hooks apply safe fixes; request unsafe fixes explicitly and review every diff.
Typing runs without automatic fixes. Keep engine implementation and bundled data in `games/`, the terminal app in
`twoptimizer/`, and tests in `tests/`, grouped by application, optimization and game. Hypothesis properties run with pytest. Preserve Ruff's
cyclomatic complexity limit of 10 and strict typing.

Run `uv run --frozen prek run --hook-stage manual mutmut --all-files` for mutation testing when
applicable. Use `tools/mutation.py` through the hook so survivors fail the check;
account for mutmut's decorated-function limitation when interpreting results.

## Performance Guidance

Measure representative application work with a fixed interpreter and dependencies.
Profile before changing algorithms, allocations or I/O. `uv build` creates a
distribution; this template has no application PGO, AutoFDO or Propeller build.
Interpreter optimization and native extensions require a separately validated
workflow. Coverage output is not optimization training data.

## Repository-specific constraints

Use the existing isolated checkout; do not create a Git worktree unless the user
requests one. Python 3.14 is the supported development and CI target, and the
package requires Python >=3.14. Ruff and ty target Python 3.14. Do not retain
Python 3.12 compatibility workarounds or add an older-Python CI matrix.

Do not reformat bundled game data, reports or legacy solver-result fixtures.
Their tabs, BOMs, empty fields and byte hashes carry source or provenance meaning.
Whitespace hooks exclude those snapshots; source checks still cover all Python.
Online refresh commands change reference data and require explicit intent.

Build with `uv build`; the wheel contains the `games` and `twoptimizer` packages, bundled data,
and the `twoptimizer` console entry point.
Keep canonical module paths stable; update all callers when deliberately removing obsolete APIs. Source distributions include tests and development
configuration. `pyproject.toml` and `uv.lock` own dependencies; use the documented
uv workflow.

## Architecture boundaries

See `docs/architecture.md` for ownership rules and canonical APIs.
Keep reusable numerical and solver machinery in `games/optimization`, which
must not import game engines or the application. Games own economics, placement,
linking-row semantics and independent validation. Native and linear formulations
remain explicit where measured solver behavior justifies them.
Pass `AttilaContext` explicitly to Attila entities, loaders and construction;
there is no generic legacy engine or process-global game state. Use `compile_scenario` and
`SnapshotOptions` for reusable province inputs, and `ComparisonOptions` for search configuration. Keep typed
application objects inside adapters/services and serialize at worker/export
boundaries. Preserve the report schema and verify model signatures and solver
results when changing compilation. Catalogs and building templates are recursively immutable; use `thaw` for
caller-owned custom inputs. Decision containers and solver variables belong to
one compiled model. Keep shared test factories in `tests/support` and fixtures
in `tests/conftest.py`; do not import test collection modules from other tests.
Keep scenario records, validation, constraint compilation, solver execution and
reporting in their owning domain modules. Update source provenance when moving
mathematical code, and bundle terminal style assets in the wheel.

Register games, commands and capabilities in `twoptimizer/registry.py`; keep
game-specific forms and validation explicit. HoI4 remains in this repository with
its maintained data pipeline and hourly planning modules.
CLI parsers and TUI widgets must translate inputs into shared application requests.
Use `RunRequest`/`RunConfig`, `make_jobs` and `solve_case` for validation, expansion,
scenario preparation and typed results. Keep native solver invocation and result
adaptation in `twoptimizer.adapters`; keep process lifetime, progress transport
and cancellation in `CaseRunner`. Preserve legacy report shapes with boundary
serializers, not separate optimization paths. Use explicit request/result
serialization for workers instead of `dataclasses.asdict`. Total War objectives
are income only; campaign target constraints remain supported, but objective
weights do not. HoI4 uses hourly planning with user-defined equipment and fully
equipped, fully trained division deadlines; among feasible plans, maximize
civilian construction capacity at the final deadline. Equipment targets mean
reserve stockpile in addition to issued division equipment. Do not add a
secondary military-spending objective. Keep HoI4
gameplay-model choices and approximations with the user, and distinguish sourced
game facts from assumptions. Target latest stable vanilla with all gameplay DLC.
Optimize construction, production allocation and recruitment; take research,
focuses and laws from an explicit dated input schedule. Retain advanced joint-holding and campaign capabilities when
changing the request model, and verify semantic results without depending on
tied building choices or timings. Keep proof/incumbent reuse in caller-owned
`RunSession` state and validate reused decisions through the owning engine.
