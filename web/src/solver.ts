import type { CpSatApi, CpSatEvent, CpModelProto } from 'cp-sat-wasm';
import type highsLoader from 'highs';
import type { CallbackData, HighsCallbackMap, InterruptCallbackEvent } from 'highs';
import type { Model } from './lib/model';
import type { Request } from './lib/types';
import { classify, type Outcome } from './lib/search';

export type Progress = (update: { income?: number; bound?: number }) => void;
interface Control {
    targetGap: number | null;
    flag: Int32Array | null;
    checkpoint?: (values: number[]) => void;
    cuts?: Model['rows'];
}
const unlimited: Control = { targetGap: null, flag: null };

export async function cpSat(root: string) {
    const module = (await import(/* @vite-ignore */ root + 'solver/browser/cp-sat.js')) as {
        CpSat: CpSatApi;
    };
    return module.CpSat;
}

export function proto(m: Model, hint?: number[], cuts: Model['rows'] = []): CpModelProto {
    const objective = m.objective;
    const single = (key: number) => ({ vars: [key], coeffs: [1] });
    return {
        variables: m.vars.map((v) => ({ domain: [v.lo, v.hi] })),
        constraints: [
            ...m.rows.concat(cuts).map(({ expr, lo, hi }) => ({
                linear: {
                    vars: [...expr.terms.keys()],
                    coeffs: [...expr.terms.values()],
                    domain: [
                        Number.isFinite(lo) ? lo : -9223372036854775808n,
                        Number.isFinite(hi) ? hi : 9223372036854775807n,
                    ],
                },
            })),
            ...m.products.map((p) => ({
                intProd: { target: single(p.z), exprs: [single(p.x), single(p.y)] },
            })),
        ],
        objective: {
            vars: [...objective.terms.keys()],
            coeffs: Array.from(objective.terms.values(), (v) => -v),
            offset: -objective.offset,
            scalingFactor: -1,
        },
        ...(hint ? { solutionHint: { vars: hint.map((_, i) => i), values: hint } } : {}),
    };
}
function observe(event: CpSatEvent, update: Progress, unit: number, control: Control) {
    if (event.type === 'solution') {
        control.checkpoint?.((event.response.solution ?? []).map(Number));
        update({ income: (event.response.objectiveValue ?? 0) * unit });
    }
    if (event.type === 'bestBound') update({ bound: event.bound * unit });
}
export async function cp(
    api: CpSatApi,
    m: Model,
    r: Request,
    stop: AbortSignal,
    update: Progress,
    hint?: number[],
    control = unlimited,
): Promise<Outcome> {
    const bytes = await api.createModel(proto(m, hint, control.cuts));
    stop.throwIfAborted();
    const threaded = globalThis.crossOriginIsolated;
    const { response } = await api.solveProto(bytes, {
        executor: typeof Worker === 'function' ? 'worker' : 'direct',
        interruptSignal: stop,
        onEvent: (event) => {
            observe(event, update, m.unit, control);
        },
        eventMask: { solution: true, bestBound: true },
        ...(r.seconds === null ? {} : { maxTimeInSeconds: r.seconds }),
        relativeGapLimit: (control.targetGap ?? 0) / 100,
        numWorkers: threaded ? (r.workers ?? 4) : 1,
        linearizationLevel: 2,
        randomSeed: r.game === 'attila' ? r.attila.seed : 0,
    });
    return classify(decode(response), control.targetGap);
}
export function decode(response: import('cp-sat-wasm').CpSolverResponse | null): Outcome {
    if (!response) throw Error('Missing solver response');
    const state = response.status ?? 0;
    const status =
        typeof state === 'string'
            ? state
            : ['UNKNOWN', 'MODEL_INVALID', 'FEASIBLE', 'INFEASIBLE', 'OPTIMAL'][state];
    if (!status || status === 'MODEL_INVALID')
        throw Error(response.solutionInfo ?? 'Invalid model');
    return {
        status,
        values: (response.solution ?? []).map(Number),
        objective: response.objectiveValue ?? 0,
        bound: response.bestObjectiveBound ?? 0,
    };
}

