# Browser campaign planner

Build the [static site](../README.md#browser-planner) or use `pnpm dev` in this
directory for development. The browser package uses the template-svelte toolchain.
Both terminal interfaces and the Python package keep their existing dependencies.
Hearts of Iron IV is outside this browser release.

## Pick a campaign

Choose a game and faction, then click provinces on the map or search the list.
Drag to pan. Use the zoom buttons for small provinces. Shogun 2 uses bundled
polygons. Rome II and Attila show province centers connected by known borders.
Three Kingdoms uses an alphabetical grid because its historical data has partial
borders and lacks positions. The three Rome II reference layouts can be searched
individually. Full map selects named provinces.

- **Separately** runs one search per province. **Together** optimizes a single
  holding with the game's shared effects, food rules and uniqueness limits.
  **Compare factions** adds selected rivals or all factions as sequential searches.
- For custom adjacency, enter an array of province identifier pairs under
  **Neighboring provinces**. A pair declares an undirected border. Hover list
  labels for identifiers. An empty array confirms no borders. Clear the field
  to restore automatic borders. Joint historical Three Kingdoms with nonzero
  corruption needs explicit borders.
- **Building requirements** uses exact catalog identifiers. Compare with
  unrestricted income to remove only required and forbidden buildings and
  minimum religious influence. The baseline keeps your other choices. The
  cost is exact when proven. Otherwise the interval uses the best feasible
  incomes and the upper bounds from the two searches.
- For Attila, the advanced input accepts a JSON (JavaScript Object Notation)
  object with `campaign`, `region_fertility` and `technologies` from the terminal
  request. See the [Thracia example](public/campaign.json). Use campaign adjacency for directed links or the
  dedicated border field for undirected pairs. Use the catalog's exact technology names.
  An empty technology list means no research. The objective is always income.
- **Compare both solvers** runs each backend on the same input. Sort results by income, gap, time or faction. Press Escape once to stop and again to force stop.
- The initial 20-second limit applies per search. Clear it for an unlimited
  run. OR-Tools CP-SAT (constraint programming with a Boolean satisfiability
  solver) supports multiple search threads. HiGHS solves a mixed-integer
  linear program on one thread. **Stop** interrupts an isolated CP-SAT search
  and requests its best layout. With synchronous solvers it stops the queue
  after the current search. **Force stop** discards the running worker and its
  cache. Completed results stay visible.
- **Feasible** means the returned layout passed the model checks. **Optimal**
  means the solver proved no better income is possible under that model.
  **Unknown** can mean the time limit expired before finding any layout.
  It does not prove infeasibility. The gap divides the remaining possible
  improvement by the absolute income, with a small floor at zero.
- Results are held in memory. Export the current batch before starting a new
  one. JSON includes inputs, assumptions, catalog identity, timing, objectives,
  bounds, placements and metrics. CSV (comma-separated values) flattens the
  placements. These are browser reports. Existing terminal report schemas
  remain unchanged.

## Static hosting

Upload the contents of `dist/` together. The build uses relative paths and
works in a subdirectory. Serve over HTTPS or localhost with the Wasm media
type `application/wasm`. Configure cross-origin isolation on every response
to enable parallel search. Hosts that support [the headers file](public/_headers)
can use it directly. Otherwise configure these two headers at the host.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The page displays a single-thread warning when isolation is unavailable.
The app loads assets only from its own origin. It sends no player settings or
results to a server. A new game or solver can require a new asset download.
This is a static deployment with local computation, without guaranteed offline
availability. Keep the two solver license files alongside the runtime assets.

## Architecture and verification

[The build exporter](../tools/web_catalog.py) reads the application registry,
reference files and Python engine records. It creates a content-addressed file
per faction or shared roster and a campaign index. It bundles the locked
[CP-SAT](https://github.com/Axelwickm/or-tools-wasm) and
[HiGHS](https://github.com/ERGO-Code/highs-js) browser distributions locally.
Python and Node.js are build and verification tools only.

The worker compiles sparse expressions for the selected holding. Integer
domains and coefficients encode fixed-point income. CP-SAT uses native
integer products. HiGHS uses binary decomposition and bounded linear
constraints. The worker checks returned variables, linear rows, products
and objective against the model with integer arithmetic. It keeps up to
32 results keyed by the catalog, scenario and solver. A prior optimum can
be reused after revalidation. A feasible assignment can seed another run.

The TypeScript code owns browser model assembly and some economic formulas.
Catalog changes flow through the exporter. Changes to Python economics still
need corresponding browser updates and differential tests. The browser checks
cannot catch a wrong formula shared by its compiler and its own constraints.
[The independent checker](../tools/web_validate.py) evaluates exported decisions
through the original game engines. Run it at the repository root on exports
containing feasible or optimal layouts.

```sh
uv run --frozen python -m tools.web_validate /path/to/twoptimizer.json
```

Run browser checks from this directory. Stop any running Vite preview first.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm verify
pnpm exec playwright install firefox webkit
pnpm test:engines
```

The suite includes signed product checks, solver comparisons, all-map model
construction, requests with campaign constraints, real browser downloads
and independent Python replay. See [measurements](../docs/browser-performance.md)
for full-map search commands, hardware and limitations.
