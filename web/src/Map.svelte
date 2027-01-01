<script lang="ts">
    import type { Catalog } from './lib/types';
    import rome from './maps/rome2.json';
    import attila from './maps/attila.json';
    import { lookup } from './lib/model';
    import { references } from './lib/compile';
    let { c, selected, toggle }: { c: Catalog; selected: string[]; toggle: (id: string) => void } =
        $props();
    let zoom = $state(1),
        dx = $state(0),
        dy = $state(0),
        hover = $state('');
    let pan: { x: number; y: number; dx: number; dy: number } | null = null;
    let moved = false;
    const japan = $derived(c.id === 'shogun2');
    const grid = $derived(c.id === 'three_kingdoms');
    const mediterranean = $derived(c.id === 'rome2' || c.id === 'attila');
    const width = $derived(japan ? 1024 : grid ? 870 : 1056);
    const height = $derived(japan ? 576 : grid ? 505 : 640);
    let viewWidth = $state(0);
    let viewHeight = $state(0);
    const scale = $derived(Math.min(viewWidth / width, viewHeight / height) || 1);
    const magnification = $derived(zoom * scale);
    const markerScale = $derived(mediterranean ? 0.75 / magnification : 1 / zoom);
    function position(c: Catalog, id: string, index: number) {
        if (c.id === 'three_kingdoms')
            return { x: 50 + (index % 10) * 85, y: 54 + Math.floor(index / 10) * 64 };
        if (c.id === 'shogun2') {
            const region = lookup(c.regions, id);
            return { x: region.x ?? 0, y: region.y ?? 0 };
        }
        return lookup(c.id === 'rome2' ? rome : attila, id);
    }
    const points = $derived(
        c.choices.provinces
            .filter(([, id]) => !references.has(id))
            .map(([label, id], index) => ({ id, label, ...position(c, id, index) })),
    );
    const links = $derived(
        c.borders.map(([a, b]) => ({
            a: points.find((p) => p.id === a),
            b: points.find((p) => p.id === b),
        })),
    );
    const focus = $derived(points.find((p) => p.id === (hover || selected.at(-1))));
    const coast = $derived(points.map((p) => ('path' in p ? p.path : '')).join(''));
    function markerAlignment(x: number, label: string) {
        const center = viewWidth / 2 + (x - dx - width / 2) * magnification;
        const half = label.length * 4.5;
        if (center < half) return 'start';
        return center + half > viewWidth ? 'end' : 'middle';
    }
    function drag(e: PointerEvent) {
        if (!pan) return;
        dx = pan.dx + (pan.x - e.clientX) / magnification;
        dy = pan.dy + (pan.y - e.clientY) / magnification;
        if (Math.hypot(pan.x - e.clientX, pan.y - e.clientY) > 4) moved = true;
    }
    function reset() {
        zoom = 1;
        dx = 0;
        dy = 0;
    }
</script>