type Highs = Awaited<ReturnType<typeof highsLoader>>;
function matrix(m: Model) {
    const starts = [0],
        indices: number[] = [],
        values: number[] = [];
    for (const row of m.rows) {
        for (const [key, value] of row.expr.terms) {
            indices.push(key);
            values.push(value);
        }
        starts.push(indices.length);
    }
    return {
        format: 'csr' as const,
        numCols: m.vars.length,
        numRows: m.rows.length,
        starts,
        indices,
        values,
    };
}
function callbacks(api: Highs, unit: number, control: Control, update: Progress): HighsCallbackMap {
    const type = api.constants.callbackType;
    const { flag } = control;
    let last = -Infinity;
    const progress = (data: CallbackData) => {
        const { mip_primal_bound: income, mip_dual_bound: bound } = data;
        if (income !== undefined && Number.isFinite(income)) update({ income: income * unit });
        if (bound !== undefined && Number.isFinite(bound)) update({ bound: bound * unit });
    };
    const check = (event: InterruptCallbackEvent): undefined => {
        if (flag && Atomics.load(flag, 0)) event.interrupt();
        const now = event.data.running_time;
        if (now !== undefined && now - last >= 0.2) {
            progress(event.data);
            last = now;
        }
    };
    return {
        [type.simplexInterrupt]: check,
        [type.ipmInterrupt]: check,
        [type.mipInterrupt]: check,
        [type.mipImprovingSolution](event) {
            if (event.data.mip_solution)
                control.checkpoint?.(Array.from(event.data.mip_solution, Math.round));
            progress(event.data);
        },
    };
}
export function highs(
    api: Highs,
    m: Model,
    r: Request,
    hint?: number[],
    control = unlimited,
    update?: Progress,
): Outcome {
    if (m.products.length) throw Error('Expected a linear model');
    const solver = api.createModel({
        numCols: m.vars.length,
        numRows: m.rows.length,
        matrix: matrix(m),
        colLower: m.vars.map((v) => v.lo),
        colUpper: m.vars.map((v) => v.hi),
        rowLower: m.rows.map((v) => Math.max(v.lo, -api.infinity)),
        rowUpper: m.rows.map((v) => Math.min(v.hi, api.infinity)),
        sense: api.constants.objectiveSense.maximize,
        integrality: new Int32Array(m.vars.length).fill(1),
        offset: m.objective.offset,
        colCost: m.vars.map((_, i) => m.objective.terms.get(i) ?? 0),
    });
    try {
        solver.options.set({
            output_flag: false,
            mip_rel_gap: (control.targetGap ?? 0) / 100,
            mip_abs_gap: 0,
            ...(r.seconds === null ? {} : { time_limit: r.seconds }),
        });
        if (hint) solver.setSolution({ colValue: hint });
        solver.run(update ? callbacks(api, m.unit, control, update) : undefined);
        return classify(highsResult(api, solver), control.targetGap);
    } finally {
        solver.dispose();
    }
}
function highsResult(api: Highs, solver: ReturnType<Highs['createModel']>): Outcome {
    const code = solver.getModelStatus();
    const codes = api.constants.modelStatus;
    if (code < codes.optimal) throw Error('HiGHS failed with status ' + String(code));
    const available =
        solver.info.get('primal_solution_status') === api.constants.solutionStatus.feasible;
    const status = available
        ? code === codes.optimal
            ? 'OPTIMAL'
            : 'FEASIBLE'
        : code === codes.infeasible
          ? 'INFEASIBLE'
          : 'UNKNOWN';
    const bound = Number(solver.info.get('mip_dual_bound'));
    return {
        status,
        objective: Math.round(solver.getObjectiveValue()),
        bound: Number.isFinite(bound) ? bound : null,
        values: available ? Array.from(solver.getSolution().colValue, Math.round) : [],
    };
}
