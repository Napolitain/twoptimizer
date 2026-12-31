<script lang="ts">
    import { onMount } from 'svelte';
    import workerUrl from './worker.ts?worker&url';
    let generation = 0;
    import Atlas from './Map.svelte';
    import Settings from './Settings.svelte';
    import StopCondition from './StopCondition.svelte';
    import Results from './Results.svelte';
    import { defaults, type Catalog, type Request } from './lib/types';
    import { jobs, pairs, references } from './lib/compile';
    import { at } from './lib/model';
    import {
        defaultPolicy,
        formatGap,
        gapPercent,
        limits,
        stopLabel,
        stopMode,
    } from './lib/search';
    import { stoppedCheckpoint, type Command, type Message, type Result } from './results';

    let games = $state<Catalog[]>([]),
        c = $state<Catalog>(),
        r = $state<Request>();
    let selected = $state<string[]>([]),
        filter = $state(''),
        compare = $state(false),
        advanced = $state(''),
        borders = $state(''),
        all = $state(false);
    let others = $state<string[]>([]);
    let both = $state(false);
    const compareRules = $derived(
        compare &&
            Boolean(
                r &&
                (r.constraints.required_buildings.length ||
                    r.constraints.forbidden_buildings.length ||
                    r.constraints.minimum_religious_influence !== null),
            ),
    );
    const batchSize = $derived(
        (r?.joint && selected.length ? 1 : selected.length) *
            (all ? (c?.choices.factions.length ?? 0) : new Set([r?.faction, ...others]).size) *
            (both ? 2 : 1) *
            (compareRules ? 2 : 1),
    );
    let policy = $state(defaultPolicy());
    const mode = $derived(stopMode(policy, batchSize));
    const condition = $derived(stopLabel(policy, mode));
    let targetGap: number | null = null;
    let flag: Int32Array | null = null;
    let checkpoint: Result | undefined;
    let searchStart = 0;
    let results = $state.raw<Result[]>([]),
        active = $state(0),
        errors = $state<string[]>([]),
        busy = $state(false),
        phase = $state(''),
        stopping = $state(false);
    let income = $state<number>(),
        bound = $state<number>(),
        elapsed = $state(0),
        started = 0;
    let worker: Worker | undefined,
        queue: Request[] = [],
        index = $state(0),
        total = $state(0);
    let output = $state<HTMLDivElement>();
    const list = $derived(
        c?.choices.provinces.filter(([name, id]) =>
            (name + ' ' + id).toLowerCase().includes(filter.toLowerCase()),
        ) ?? [],
    );
    const names = $derived(new Map(c?.choices.provinces.map(([name, id]) => [id, name])));
    function selectGame(game: Catalog) {
        c = game;
        r = defaults(game);
        r.workers = Math.min(8, Math.max(1, navigator.hardwareConcurrency - 1));
        selected = [r.province];
        filter = '';
        compare = false;
        advanced = '';
        borders = '';
        all = false;
        both = false;
        others = [];
        results = [];
        errors = [];
        phase = '';
    }
    function toggle(id: string) {
        selected = selected.includes(id) ? selected.filter((k) => k !== id) : [...selected, id];
    }
    function message(error: unknown) {
        return error instanceof Error ? error.message : String(error);
    }
    onMount(() => {
        void fetch('./data/index.json')
            .then(async (response) => {
                if (!response.ok) throw Error('Could not load campaign index.');
                const data = (await response.json()) as { games: Catalog[] };
                games = data.games;
                selectGame(at(games, 0));
            })
            .catch((e: unknown) => {
                errors = [message(e)];
            });
        const timer = setInterval(() => {
            if (busy) elapsed = (performance.now() - started) / 1000;
        }, 150);
        return () => {
            clearInterval(timer);
            worker?.terminate();
        };
    });
    function send(cmd: Command) {
        worker?.postMessage(cmd);
    }
    function dispatch() {
        const request = queue[index];
        if (!request || stopping || !c) {
            busy = false;
            phase = stopping ? 'Stopped' : 'Complete';
            return;
        }
        if (!worker) {
            // A cancelled module load may still be cached as failed by WebKit.
            const url = new URL(workerUrl, document.baseURI);
            url.searchParams.set('generation', String(generation++));
            worker = new Worker(url, { type: 'module' });
            worker.onmessage = (event: MessageEvent<Message>) => {
                receive(event.data);
            };
            worker.onerror = (e) => {
                errors.push(e.message || 'Solver worker failed');
                force();
            };
        }
        income = undefined;
        bound = undefined;
        checkpoint = undefined;
        searchStart = performance.now();
        phase = 'Preparing';
        flag = globalThis.crossOriginIsolated ? new Int32Array(new SharedArrayBuffer(4)) : null;
        send({
            type: 'solve',
            catalog: $state.snapshot(c),
            request,
            targetGap,
            flag,
            baseline: compareRules && index % 2 === 1,
            root: new URL('./', document.baseURI).href,
        });
    }
    function showProgress(data: Extract<Message, { type: 'progress' }>) {
        phase = data.phase;
        if (data.income !== undefined) income = Math.max(income ?? -Infinity, data.income);
        if (data.bound !== undefined) bound = Math.min(bound ?? Infinity, data.bound);
    }
    function receive(data: Message) {
        if (data.type === 'checkpoint') {
            checkpoint = data.result;
            return;
        }
        if (data.type === 'progress') {
            showProgress(data);
            return;
        }
        if (data.type === 'result') {
            results = [...results, data.result];
            if (!data.result.baseline) active = results.length - 1;
        } else if (!stopping) errors.push((queue[index]?.faction ?? '') + ' · ' + data.error);
        index++;
        dispatch();
    }
    function advancedSettings(request: Request) {
        const extra: unknown = JSON.parse(advanced);
        if (
            !extra ||
            typeof extra !== 'object' ||
            Object.keys(extra).some(
                (k) => !['campaign', 'region_fertility', 'technologies'].includes(k),
            )
        )
            throw Error('Use campaign, region_fertility or technologies.');
        Object.assign(request.attila, extra);
    }
    function prepare(input: Request, catalog: Catalog) {
        if (!selected.length) throw Error('Select at least one province.');
        const request = $state.snapshot(input);
        const limit = limits(policy, mode);
        request.seconds = limit.seconds;
        targetGap = limit.targetGap;
        if (input.game === 'attila' && advanced.trim()) advancedSettings(request);
        request.adjacency = request.joint ? pairs(borders) : null;
        const factions = all
            ? catalog.choices.factions.map(([, id]) => id)
            : [...new Set([request.faction, ...others])];
        const algorithms: Request['algorithm'][] = both ? ['cp-sat', 'highs'] : [request.algorithm];
        return algorithms.flatMap((algorithm) => {
            const workers =
                algorithm === 'highs' || !globalThis.crossOriginIsolated ? 1 : request.workers;
            return jobs({ ...request, algorithm, workers }, [...selected], factions, compareRules);
        });
    }
    function run(event: SubmitEvent) {
        event.preventDefault();
        if (!c || !r || busy) return;
        errors = [];
        try {
            queue = prepare(r, c);
            index = 0;
            total = queue.length;
            results = [];
            active = 0;
            started = performance.now();
            elapsed = 0;
            busy = true;
            stopping = false;
            dispatch();
            requestAnimationFrame(() =>
                output?.scrollIntoView({ block: 'nearest', behavior: 'instant' }),
            );
        } catch (error) {
            busy = false;
            errors = [message(error)];
        }
    }
    function stop() {
        stopping = true;
        if (!flag) {
            force();
            if (checkpoint) {
                const result = stoppedCheckpoint(
                    checkpoint,
                    bound,
                    (performance.now() - searchStart) / 1000,
                );
                receive({ type: 'result', result });
            }
            return;
        }
        Atomics.store(flag, 0, 1);
        send({ type: 'stop' });
    }
    function force() {
        if (worker) {
            worker.onmessage = null;
            worker.onerror = null;
        }
        worker?.terminate();
        worker = undefined;
        busy = false;
        phase = 'Stopped';
    }
