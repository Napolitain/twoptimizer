<script lang="ts">
    import { defaults, type Request, type Catalog, type Building } from './lib/types';
    import type { Pack } from './lib/compile';
    let {
        c,
        r = $bindable(defaults(c)),
        compare = $bindable(false),
        all = $bindable(false),
        both = $bindable(false),
        others = $bindable<string[]>([]),
        advanced = $bindable(''),
        borders = $bindable(''),
    }: {
        c: Catalog;
        r?: Request;
        compare?: boolean;
        all?: boolean;
        both?: boolean;
        others?: string[];
        advanced?: string;
        borders?: string;
    } = $props();
    let pack = $state<Pack | null>(null);
    let problem = $state(''),
        building = $state(''),
        query = $state('');
    $effect(() => {
        const file = c.packs[r.faction];
        const abort = new AbortController();
        pack = null;
        building = '';
        problem = '';
        if (file)
            void fetch('./data/' + file, { signal: abort.signal })
                .then(async (res) => {
                    if (!res.ok) throw Error('Catalog unavailable');
                    const data = (await res.json()) as Pack;
                    if (!abort.signal.aborted) pack = data;
                })
                .catch(() => {
                    if (!abort.signal.aborted) problem = 'Could not load building list.';
                });
        return () => {
            abort.abort();
        };
    });
    const matches = $derived(
        Object.entries<Building>(pack?.buildings ?? {})
            .filter(([id, b]) => (id + ' ' + b.name).toLowerCase().includes(query.toLowerCase()))
            .sort((a, b) => a[1].name.localeCompare(b[1].name)),
    );
    function add(kind: 'required_buildings' | 'forbidden_buildings') {
        if (building && !r.constraints[kind].includes(building)) r.constraints[kind].push(building);
    }
    const lists = ['required_buildings', 'forbidden_buildings'] as const;
    const isolated = globalThis.crossOriginIsolated;
</script>

