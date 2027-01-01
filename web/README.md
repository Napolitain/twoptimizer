# Optimizer

[Open Optimizer](https://optimizer.mxboucher.me/), build the
[static site](../README.md#browser-planner) or use `pnpm dev` in this directory
for development. The browser package uses the template-svelte toolchain.
Both terminal interfaces and the Python package keep their existing dependencies.
Hearts of Iron IV is outside this browser release.

## Pick a campaign

Choose a game and faction, then click provinces on the map or search the list.
Drag to pan, zoom in for small provinces and use **Fit** to return to the whole map.
Shogun 2, Rome II and Attila show clickable province outlines. Hover or focus a
province to see its name. Press Space or Enter to change its selection. In Rome II
and Attila, zooming in also reveals nearby province names. Islands belonging to
one province select together. The three Rome II reference layouts are available
individually in the list. **Full map** selects named provinces.
Three Kingdoms uses an alphabetical grid because its historical data has partial
borders and lacks positions.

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
- **Compare both solvers** runs each backend on the same input. Sort results
  by income, gap, time or faction. OR-Tools CP-SAT (constraint programming with
  a Boolean satisfiability solver) supports multiple search threads. HiGHS
  solves a mixed-integer linear program on one thread.

## Choose when to stop

The **Stop condition** above the run button applies separately to each search.
A single search defaults to manual stop. A batch starts with 20 seconds per
search. Once you choose a mode or enter a limit, that choice stays in effect
for the tab, including when you change games or switch to a batch.

- **Manual stop or proof** runs until you stop, the solver proves an optimum
  or it proves that no feasible layout exists. A whole map may take a long time.
- **Seconds** and **Minutes** set a time limit. Fractional values are allowed.
  Model preparation, loading and validation can add to elapsed time.
- **Target gap** stops when the solver's upper bound on income is close enough
  to the best feasible income. At 1,000 income and an upper bound of 1,050,
  at most 5% improvement remains. This is a guarantee about the model. The true
  improvement could be zero. A 0% target requests a proof. Gap mode has no
  time limit.
- **Stop** or Escape interrupts search and skips the rest of the batch.
  The result shows the best checked layout if one is available. If a browser
  cannot share memory, Stop recovers the last checked layout sent to the page
  and clears the worker cache. **Force stop** or a second Escape discards
  the active search and its cache. Completed results stay visible.
- **Feasible** means the returned layout passed the model checks. **Optimal**
  means the solver proved no better income is possible under that model.
  A positive remaining gap is reported as feasible even when the solver
  considers the requested tolerance an optimum. Change the stop condition
  and run again to start a new search with a saved layout and upper bound.
  The solver restarts its search tree.
  **Unknown** can mean the time limit expired before finding any layout.
  It does not prove infeasibility. The gap divides the remaining possible
  improvement by the absolute income, with a small floor at zero.
- Results are held in memory. Export the current batch before starting a new
  one. JSON includes inputs, assumptions, catalog identity, timing, objectives,
  bounds, placements and metrics. CSV (comma-separated values) flattens the
  placements. Both include the time limit in seconds, target gap and stop
  reason. These are browser reports. Existing terminal report schemas
  remain unchanged.

## Large Attila holdings

For **Full map** and **Together**, try **Target gap** with 5% if you want a
layout with a known limit on possible improvement. Leave **Manual stop or
proof** selected to keep searching for the exact maximum. During preparation
the counter shows how many province groups have finished the current pass.
Once **Best** appears, Stop can return a checked whole-map layout.

With at least two threads, the CP-SAT solver can prepare large Attila searches
in parallel. It groups provinces that share nonlinear calculations, temporarily
relaxes restrictions between groups and finds an income upper bound for each.
It accepts a combined layout only after checking every original constraint.
If its income matches the sum of the upper bounds including fixed income, the
layout is optimal. Otherwise the solver can improve the groups or search the
complete model with the tighter bounds. Custom rules may prevent the groups
from fitting together.

Preparation requires at least eight groups and enough time for a first pass.
It uses up to eight of the requested threads and counts toward a timed search.
After preparation, the joint solver can use all requested threads. Hosts
without shared memory use the joint solver directly.

## Static hosting

Upload the contents of `dist/` together. The build uses relative paths and
works in a subdirectory. Serve over HTTPS or localhost with the Wasm media
type `application/wasm`. Configure cross-origin isolation on every response,
including `304 Not Modified` responses for cached worker files, to enable
parallel search. Hosts that support [the headers file](public/_headers)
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

### Publish the production site

The `optimizer` Worker serves [static assets](https://developers.cloudflare.com/workers/static-assets/)
on its own [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).
After building the site, run this packaging check from the repository root
with Wrangler 4, Cloudflare's command-line tool.

```sh
wrangler deploy --dry-run --strict --no-autoconfig --name optimizer \
  --domain optimizer.mxboucher.me --compatibility-date 2026-12-31 --assets ./web/dist
```

For a production release, verify the account with `wrangler whoami` and remove
only `--dry-run` from the command. This publishes `web/dist/` immediately.
Open the secure site, select **Attila**, **Full map** and **Together**, then
check that multiple threads are available. Export the result and run the
independent checker below.

With the three Playwright browsers installed, run the browser suite against
the public release from the repository root. This command downloads the
live assets and runs searches locally. It skips the local preview server.

```sh
pnpm --dir web exec playwright test --config playwright.production.config.ts
```

## Province outlines

The [map generator](../tools/web_map.py) uses the same pinned
[CampaignMapToolkit grids](https://github.com/TW-Campaign-Map-Modding-Team/CampaignMapToolkit/tree/d7e27bacaf9a5b4656b483b47b4e6212ad3a6cb4/Templates)
as the [campaign border catalogs](../docs/usage.md#bundled-campaign-geography).
It merges regions by province, traces coastlines and shared borders, then
simplifies the outlines into Scalable Vector Graphics (SVG) paths. Very small
features can disappear at this scale. The markers sit inside the provinces
and do not indicate settlements. The solver still uses the catalog border pairs.

Normal builds use the [checked-in outlines](src/maps) and need no raw maps.
To regenerate them from the repository root, save the `map.hex` file from
each campaign under the corresponding name below. The generator verifies
the file against the checksum in that game's `campaign_map.json`.

```sh
uv run --frozen python -m tools.web_map rome2 /tmp/rome2-map.hex
uv run --frozen python -m tools.web_map attila /tmp/attila-map.hex
```

## Architecture and verification

[The build exporter](../tools/web_catalog.py) reads the application registry,
reference files and Python engine records. It creates a content-addressed file
per faction or shared roster and a campaign index. It bundles the locked
[CP-SAT](https://github.com/Axelwickm/or-tools-wasm) and
[HiGHS](https://github.com/ERGO-Code/highs-js) browser distributions locally.
Python and Node.js are build and verification tools only.

The CP-SAT package ships two WebAssembly builds. Browsers with JavaScript
Promise Integration (JSPI) can pause and resume compiled code directly.
Other browsers use the larger Asyncify build, which includes code for that
purpose. Only the selected build loads when the first CP-SAT search begins.
For Attila province groups, the parent worker fetches one binary and shares
the downloaded bytes with the group workers. Each worker uses its own local
address during compilation. This avoids relying on a shared browser cache.
See the [runtime selection](https://github.com/Axelwickm/or-tools-wasm)
and [Asyncify documentation](https://emscripten.org/docs/porting/asyncify.html).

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
uv run --frozen python -m tools.web_validate /path/to/optimizer.json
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