</script>

<svelte:window
    onkeydown={(e: KeyboardEvent) => {
        if (e.key === 'Escape' && busy) {
            if (stopping) force();
            else stop();
        }
    }}
/>
<header>
    <div class="top">
        <div class="brand"><img src="./crest.svg" alt="" width="40" height="40" />Optimizer</div>
        <nav aria-label="Game">
            {#each games as game (game.id)}
                <button
                    disabled={busy}
                    type="button"
                    aria-pressed={c?.id === game.id}
                    onclick={() => {
                        selectGame(game);
                    }}>{game.label.split(' · ')[0]}</button
                >
            {/each}
        </nav>
        <span class="local"><i></i> On this device</span>
    </div>
</header>
{#if c && r}
    <main>
        <form onsubmit={run}>
            <aside class="panel">
                <fieldset disabled={busy}>
                    {#key c.id}<Settings
                            {c}
                            bind:r
                            bind:both
                            bind:compare
                            bind:advanced
                            bind:borders
                            bind:others
                            bind:all
                        />{/key}
                </fieldset>
                <div class="controls">
                    {#if busy}
                        <div class="condition">{condition}</div>
                        <div class="pair">
                            <button type="button" disabled={stopping} onclick={stop}
                                >{stopping ? 'Stopping…' : 'Stop'}</button
                            ><button type="button" onclick={force}>Force stop</button>
                        </div>
                    {:else}
                        <StopCondition bind:policy {mode} />
                        <button type="submit" class="primary" disabled={!selected.length}
                            >{batchSize > 1
                                ? 'Run ' + String(batchSize) + ' searches'
                                : 'Optimize income'} <span>→</span></button
                        >
                    {/if}
                </div>
            </aside>
            <div class="workspace">
                <div class="intro">
                    <div>
                        <div class="eyebrow">{c.label}</div>
                        <h1>Campaign planner</h1>
                    </div>
                    <div class="summary">
                        {selected.length} of {c.choices.provinces.filter(
                            ([, id]) => !references.has(id),
                        ).length}
                        {r.game === 'three_kingdoms' ? 'commanderies' : 'provinces'}
                    </div>
                </div>
                <section class="panel territory">
                    <div class="bar">
                        <h2>Holdings</h2>
                        <div class="switch" aria-label="Optimize provinces">
                            <button
                                type="button"
                                disabled={busy}
                                aria-pressed={!r.joint}
                                onclick={() => {
                                    if (r) r.joint = false;
                                }}>Separately</button
                            >
                            <button
                                type="button"
                                disabled={busy}
                                aria-pressed={r.joint}
                                onclick={() => {
                                    if (r) r.joint = true;
                                }}>Together</button
                            >
                        </div>
                    </div>
                    <div class="picker">
                        {#key c.id}<Atlas
                                {c}
                                {selected}
                                toggle={(id: string) => {
                                    if (!busy) toggle(id);
                                }}
                            />{/key}
                        <div class="directory">
                            <input
                                type="search"
                                aria-label="Find province"
                                placeholder="Find province…"
                                bind:value={filter}
                            />
                            <div class="actions">
                                <button
                                    type="button"
                                    disabled={busy}
                                    onclick={() => {
                                        selected = list
                                            .map(([, id]) => id)
                                            .filter((id) => !references.has(id));
                                    }}>{filter ? 'Select matches' : 'Full map'}</button
                                ><button
                                    type="button"
                                    disabled={busy}
                                    onclick={() => {
                                        selected = [];
                                    }}>Clear</button
                                >
                            </div>
                            <div class="scroll">
                                {#each list as [name, id] (id)}
                                    <label class="check" title={id}
                                        ><input
                                            type="checkbox"
                                            disabled={busy}
                                            checked={selected.includes(id)}
                                            onchange={() => {
                                                toggle(id);
                                            }}
                                        />{name}</label
                                    >
                                {:else}<p>No matches</p>{/each}
                            </div>
                        </div>
                    </div>
                    <div class="selection">
                        {#each selected as id (id)}<button
                                type="button"
                                disabled={busy}
                                title={id}
                                class="tag"
                                onclick={() => {
                                    toggle(id);
                                }}>{names.get(id)} ×</button
                            >
                        {:else}<span>Choose provinces on the map or in the list.</span>{/each}
                    </div>
                </section>
                <div bind:this={output} class="output" aria-live="polite">
                    {#if busy}
                        <div class="panel status">
                            <strong>{stopping ? 'Stopping…' : phase}</strong>
                            {#if total > 1}Search {index + 1} of {total} ·
                            {/if}
                            {elapsed.toFixed(1)} s · {condition}
                            {#if income !== undefined}
                                · Best {income.toFixed(2)}{/if}
                            {#if bound !== undefined}
                                · Bound {bound.toFixed(2)}{/if}
                            {#if income !== undefined && bound !== undefined && income !== 0}
                                · Gap {formatGap(gapPercent(income, bound))}
                            {/if}
                            <progress aria-label="Solving"></progress>
                        </div>
                    {:else if phase === 'Stopped'}<p>
                            {results.length
                                ? 'Stopped. Completed results are still available.'
                                : 'Stopped before a layout was available.'}
                        </p>{/if}
                    {#each errors as error, i (i)}<div class="error" role="alert">
                            {error}
                        </div>{/each}
                </div>
                <Results {results} bind:active />
                <details class="panel notes">
                    <summary>Scope and assumptions</summary>
                    <p>{c.notes}</p>
                    <p>
                        The browser downloads the selected faction data and solver. Campaign
                        settings and layouts stay on your device. Each search can finish early when
                        the solver proves the best income or rules out every layout. Timed searches
                        exclude model preparation.
                    </p>
                </details>
            </div>
        </form>
    </main>
{:else}
    <main>{errors[0] ?? 'Loading campaigns…'}</main>
{/if}
