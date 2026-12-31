<script lang="ts">
    import { serialize, comparison, csv, type Result } from './results';
    import { formatGap } from './lib/search';
    let { results, active = $bindable(0) }: { results: Result[]; active?: number } = $props();
    const shown = $derived(results[active]);
    let ordering = $state('finished');
    const sorted = $derived(
        results.map((row, i) => ({ row, i })).sort((a, b) => order(a.row, b.row, ordering)),
    );
    function order(a: Result, b: Result, key: string) {
        switch (key) {
            case 'income':
                return (b.income ?? -Infinity) - (a.income ?? -Infinity);
            case 'gap':
                return (a.gap_percent ?? Infinity) - (b.gap_percent ?? Infinity);
            case 'time':
                return a.timings.total_seconds - b.timings.total_seconds;
            case 'faction':
                return a.faction.localeCompare(b.faction);
            default:
                return 0;
        }
    }
    function fmt(v: number | null) {
        return v === null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 6 });
    }
    function download(format: string) {
        const data = format === 'csv' ? csv(results) : serialize(results);
        const link = document.createElement('a');
        link.href = URL.createObjectURL(
            new Blob([data], { type: format === 'csv' ? 'text/csv' : 'application/json' }),
        );
        link.download = 'optimizer.' + format;
        link.click();
        setTimeout(() => {
            URL.revokeObjectURL(link.href);
        }, 1000);
    }
    const cost = $derived(comparison(results, active));
    let search = $state('');
    const visible = $derived(
        shown?.buildings.filter((b) =>
            (b.region + ' ' + b.building + ' ' + b.id + ' ' + b.province)
                .toLowerCase()
                .includes(shown.buildings.length > 20 ? search.toLowerCase() : ''),
        ) ?? [],
    );
    const regions = $derived(Map.groupBy(visible, (b) => b.site));
</script>

{#if shown}
    <section class="results panel">
        <div class="bar">
            <h2>Results <small>{results.length}</small></h2>
            <div class="actions">
                <button
                    type="button"
                    onclick={() => {
                        download('json');
                    }}>↓ JSON</button
                ><button
                    type="button"
                    onclick={() => {
                        download('csv');
                    }}>↓ CSV</button
                >
            </div>
        </div>
        {#if results.length > 1}
            <label class="sorting"
                >Sort results<select bind:value={ordering}>
                    <option value="finished">Run order</option><option value="income"
                        >Highest income</option
                    ><option value="gap">Smallest gap</option><option value="time"
                        >Fastest first</option
                    ><option value="faction">Faction name</option>
                </select></label
            >
            <div class="runs">
                {#each sorted as { row, i } (i)}
                    <button
                        type="button"
                        aria-pressed={i === active}
                        onclick={() => {
                            active = i;
                        }}
                        ><span>{row.faction} · {row.baseline ? 'Unrestricted' : row.province}</span
                        ><strong>{fmt(row.income)}</strong>
                        {row.solver.algorithm} · {row.solver.status}</button
                    >
                {/each}
            </div>
        {/if}
        <div class="detail">
            <div class="eyebrow">
                {shown.faction} · {shown.baseline ? 'Unrestricted · ' : ''}{shown.solver.algorithm} ·
                {shown.solver.status}{shown.reused
                    ? shown.solver.status === 'OPTIMAL'
                        ? ' · reused proof'
                        : ' · reused layout'
                    : ''}
            </div>
            <h3>
                {(shown.request.provinces?.length ?? 0) > 3
                    ? String(shown.request.provinces?.length) + ' provinces'
                    : shown.province}
            </h3>
            <div class="metrics">
                <div>Income / turn<strong>{fmt(shown.income)}</strong></div>
                <div>Upper bound<strong>{fmt(shown.solver.bound)}</strong></div>
                <div>
                    Gap<strong>{formatGap(shown.gap_percent)}</strong>
                </div>
                <div>Elapsed<strong>{shown.timings.total_seconds.toFixed(2)} s</strong></div>
            </div>
            <p>
                {shown.model.buildings.toLocaleString()} building choices · {shown.model.variables.toLocaleString()}
                variables · {shown.model.constraints.toLocaleString()} constraints
            </p>
            {#if shown.solver.stop_reason === 'time_limit'}
                <p class="reason">Time limit reached ({fmt(shown.request.seconds)} s).</p>
            {:else if shown.solver.stop_reason === 'gap_target'}
                <p class="reason">
                    Target gap reached (≤ {fmt(shown.solver.target_gap_percent)}%).
                </p>
            {:else if shown.solver.stop_reason === 'manual_stop'}
                <p class="reason">Stopped by request.</p>
            {/if}
            {#if shown.solver.status === 'UNKNOWN'}<p>
                    No verified layout yet. Try a longer search or use manual stop.
                </p>
            {:else if shown.solver.status === 'INFEASIBLE'}<p>No layout satisfies these rules.</p>
            {:else}
                <p>
                    {shown.solver.status === 'OPTIMAL'
                        ? 'The solver proved this income is optimal.'
                        : 'This layout passed validation. The gap is the largest possible improvement allowed by the upper bound. Run again with the same campaign settings to improve the result.'}
                </p>
                {#if cost}
                    <div class="cost">
                        <strong>Cost of requirements per turn</strong>
                        {#if cost.high === null}at least {fmt(cost.low)}
                        {:else if Math.abs(cost.high - cost.low) < 1e-6}{fmt(cost.low)}
                        {:else}{fmt(cost.low)} – {fmt(cost.high)}{/if}
                        <p>
                            Highlighted buildings differ between the two layouts. Tied choices can
                            differ at no cost.
                        </p>
                    </div>
                {/if}
                <div class="metrics-list">
                    {#each Object.entries(shown.metrics) as [key, value] (key)}<span
                            >{key} <b>{fmt(value)}</b></span
                        >{/each}
                </div>
                {#if shown.buildings.length > 20}<input
                        type="search"
                        aria-label="Filter layout"
                        placeholder="Find a settlement or building…"
                        bind:value={search}
                    />{/if}
                {#each [...regions] as [key, items] (key)}
                    <h4>{items[0]?.region}</h4>
                    <div class="slots">
                        {#each items as item, i (item.id)}<div
                                class:different={cost &&
                                    !cost.changed.has(item.site + '|' + item.id)}
                                title={item.id}
                            >
                                <small>{String(i + 1).padStart(2, '0')}</small>{item.building}
                            </div>{/each}
                    </div>
                {/each}
            {/if}
        </div>
    </section>
{/if}