<div class="atlas" class:mediterranean class:zoomed={zoom > 1}>
    <svg
        role="group"
        aria-label="Campaign provinces"
        bind:clientWidth={viewWidth}
        bind:clientHeight={viewHeight}
        viewBox={[
            (width - width / zoom) / 2 + dx,
            (height - height / zoom) / 2 + dy,
            width / zoom,
            height / zoom,
        ].join(' ')}
        onpointerdown={(e) => {
            moved = false;
            pan = { x: e.clientX, y: e.clientY, dx, dy };
        }}
        onpointermove={drag}
        onpointerup={() => {
            pan = null;
        }}
        onpointerleave={() => {
            pan = null;
            hover = '';
        }}
    >
        {#if japan}
            <g class="sea" aria-hidden="true">
                <text x="390" y="215">SEA OF JAPAN</text><text x="696" y="487">PACIFIC OCEAN</text>
            </g>
        {:else if mediterranean}
            <path class="coast" d={coast} aria-hidden="true" />
            <g
                class="sea"
                aria-hidden="true"
                transform={c.id === 'attila' ? 'translate(35 0)' : undefined}
            >
                <text x="428" y="412">MEDITERRANEAN SEA</text>
                <text x="617" y="286">BLACK SEA</text>
                <text x="213" y="91">NORTH SEA</text>
            </g>
        {:else}
            {#each links as edge, i (i)}
                {#if edge.a && edge.b}<line
                        x1={edge.a.x}
                        y1={edge.a.y}
                        x2={edge.b.x}
                        y2={edge.b.y}
                        class:linked={selected.includes(edge.a.id) && selected.includes(edge.b.id)}
                    />{/if}
            {/each}
        {/if}
        {#each points as p (p.id)}
            <g
                role="button"
                aria-label={p.label}
                aria-pressed={selected.includes(p.id)}
                tabindex="0"
                class="location"
                class:selected={selected.includes(p.id)}
                onpointerenter={() => {
                    hover = p.id;
                }}
                onpointerleave={() => {
                    hover = '';
                }}
                onfocus={() => {
                    hover = p.id;
                }}
                onblur={() => {
                    hover = '';
                }}
                onclick={() => {
                    if (!moved) toggle(p.id);
                }}
                onkeydown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggle(p.id);
                    }
                }}
            >
                <title>{p.label}</title>
                {#if japan}<polygon
                        points={c.regions[p.id]?.polygon?.map((x) => x.join(',')).join(' ')}
                    />
                {:else if 'path' in p}
                    <path d={p.path} fill-rule="evenodd" />
                {:else}
                    <circle cx={p.x} cy={p.y} r="11" />
                    <text class="placename" x={p.x} y={p.y + 25}>{p.label}</text>
                {/if}
            </g>
        {/each}
        {#if mediterranean && zoom >= 1.8 && magnification >= 1}
            <g
                class="placename"
                aria-hidden="true"
                style:font-size={String(Math.min(10, 15 / magnification)) + 'px'}
            >
                {#each points as p (p.id)}
                    {#if p !== focus}
                        {@const lines = p.label.split(/ (?!et )/u)}
                        {#each lines as line, i (i)}
                            <text
                                x={p.x}
                                y={p.y}
                                dy={String(i + 0.35 - (lines.length - 1) / 2) + 'em'}>{line}</text
                            >
                        {/each}
                    {/if}
                {/each}
            </g>
        {/if}
        {#if focus}
            {@const below = viewHeight / 2 + (focus.y - dy - height / 2) * magnification < 42}
            <g
                class="marker"
                aria-hidden="true"
                transform={'translate(' +
                    String(focus.x) +
                    ' ' +
                    String(focus.y) +
                    ') scale(' +
                    String(markerScale) +
                    ')'}
            >
                <circle r="7" /><path d={below ? 'M0 8V26' : 'M0 -8V-26'} /><text
                    y={below ? 48 : -34}
                    style:text-anchor={markerAlignment(focus.x, focus.label)}>{focus.label}</text
                >
            </g>
        {/if}
    </svg>
    <div class="compass" aria-hidden="true">
        N<svg width="48" height="48" viewBox="-24 -24 48 48" aria-hidden="true"
            ><circle r="17" fill="none" stroke="currentColor" /><path
                fill="currentColor"
                d="M0 -24 4 -4 22 0 4 4 0 22 -4 4 -22 0 -4 -4Z"
            /><path fill="#10232a" d="M0 -19 0 0 3 -3ZM0 0 0 19 -3 3Z" /></svg
        >
    </div>
    <div class="zoom">
        <button
            type="button"
            aria-label="Zoom in"
            onclick={() => {
                zoom = Math.min(5, zoom * 1.35);
            }}>+</button
        ><button
            type="button"
            aria-label="Zoom out"
            onclick={() => {
                zoom = Math.max(1, zoom / 1.35);
                if (zoom === 1) reset();
            }}>−</button
        ><button type="button" onclick={reset}>Fit</button>
    </div>
    <span class="key"
        >{grid ? 'Commanderies · partial borders, alphabetical' : 'Province borders'}</span
    >
</div>

<style>
    .atlas {
        position: relative;
        overflow: hidden;
        background:
            radial-gradient(ellipse at center, #1d4147aa, #0f2029 90%),
            repeating-linear-gradient(0deg, #7898a51a 0 1px, transparent 1px 42px),
            repeating-linear-gradient(90deg, #7898a51a 0 1px, transparent 1px 42px);
        display: grid;
        align-items: center;
        min-height: 290px;
        height: 100%;
    }
    .atlas > svg {
        width: 100%;
        height: 100%;
        position: absolute;
        touch-action: none;
        cursor: grab;
    }
    .atlas > svg:active {
        cursor: grabbing;
    }
    .location {
        cursor: pointer;
        fill: #517a73;
        stroke: #122e33;
        stroke-width: 1.6;
        transition: fill 0.14s;
    }
    .location:nth-child(3n) {
        fill: #5e877e;
    }
    .location:nth-child(4n) {
        fill: #709189;
    }
    .mediterranean {
        container-type: inline-size;
    }
    .coast {
        pointer-events: none;
        fill: none;
        stroke-linejoin: round;
        stroke-width: 7;
        stroke: #77bbb830;
    }
    .mediterranean .location {
        stroke-linejoin: round;
        stroke-width: clamp(0.9px, 0.2cqw, 1.6px);
    }
    .mediterranean .location path {
        vector-effect: non-scaling-stroke;
    }
    .mediterranean .location:focus {
        outline: none;
    }
    .mediterranean .location:focus-visible {
        stroke: #fff5da;
        stroke-width: 2.5;
    }
    .mediterranean .placename {
        stroke-width: 0.25em;
    }
    .mediterranean .compass {
        left: auto;
        right: 18px;
    }
    .mediterranean.zoomed .compass,
    .mediterranean.zoomed .key {
        display: none;
    }
    .mediterranean .sea {
        font-size: 13px;
        letter-spacing: 2px;
    }
    .location.selected {
        fill: #f4c578;
        stroke: #fff2bc;
        stroke-width: 2;
    }
    .location:hover,
    .location:focus-visible {
        fill: #a8e4ce;
        outline: none;
    }
    .mediterranean .selected:is(:hover, :focus-visible) {
        fill: #ffe0a2;
    }
    .marker,
    .sea,
    .compass,
    .placename {
        pointer-events: none;
    }
    .marker {
        fill: #ffe0a2;
        stroke: #ffe0a2;
        stroke-width: 2;
    }
    .marker circle {
        fill: #193339;
    }
    text {
        text-anchor: middle;
    }
    .marker text,
    .placename {
        font: 600 19px system-ui;
        paint-order: stroke;
        stroke: #10252c;
        stroke-width: 6px;
        fill: #fff5da;
    }
    .placename {
        font: 12px system-ui;
        fill: #d7e8e4;
        stroke-width: 3px;
    }
    .sea {
        fill: #90bdc0;
        opacity: 0.65;
        font: italic 16px Georgia;
        letter-spacing: 5px;
    }
    line {
        stroke: #51797b;
        stroke-width: 1.4;
    }
    line.linked {
        stroke: var(--gold);
        stroke-width: 3;
    }
    .zoom,
    .compass,
    .key {
        position: absolute;
    }
    .compass {
        top: 18px;
        left: 20px;
        display: grid;
        justify-items: center;
        color: #e3c990b8;
        font: 13px Georgia;
    }
    .zoom {
        display: flex;
        bottom: 15px;
        right: 15px;
        gap: 4px;
    }
    .zoom button {
        padding: 7px 10px;
        background: #10212be6;
    }
    .key {
        bottom: 19px;
        left: 18px;
        color: #acc4c4;
        font-size: 12px;
        max-width: 60%;
    }
    @container (max-width: 600px) {
        .mediterranean > svg {
            top: 0;
            height: calc(100% - 44px);
        }
        .mediterranean .compass,
        .mediterranean:not(.zoomed) .sea {
            display: none;
        }
        .mediterranean .zoom {
            bottom: 8px;
            right: 10px;
        }
        .mediterranean .key {
            bottom: 16px;
            left: 12px;
        }
    }
</style>