<div class="block">
    <h2>Campaign</h2>
    <label
        >Faction<select bind:value={r.faction} disabled={all}
            >{#each c.choices.factions as [label, id] (id)}<option value={id}>{label}</option
                >{/each}</select
        ></label
    >
    <details class="factions">
        <summary
            >Compare factions{all
                ? ' · All'
                : others.length
                  ? ' · ' + String(new Set([r.faction, ...others]).size)
                  : ''}</summary
        >
        <label class="check"
            ><input type="checkbox" bind:checked={all} /> Compare all factions</label
        >
        {#if !all}
            {#each c.choices.factions as [label, id] (id)}
                {#if id !== r.faction}<label class="check"
                        ><input type="checkbox" value={id} bind:group={others} />{label}</label
                    >{/if}
            {/each}
        {/if}
    </details>
    <label
        >Research<select bind:value={r.research}
            >{#each c.choices.research as [label, id] (id)}<option value={id}>{label}</option
                >{/each}</select
        ></label
    >
    {#if r.game === 'rome2'}
        <label class="check"
            ><input type="checkbox" bind:checked={r.world_bonuses} /> Regional bonuses</label
        >
    {:else if r.game === 'shogun2'}
        <div class="pair">
            <label
                >Tax rate (%)<input
                    type="number"
                    step="any"
                    min="0"
                    max="100"
                    required
                    bind:value={r.tax}
                /></label
            >
            <label
                >Town wealth<input
                    type="number"
                    step="any"
                    min="0"
                    required
                    bind:value={r.town_wealth}
                /></label
            >
        </div>
        <div class="pair">
            <label
                >Soil<select bind:value={r.soil}
                    ><option value="native">Native</option><option value="barren">Barren</option
                    ><option value="very_fertile">Very fertile</option></select
                ></label
            >
            <label
                >Religion<select bind:value={r.constraints.shogun_religion}
                    ><option value={null}>Clan faith</option><option value="buddhist"
                        >Buddhist</option
                    ><option value="christian">Christian</option><option value="ikko">Ikko</option
                    ></select
                ></label
            >
        </div>
        <label class="check"
            ><input type="checkbox" bind:checked={r.constraints.nanban_contact} /> Nanban contact</label
        >
    {:else if r.game === 'attila'}
        <label
            >Religion<select bind:value={r.religion}
                >{#each Object.keys(pack && 'faiths' in pack ? pack.faiths : {}) as faith (faith)}<option
                        value={faith}>{faith.toLowerCase().replaceAll('_', ' ')}</option
                    >{/each}</select
            ></label
        >
        <div class="pair">
            <label
                >Fertility<input
                    type="number"
                    min="0"
                    required
                    step="any"
                    bind:value={r.fertility}
                /></label
            >
            <label
                >Min. influence<input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="None"
                    value={r.constraints.minimum_religious_influence ?? ''}
                    oninput={(e) => {
                        r.constraints.minimum_religious_influence = e.currentTarget.value
                            ? e.currentTarget.valueAsNumber
                            : null;
                    }}
                /></label
            >
        </div>
        <div class="pair">
            <label
                >Min. city tier<input
                    type="number"
                    min="1"
                    max="4"
                    required
                    bind:value={r.attila.city_level}
                /></label
            >
            <label
                >Min. building tier<input
                    type="number"
                    min="1"
                    max="4"
                    required
                    bind:value={r.attila.building_level}
                /></label
            >
        </div>
        <label class="check"
            ><input type="checkbox" bind:checked={r.attila.military} /> Military buildings</label
        >
        <details>
            <summary>Campaign inputs</summary>
            <label>Seed<input type="number" required bind:value={r.attila.seed} /></label>
            <label
                >Advanced settings (JSON)<textarea
                    rows="7"
                    bind:value={advanced}
                    placeholder={'{"campaign":{"base_tariffs":50}}'}></textarea></label
            >
            <p>
                Use campaign, region_fertility and technologies from an Attila request. <a
                    href="./campaign.json"
                    target="_blank">Example</a
                >
            </p>
            {#if pack && 'technology' in pack}<details>
                    <summary>Technology names</summary>
                    <p>{Object.keys(pack.technology).join(' · ')}</p>
                </details>{/if}
        </details>
    {:else}
        <div class="pair">
            <label
                >Population<input
                    type="number"
                    min="0"
                    max="10000000"
                    required
                    bind:value={r.three_kingdoms.population}
                /></label
            >
            <label
                >City tier<select bind:value={r.three_kingdoms.city_level}
                    ><option value={null}>Optimize</option
                    >{#each Array.from({ length: 10 }, (_, i) => i + 1) as level (level)}<option
                            value={level}>{level}</option
                        >{/each}</select
                ></label
            >
        </div>
        <div class="pair">
            <label
                >Corruption (%)<input
                    type="number"
                    min="0"
                    max="100"
                    required
                    bind:value={r.three_kingdoms.corruption_percent}
                /></label
            >
            <label
                >External food<input
                    type="number"
                    required
                    bind:value={r.three_kingdoms.external_food}
                /></label
            >
        </div>
        <div class="pair">
            <label
                >Order offset<input
                    type="number"
                    required
                    bind:value={r.three_kingdoms.order_offset}
                /></label
            >
            <label
                >Min. order<input
                    type="number"
                    required
                    bind:value={r.three_kingdoms.minimum_order}
                /></label
            >
        </div>
        <label
            >Faction capital<select bind:value={r.three_kingdoms.capital_commandery}
                ><option value={null}>Unspecified</option
                >{#each c.choices.provinces as [name, id] (id)}<option value={id}>{name}</option
                    >{/each}</select
            ></label
        >
        <label class="check"
            ><input type="checkbox" bind:checked={r.three_kingdoms.include_leader_effects} /> Original
            leader effects</label
        >
        <details>
            <summary>External resources</summary>
            {#each pack && 'resources' in pack ? pack.resources : [] as resource (resource)}
                <label class="check"
                    ><input
                        type="checkbox"
                        bind:group={r.three_kingdoms.external_resources}
                        value={resource}
                    />{resource}</label
                >
            {/each}
        </details>
    {/if}
</div>
<details class="block">
    <summary>Building requirements</summary>
    {#if problem}<p>{problem}</p>{/if}
    <label>Filter buildings<input type="search" bind:value={query} /></label>
    <label
        >Building<select bind:value={building}
            ><option value="">Select a building</option>{#each matches as [id, b] (id)}<option
                    value={id}>{b.name} · {b.level} · {id}</option
                >{/each}</select
        ></label
    >
    <div class="pair">
        <button
            type="button"
            disabled={!building}
            onclick={() => {
                add('required_buildings');
            }}>Require</button
        ><button
            type="button"
            disabled={!building}
            onclick={() => {
                add('forbidden_buildings');
            }}>Forbid</button
        >
    </div>
    {#each lists as key (key)}
        {#each r.constraints[key] as id (id)}<button
                class="remove"
                title={id}
                type="button"
                onclick={() => {
                    r.constraints[key] = r.constraints[key].filter((k) => k !== id);
                }}
                >{key === 'required_buildings' ? 'Require' : 'Forbid'} · {pack?.buildings[id]
                    ?.name ?? id} ×</button
            >{/each}
    {/each}
    <label class="check"
        ><input type="checkbox" bind:checked={compare} /> Compare with unrestricted income</label
    >
</details>
{#if r.joint && r.game !== 'shogun2'}
    <details class="block">
        <summary>Neighboring provinces</summary>
        <label
            >Border pairs (JSON)<textarea
                rows="4"
                placeholder="Use campaign borders"
                bind:value={borders}></textarea></label
        >
        <p>
            Use pairs of selected province identifiers, or [] for no shared borders. Three Kingdoms
            has partial coverage.
        </p>
    </details>
{/if}
<div class="block">
    <h2>Search</h2>
    <label class="check"><input type="checkbox" bind:checked={both} /> Compare both solvers</label>
    <label
        >Solver<select bind:value={r.algorithm} disabled={both}
            ><option value="cp-sat">OR-Tools CP-SAT</option><option value="highs">HiGHS</option
            ></select
        ></label
    >
    <div class="pair">
        <label
            >Seconds per run<input
                type="number"
                step="any"
                min="0.001"
                placeholder="Unlimited"
                value={r.seconds ?? ''}
                oninput={(e) => {
                    r.seconds = e.currentTarget.value ? e.currentTarget.valueAsNumber : null;
                }}
            /></label
        >
        <label
            >Threads<input
                type="number"
                min="1"
                max="128"
                placeholder="Auto"
                disabled={!isolated || (!both && r.algorithm === 'highs')}
                value={!isolated || (!both && r.algorithm === 'highs') ? 1 : (r.workers ?? '')}
                oninput={(e) => {
                    r.workers = e.currentTarget.value ? e.currentTarget.valueAsNumber : null;
                }}
            /></label
        >
    </div>
    {#if !isolated}<p>This host allows one solver thread. Force stop is available.</p>{/if}
</div>
