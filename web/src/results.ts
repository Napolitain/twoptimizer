import type { Request, Catalog } from './lib/types';
import { holdings } from './lib/types';
import type { Model, Selection } from './lib/model';
import { gapPercent, stopReason, type Outcome } from './lib/search';
export interface Result {
    request: Request;
    faction: string;
    province: string;
    solver: {
        status: string;
        algorithm: string;
        objective: number | null;
        bound: number | null;
        seconds: number;
        workers: number;
        target_gap_percent: number | null;
        stop_reason: ReturnType<typeof stopReason>;
    };
    income: number | null;
    gap_percent: number | null;
    buildings: Selection[];
    metrics: Record<string, number>;
    assumptions: string;
    source_files: string[];
    model: { variables: number; constraints: number; buildings: number; products: number };
    timings: { total_seconds: number };
    reused: boolean;
    baseline: boolean;
}
function verified(m: Model, out: Outcome) {
    const valid = out.status === 'FEASIBLE' || out.status === 'OPTIMAL';
    if (!valid) return { valid, income: null, bound: null, gap: null };
    const income = m.validate(out.values, out.objective);
    const bound = out.bound === null ? null : out.bound * m.unit;
    if (bound !== null && bound + 1e-5 < income) throw Error('Inconsistent upper bound');
    const gap = bound === null ? null : gapPercent(income, bound);
    return { valid, income, bound, gap };
}
export function report(
    c: Catalog,
    r: Request,
    m: Model,
    out: Outcome,
    seconds: number,
    total: number,
    reused: boolean,
    baseline: boolean,
    targetGap: number | null = null,
    interrupted = false,
): Result {
    const { valid, income, bound, gap } = verified(m, out);
    const names = new Map(c.choices.provinces.map(([name, id]) => [id, name]));
    const workers = r.algorithm === 'highs' ? 1 : (r.workers ?? 4);
    return {
        request: r,
        faction: c.choices.factions.find(([, id]) => id === r.faction)?.[0] ?? r.faction,
        province: holdings(r)
            .map((k) => names.get(k))
            .join(' + '),
        solver: {
            status: out.status,
            objective: income,
            bound,
            seconds,
            workers,
            algorithm: r.algorithm,
            target_gap_percent: targetGap,
            stop_reason: stopReason(out, r.seconds, targetGap, interrupted),
        },
        income,
        gap_percent: gap,
        metrics: valid
            ? Object.fromEntries([...m.metrics].map(([key, x]) => [key, x.value(out.values)]))
            : {},
        buildings: valid
            ? [...m.decisions].filter(([i]) => out.values[i] === 1).map(([, s]) => s)
            : [],
        assumptions: c.notes,
        source_files: [c.packs[r.faction] ?? ''],
        model: {
            variables: m.vars.length,
            constraints: m.rows.length + m.products.length,
            buildings: m.decisions.size,
            products: m.products.length,
        },
        timings: { total_seconds: total },
        reused,
        baseline,
    };
}
export type Message =
    | { type: 'progress'; phase: string; income?: number; bound?: number }
    | { type: 'checkpoint'; result: Result }
    | { type: 'result'; result: Result }
    | { type: 'error'; error: string };
export type Command =
    | { type: 'stop' }
    | {
          type: 'solve';
          request: Request;
          catalog: Catalog;
          root: string;
          baseline: boolean;
          targetGap: number | null;
          flag: Int32Array | null;
      };

// Checkpoints contain verified decisions. A later bound update can tighten
// their gap even when there has been no better building layout.
export function stoppedCheckpoint(saved: Result, bound: number | undefined, elapsed: number) {
    const upper = Math.min(saved.solver.bound ?? Infinity, bound ?? Infinity);
    const extra = Math.max(0, elapsed - saved.timings.total_seconds);
    const result = {
        ...saved,
        timings: { total_seconds: saved.timings.total_seconds + extra },
        solver: { ...saved.solver, seconds: saved.solver.seconds + extra },
    };
    if (Number.isFinite(upper) && saved.income !== null && upper >= saved.income) {
        result.solver.bound = upper;
        result.gap_percent = gapPercent(saved.income, upper);
    }
    return result;
}
export function csv(results: Result[]) {
    const rows = results.flatMap((r) =>
        (r.buildings.length ? r.buildings : [null]).map((b) => [
            r.request.game,
            r.faction,
            r.province,
            r.baseline ? 'baseline' : 'requested',
            r.solver.algorithm,
            r.solver.status,
            r.income,
            r.solver.bound,
            r.gap_percent,
            b?.region,
            b?.building,
            b?.id,
            r.solver.stop_reason,
            r.request.seconds,
            r.solver.target_gap_percent,
        ]),
    );
    return [
        [
            'game',
            'faction',
            'province',
            'case',
            'algorithm',
            'status',
            'income',
            'bound',
            'gap_percent',
            'region',
            'building',
            'id',
            'stop_reason',
            'limit_seconds',
            'target_gap_percent',
        ],
        ...rows,
    ]
        .map((row) => row.map((v) => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(','))
        .join('\r\n');
}

/** Interval for unrestricted optimum minus constrained optimum, in income per turn. */
export function comparison(results: Result[], active: number) {
    const row = results[active];
    if (!row) return null;
    const base = results[row.baseline ? active : active + 1];
    const requested = results[row.baseline ? active - 1 : active];
    if (!base || !requested || !sameScenario(base, requested)) return null;
    return loss(base, requested, row.baseline);
}
function loss(base: Result, requested: Result, baseline: boolean) {
    if (base.income === null || requested.income === null) return null;
    const low = Math.max(0, base.income - (requested.solver.bound ?? Infinity));
    const high =
        base.solver.bound === null ? null : Math.max(0, base.solver.bound - requested.income);
    const changed = new Set(
        (baseline ? requested : base).buildings.map((b) => b.site + '|' + b.id),
    );
    return { low, high, changed };
}

function sameScenario(base: Result, requested: Result) {
    return (
        base.baseline &&
        base.solver.algorithm === requested.solver.algorithm &&
        !requested.baseline &&
        base.request.faction === requested.request.faction &&
        base.province === requested.province
    );
}

export function serialize(results: Result[]) {
    return JSON.stringify(
        results.map((row) => {
            const { attila, ...common } = row.request;
            const request = common.game === 'attila' ? { ...common, attila } : common;
            return { ...row, request };
        }),
        null,
        2,
    );
}
