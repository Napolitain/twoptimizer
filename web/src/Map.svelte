<script lang="ts">
    import type { Catalog } from './lib/types';
    import { references } from './lib/compile';
    let { c, selected, toggle }: { c: Catalog; selected: string[]; toggle: (id: string) => void } =
        $props();
    let zoom = $state(1),
        dx = $state(0),
        dy = $state(0),
        hover = $state('');
    let pan: { x: number; y: number; dx: number; dy: number } | null = null;
    let moved = false;
    const labels = $derived(new Map(c.choices.provinces.map(([name, id]) => [id, name])));
    function coordinates(c: Catalog) {
        const regions = Object.values(c.regions);
        const points = c.choices.provinces
            .filter(([, id]) => !references.has(id))
            .map(([label, id], index) => {
                const local = regions.filter((p) => p.province === id);
                const x = local.reduce((n, p) => n + (p.x ?? 0), 0) / local.length;
                const y = local.reduce((n, p) => n + (p.y ?? 0), 0) / local.length;
                return { id, label, x, y: c.id === 'rome2' ? -y : y, index };
            });
        const xs = points.map((p) => p.x),
            ys = points.map((p) => p.y);
        const left = Math.min(...xs),
            top = Math.min(...ys);
        const sx = 770 / (Math.max(...xs) - left),
            sy = 386 / (Math.max(...ys) - top);
        return points.map((p) => {
            if (c.id === 'shogun2') return p;
            if (c.id === 'three_kingdoms')
                return { ...p, x: 50 + (p.index % 10) * 85, y: 54 + Math.floor(p.index / 10) * 64 };
            return { ...p, x: 48 + (p.x - left) * sx, y: 54 + (p.y - top) * sy };
        });
    }
    const points = $derived(coordinates(c));
    const links = $derived(
        c.borders.map(([a, b]) => ({
            a: points.find((p) => p.id === a),
            b: points.find((p) => p.id === b),
        })),
    );
    const focus = $derived(points.find((p) => p.id === (hover || selected.at(-1))));
    const japan = $derived(c.id === 'shogun2');
    const width = $derived(japan ? 1024 : 870);
    const height = $derived(japan ? 576 : 505);
    function drag(e: PointerEvent) {
        if (!pan) return;
        const scale = width / (e.currentTarget as SVGSVGElement).clientWidth / zoom;
        dx = pan.dx + (pan.x - e.clientX) * scale;
        dy = pan.dy + (pan.y - e.clientY) * scale;
        if (Math.hypot(pan.x - e.clientX, pan.y - e.clientY) > 4) moved = true;
    }
    function reset() {
        zoom = 1;
        dx = 0;
        dy = 0;
    }
</script>

<div class="atlas">
    <svg
        role="group"
        aria-label="Campaign provinces"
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
                {:else}<circle cx={p.x} cy={p.y} r={c.id === 'three_kingdoms' ? 11 : 8} />{/if}
                {#if c.id === 'three_kingdoms' || (!japan && zoom >= 1.8)}<text
                        class="placename"
                        x={p.x}
                        y={p.y + 25}>{p.label}</text
                    >{/if}
            </g>
        {/each}
        {#if focus}
            <g
                class="marker"
                transform={'translate(' +
                    String(focus.x) +
                    ' ' +
                    String(focus.y) +
                    ') scale(' +
                    String(1 / zoom) +
                    ')'}
            >
                <circle r="7" /><path d="M0 -8V-26" /><text y="-34">{labels.get(focus.id)}</text>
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
        >{japan
            ? 'Province borders'
            : c.id === 'three_kingdoms'
              ? 'Commanderies · partial borders, alphabetical'
              : 'Province centers · land borders'}</span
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
</style>
