# Browser solver measurements

The browser is an additional interface. Keep both Python entry points available.
The tests below establish feasible browser searches on real maps. They do
not establish near-native speed or the same solution quality for every scenario.
For the current full Attila planner, see the
[20-second comparison](#joint-attila-search-with-a-20-second-limit).

## Identical solver inputs

The [replay harness](../tools/web_benchmark.py) captures the direct CP-SAT
model at the native search boundary for each benchmark scenario. CP-SAT is
the OR-Tools constraint programming solver. It replays the binary representation
with the same number of workers, linearization level, time limit and random
seed in each runtime. The Python checker evaluates every returned assignment
against the original integer rows, products, objective and upper bound.
Run from the root after installing the [browser dependencies](../web/README.md).
The Node.js binary on PATH must be version 24 or newer.

```sh
mkdir -p benchmark-results/web
uv run --frozen python -m tools.web_benchmark \
  --scope all --scope single --scope pair --scope eight \
  --seconds 6 --repeat 3 > benchmark-results/web/replay.jsonl
```

[Raw replay records](../reports/web-replay.jsonl) cover Apple M4 with 16 GiB
of memory, macOS 27.3.1, Chromium 153.0.8010.12, OR-Tools 9.15 and
`cp-sat-wasm` 2.2.2. Each case used four solver workers, one cold run
(seed 0), then three measured runs (seeds 1 to 3). The table shows medians
in seconds. Single-province timings include the search call through completion
or timeout. Full-map timings end at the first feasible solution. Times exclude
scenario preparation. Objectives in the raw replay are solver-scaled integers.

| Game | Single native | Single browser | Full map native first | Full map browser first | Browser full map with a solution |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shogun 2 | 0.006 | 0.011 | 0.150 | 2.332 | 3/3 |
| Rome II | 2.526 | 4.910 | — | — | 0/3 |
| Attila | 0.499 | 0.882 | 2.620 | 4.232 | 3/3 |
| Three Kingdoms | 0.031 | 0.136 | 1.603 | 4.107 | 2/3 |

Only successful searches contribute to first-solution medians. Both runtimes
proved the full Shogun 2 optimum once. Attila returned identical full-map
objectives and bounds in all measured searches. Neither runtime produced a
full Rome II layout at six seconds. The machine was in use, including a
competing media process during the Three Kingdoms case. Short, multithreaded
searches are variable. The sample is too small for a reliable tail estimate.

The browser process tree peaked at about 0.65–1.27 GiB of summed resident
memory on the full cases. Shared pages can be counted more than once.
The sample interval was 250 milliseconds. Native memory was sampled after
the searches and cannot be treated as a comparable peak. These measurements
exclude the application's model-building and rendering costs.

## Production planner

The planner constructs its own models. Its search space and bounds can
differ from those of the native direct replay. Run the following separately
from other benchmarks. The second command starts a temporary Vite preview
server, selects the full map and Together mode in Chromium, and saves each
batch's browser export. Run zero is a warmup. Each pass opens a fresh page
and visits the four games in order. The first solver load is therefore part
of the Shogun 2 timings on each pass.

```sh
cd web
pnpm build
node tools/holdings.ts ../benchmark-results/web/holdings 10 2
cd ..
uv run --frozen python -m tools.web_validate benchmark-results/web/holdings/*.json
```

[Recorded application trials](../reports/web-holdings.jsonl) include two
formulations, four threads and a ten-second limit per solve. Both warmed
trials for every game returned feasible layouts. The numbers below show
the range of those two measured trials with the retained formulation
(`before`). Income is per turn. The gap is the remaining possible improvement
relative to the feasible income according to the solver's upper bound.

| Game | Income range | Gap range |
| --- | ---: | ---: |
| Shogun 2 | 83,597–83,909 | 4.00–4.39% |
| Rome II | 397,182–398,970 | 319–356% |
| Attila | 675,263–707,034 | 544–575% |
| Three Kingdoms | 71,942–71,999 | 5.32–5.41% |

The experimental formulation (`after`) used extrema within disjoint sets of
mutually exclusive upgrades to narrow product domains. It found 84,071.498
for Shogun 2 twice, but Attila fell to 640,906–682,796 and Three Kingdoms
fell to 67,754 on one run. The change was discarded. All 24 exports,
including warmups, passed native replay of the selected buildings, constraints
and income. The reports preserve the measured values and timings. The
large export files are generated locally.

The shipped site was about 78 MiB uncompressed on disk, including all
factions, two CP-SAT runtime variants and HiGHS. The campaign index is
about 132 KiB. The browser requests the selected faction and solver as
needed. No desktop Windows or Linux machine, physical phone, or installed
game build was benchmarked here.

## Joint Attila search with a 20-second limit

The [timed Attila trials](../reports/web-attila.jsonl) cover the default Eastern
Roman Empire, all 62 provinces together, fertility 5, all research, Orthodox
Christianity, automatic borders and no optional requirements. The table
uses seed 0, eight threads, CP-SAT and the same model with 10,500 variables,
6,026 linear constraints and 1,166 products.

| Production build | Income per turn | Remaining gap | Proved | Wall time | Peak memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct search | 1,327,249–1,368,421 | 33.63–40.07% | 0/3 | 20.54–21.13 s | 2.21 GiB |
| Province groups with shared download | 1,581,054.81–1,581,585.25 | 0–0.69% | 1/3 | 19.60–20.62 s | 1.67 GiB |
| Tuned province groups with shared download | 1,581,585.25 | 0% | 3/3 | 14.96–16.10 s | 1.57 GiB |

With the retained settings, median income increased 16.7% from 1,354,857.95
to 1,581,585.25. The median gap fell from 36.76% to zero. The direct build
reached its time limit on every run, so these numbers cannot establish a
speed ratio for proving the optimum. The gap divides the possible improvement
by the absolute income of the incumbent, the best layout so far. Before
tuning, the second run with the shared download found the maximum but
still had a 0.47% gap when time ran out.
Three repeats cannot establish tail latency or predict timings for other
devices, factions, requirements or browsers.

The browser adapts the [native Attila method](investigations/attila-joint-bounds.md)
to its own compiled model. It keeps product definitions and their inputs
together. For each cross-group building constraint it substitutes optimistic
domain bounds for the outside choices. Each original layout remains possible
in these relaxed groups. Adding the certified group upper bounds and the
objective offset once gives an upper bound on the joint optimum. The browser
checks the combined assignment against the original model before comparing
its income to that bound. Conflicting choices may guide the joint search as
a hint. They cannot become a result without passing the original constraints.

The first pass tries to obtain a whole layout early. Further passes start
larger unresolved groups first and reuse their previous solutions. The group
phase uses up to 95% of a timed search and at most 120 seconds. Unfinished
work goes to the complete model with the remaining budget. Manual and gap
searches have no overall time limit.

### Reproduction

The trials ran serially on an Apple M4 with 16 GiB of memory, macOS 27.3.1,
Node.js 24.22.3, Chromium 153.0.8010.12 and cp-sat-wasm 2.2.2. Each series
used a fresh browser, a fresh page per run and one excluded warmup (run 0).
Wall time starts at the button click and includes setup, solving, validation
and displaying the result. Peak memory covers the full series including
warmup. The measurement sampled the summed resident size of the Node.js
driver, local preview and browser process tree every 250 milliseconds using
[`tree_kib`](../tools/web_benchmark.py). Shared pages may be counted repeatedly.

Use the current [driver](../web/tools/holdings.ts) with the production output
from revision `c17a93f` for `direct` or the current build for `groups-tuned`.
The driver accepts an optional game name, thread count and Attila settings
file after the repeats. A percent sign selects a gap target without a time
limit.

```sh
cd web
pnpm build
node tools/holdings.ts ../benchmark-results/web/attila 20 3 Attila 8
cd ..
uv run --frozen python -m tools.web_validate benchmark-results/web/attila/Attila-*.json
```

The first two group series in the report used the browser cache for the
solver binary. With default probing, which tests possible values during
preprocessing, one of three measured runs proved the optimum. Disabling
probing only in the province workers produced three proofs. Later builds
share one downloaded binary because WebKit downloaded a copy per worker
during testing.

The final build also turns off implied bounds and three families of cuts
in the province workers. Cuts are extra inequalities that help rule out
fractional solutions. Their computation can cost more than it saves on
these smaller models. The settings are `useImpliedBounds`, `addCgCuts`,
`addMirCuts` and `addZeroHalfCuts` in the
[province worker](../web/src/group-worker.ts). The joint solver keeps its
original settings.

### Native application reference

The [native trials](../reports/web-attila-native.jsonl) used the same exported
request, eight threads, seed 0 and a 20-second search budget. The installed
1.5.0 wheel ran with Python 3.14.7 and OR-Tools 9.15.6755 on the same Mac.
After one warmup, the three runs returned 1,396,500.27–1,400,672.74 income
with a median of 1,396,625.95. All three reached the time limit. The browser
found 13.2% more income at the median and proved its result on this case.

The [native search](../games/tw/attila/joint_search.py) skips group preparation
with less than 45 seconds left. The two applications use different formulations
and search strategies. These measurements do not establish a general speed
advantage for either runtime. The terminal divides the remaining possible
improvement by the absolute upper bound. The browser divides by absolute
incumbent income. For the median native result these give 61.09% and 156.98%
respectively, from the same upper bound of 3,589,075.415.

Native wall time was 27.14–27.28 seconds from entering the case service
through validation, excluding interpreter startup and imports. Peak resident
memory across the four processes was 2.60 GiB, sampled as above. Each run
started a fresh process and session. The following reproduces a single call
using an export from the 20-second driver command above. Run from the
repository root after `uv build`.

```sh
uv pip install --offline --no-deps --target benchmark-results/web/native-reference/site \
  dist/napolitain_twoptimizer-1.5.0-py3-none-any.whl
uv run --frozen python -I - <<'PY'
import json, sys, time
from pathlib import Path
root = Path("benchmark-results/web")
sys.path.insert(0, str((root / "native-reference/site").resolve()))
from twoptimizer.models import RunConfig
from twoptimizer.service import solve_case
from twoptimizer.session import RunSession
row, = json.loads((root / "attila/Attila-1.json").read_bytes())
config = RunConfig.from_dict(row["request"])
session = RunSession()
start = time.perf_counter()
case = solve_case(config, session=session)
print(time.perf_counter() - start, case.income, case.solver.bound, case.solver.status)
PY
```

### Gap targets and additional building rules

The report includes two further workloads. The first uses a 5% gap
target on the same map. The second requires at least one workshop and
limits the search to 12 seconds. The extra constraint links provinces, so
the best individual choices may no longer fit together. The complete model
must enforce the requirement.

An alternative (`groups-refine`) kept the extra cuts on the first pass
and applied the gap target to individual groups on later passes. It still
checked the whole-map gap before stopping. The table shows medians of
three measured runs after one warmup, with the same hardware and settings
as above. These additional trials did not sample memory.

| Workload | Province settings | Income per turn | Remaining gap | Wall time |
| --- | --- | ---: | ---: | ---: |
| 5% gap | Retained | 1,572,076.63 | 4.93% | 16.09 s |
| 5% gap | Alternative | 1,577,040.83 | 4.92% | 15.08 s |
| Workshop | Retained | 1,537,902.51 | 22.83% | 12.51 s |
| Workshop | Alternative | 1,507,397.17 | 22.52% | 12.47 s |

The alternative improved median income by 0.3% on the gap target but lost
2.0% on the workshop requirement. In the 20-second trials, it proved the
same optimum on all three runs in 17.58–18.02 seconds with a 1.72 GiB peak.
The simpler settings stayed in place.

```sh
cd web
out=../benchmark-results/web
node tools/holdings.ts "$out/attila-gap" 5% 3 Attila 8
printf '%s\n' '{"campaign":{"building_rules":[{"buildings":["att_bld_all_industry_major_generic_1"],"minimum":1}]}}' > "$out/workshop.json"
node tools/holdings.ts "$out/attila-rule" 12 3 Attila 8 "$out/workshop.json"
cd ..
uv run --frozen python -m tools.web_validate benchmark-results/web/attila-gap/Attila-*.json benchmark-results/web/attila-rule/Attila-*.json
```

### Download size

A fresh page requested no solver in Chromium 153, Firefox 155 or WebKit
26.6. These measurements cover response bodies on a local server with Brotli
compression at quality 5 and a 10-minute cache lifetime. The page and
first full-map Attila search together transferred 2.35–2.39 MiB
(mebibytes) through the first layout meeting a 60% gap target. Each browser
requested one WebAssembly file for the eight province workers.

| CP-SAT runtime | On disk | Compressed response |
| --- | ---: | ---: |
| JavaScript Promise Integration | 6.92 MiB | 2.11 MiB |
| Asyncify compatibility build | 10.93 MiB | 3.00 MiB |

The [runtime loader](../web/README.md#architecture-and-verification)
selects one build. Forcing the compatibility path in Chromium also produced
a layout that passed native validation. Actual transfers depend on the host's
compression, caching and the selected faction.
