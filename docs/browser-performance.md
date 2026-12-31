# Browser solver measurements

The browser is an additional interface. Keep both Python entry points available.
The tests below establish feasible browser searches on real maps. They do
not establish near-native speed or the same solution quality for every scenario.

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
