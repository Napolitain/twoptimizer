import type { CpSatApi, CpSatEvent, CpModelProto } from 'cp-sat-wasm';
import type highsLoader from 'highs';
import type { Model } from './lib/model';
import type { Request } from './lib/types';

export type Progress = (update: { income?: number; bound?: number }) => void;
export interface Outcome {
    status: string;
    values: number[];
    objective: number;
    bound: number | null;
}

function proto(m: Model, hint?: number[]): CpModelProto {
    const objective = m.objective;
    const single = (key: number) => ({ vars: [key], coeffs: [1] });
    return {
        variables: m.vars.map((v) => ({ domain: [v.lo, v.hi] })),
        constraints: [
            ...m.rows.map(({ expr, lo, hi }) => ({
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
function observe(event: CpSatEvent, update: Progress, unit: number) {
    if (event.type === 'solution') update({ income: (event.response.objectiveValue ?? 0) * unit });
    if (event.type === 'bestBound') update({ bound: event.bound * unit });
}
export async function cp(
    api: CpSatApi,
    m: Model,
    r: Request,
    stop: AbortSignal,
    update: Progress,
    hint?: number[],
): Promise<Outcome> {
    const bytes = await api.createModel(proto(m, hint));
    stop.throwIfAborted();
    const threaded = globalThis.crossOriginIsolated;
    const { response } = await api.solveProto(bytes, {
        ...(threaded
            ? {
                  executor: 'worker',
                  interruptSignal: stop,
                  onEvent: (event: CpSatEvent) => {
                      observe(event, update, m.unit);
                  },
                  eventMask: { solution: true, bestBound: true },
              }
            : { executor: 'direct' }),
        ...(r.seconds === null ? {} : { maxTimeInSeconds: r.seconds }),
        numWorkers: threaded ? (r.workers ?? 4) : 1,
        linearizationLevel: 2,
        randomSeed: r.game === 'attila' ? r.attila.seed : 0,
    });
    return decode(response);
}
function decode(response: import('cp-sat-wasm').CpSolverResponse | null): Outcome {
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
export function highs(api: Highs, m: Model, r: Request, hint?: number[]): Outcome {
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
            mip_rel_gap: 0,
            mip_abs_gap: 0,
            ...(r.seconds === null ? {} : { time_limit: r.seconds }),
        });
        if (hint) solver.setSolution({ colValue: hint });
        solver.run();
        const code = solver.getModelStatus();
        if (code < 7) throw Error('HiGHS failed with status ' + String(code));
        const available =
            solver.info.get('primal_solution_status') === api.constants.solutionStatus.feasible;
        const status = available
            ? code === 7
                ? 'OPTIMAL'
                : 'FEASIBLE'
            : code === 8
              ? 'INFEASIBLE'
              : 'UNKNOWN';
        const bound = Number(solver.info.get('mip_dual_bound'));
        return {
            status,
            objective: Math.round(solver.getObjectiveValue()),
            bound: Number.isFinite(bound) ? bound : null,
            values: available ? Array.from(solver.getSolution().colValue, Math.round) : [],
        };
    } finally {
        solver.dispose();
    }
}
