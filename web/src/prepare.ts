import type { CpSatApi } from 'cp-sat-wasm';
import type { Job, Setup } from './group-worker';
import { shareRuntime } from './group-runtime';
import { assemble, partition, type Group, type Preparation } from './lib/groups';
import { at, type Model } from './lib/model';
import { combine, satisfies, type Outcome } from './lib/search';
import type { Request } from './lib/types';
import { proto } from './solver';

interface Options {
    api: CpSatApi;
    root: string;
    request: Request;
    targetGap: number | null;
    signal: AbortSignal;
    progress: (phase: string, seed?: Outcome) => void;
}

function solve(worker: Worker, job: Job, signal: AbortSignal) {
    signal.throwIfAborted();
    const { promise, resolve, reject } = Promise.withResolvers<Outcome>();
    const stop = () => {
        reject(new Error('Preparation stopped'));
    };
    signal.addEventListener('abort', stop);
    worker.onmessage = ({ data }: MessageEvent<Outcome | string>) => {
        if (typeof data === 'string') reject(new Error(data));
        else resolve(data);
    };
    worker.onerror = (event) => {
        event.preventDefault();
        reject(new Error(event.message));
    };
    worker.postMessage(job);
    return promise.finally(() => {
        signal.removeEventListener('abort', stop);
    });
}

async function local(worker: Worker, batch: Batch, group: Group, seconds: number, prior?: Outcome) {
    const { request, signal, api, best } = batch;
    const saved = best.seed?.values;
    const hint = prior?.values.length
        ? prior.values
        : saved && group.ids.map((id) => at(saved, id));
    const bytes = await api.createModel(proto(group.model, hint));
    const out = await solve(worker, { bytes, seed: request.attila.seed, seconds }, signal);
    return prior?.values.length ? combine(prior, out) : out;
}

interface Batch extends Options {
    model: Model;
    deadline: number;
    pool: Worker[];
    groups: Group[];
    outcomes: Outcome[];
    best: Preparation;
    finish: AbortController;
}

function record(batch: Batch) {
    const { model, groups, outcomes, best, targetGap } = batch;
    const { cuts, seed, hint } = assemble(model, groups, outcomes);
    best.cuts = cuts;
    if (hint) best.hint = hint;
    if (!seed) return false;
    best.seed = best.seed ? combine(best.seed, seed) : seed;
    if (satisfies(best.seed, targetGap)) batch.finish.abort();
    return true;
}

async function pass(batch: Batch, tasks: number[], seconds: number, phase: string) {
    const { groups, outcomes, pool, best } = batch;
    const queue = tasks.values();
    let done = 0;
    let valid = false;
    const show = () => {
        batch.progress(phase + ' (' + String(done) + '/' + String(tasks.length) + ')', best.seed);
    };
    show();
    const one = async (worker: Worker, i: number, allowance: number) => {
        batch.signal.throwIfAborted();
        outcomes[i] = await local(worker, batch, at(groups, i), allowance, outcomes[i]);
        done++;
        if (done === tasks.length || best.cuts.length === groups.length) valid = record(batch);
        show();
    };
    await Promise.all(
        pool.map(async (worker) => {
            for (const i of queue) {
                // Leave time for the last wave to return its solutions and
                // validate the full layout before the pool is terminated.
                const left = (batch.deadline - performance.now() - 100) / 1000;
                if (left < 0.001) return;
                await one(worker, i, Math.min(seconds, left));
            }
        }),
    );
    return valid;
}

async function rounds(batch: Batch) {
    const { groups, outcomes, pool, deadline } = batch;
    const ids = [...groups.keys()];
    // A quick pass gives Stop a complete layout early. Retry cold workers
    // that ran out of time before finding their first feasible assignment.
    let valid = await pass(batch, ids, 0.18, 'Preparing provinces');
    if (outcomes.length < groups.length) return;
    const missing = ids.filter((i) => at(outcomes, i).status === 'UNKNOWN');
    if (missing.length) valid = await pass(batch, missing, 0.6, 'Completing provinces');
    // Refine only compatible groups. Start larger jobs first and give hard
    // groups up to twice an even time share. The overall timer still applies.
    for (const limit of [5, 15]) {
        if (!valid || batch.signal.aborted) break;
        const open = ids.filter((i) => at(outcomes, i).status !== 'OPTIMAL');
        if (!open.length) break;
        open.sort((i, j) => at(groups, j).ids.length - at(groups, i).ids.length);
        const waves = Math.ceil(open.length / pool.length);
        const seconds = Math.min(limit, ((deadline - performance.now()) / 1000 / waves) * 2);
        if (seconds < 0.25) break;
        valid = await pass(batch, open, seconds, 'Refining provinces');
    }
}

function eligible(r: Request, threads: number) {
    return (
        globalThis.crossOriginIsolated &&
        typeof AbortSignal.any === 'function' &&
        typeof Promise.withResolvers === 'function' &&
        threads >= 2 &&
        r.joint &&
        r.game === 'attila' &&
        (r.provinces?.length ?? 0) >= 8
    );
}

// Bound preparation shares the user's time and thread allowance. On a
// timeout or worker failure the original whole-map search can still run.
export async function prepare(m: Model, options: Options, prior?: Outcome): Promise<Preparation> {
    const { request: r, signal } = options;
    const threads = Math.min(8, r.workers ?? 4);
    const best: Preparation = { cuts: [], seed: prior };
    if (!eligible(r, threads)) return best;
    const pool: Worker[] = [];
    const budget = preparationBudget(r);
    const deadline = performance.now() + budget * 1000;
    const finish = new AbortController();
    const stop = AbortSignal.any([signal, finish.signal]);
    const timeout = setTimeout(() => {
        finish.abort();
    }, budget * 1000);
    try {
        const groups = partition(m);
        if (groups.length < 8 || budget < Math.ceil(groups.length / threads) * 0.3) return best;
        options.progress('Preparing province groups', prior);
        const runtime = await shareRuntime(options.root, stop);
        stop.throwIfAborted();
        for (let i = 0; i < threads; i++) {
            const worker = new Worker(new URL('./group-worker.ts', import.meta.url), {
                type: 'module',
            });
            pool.push(worker);
            worker.postMessage({ root: options.root, runtime } satisfies Setup);
        }
        await rounds({
            ...options,
            signal: stop,
            model: m,
            pool,
            groups,
            outcomes: [],
            best,
            finish,
            deadline,
        });
    } catch (error) {
        if (!stop.aborted) console.warn('Skipping province preparation', error);
    } finally {
        finish.abort();
        clearTimeout(timeout);
        for (const worker of pool) worker.terminate();
    }
    return best;
}

function preparationBudget(r: Request) {
    // This ceiling only covers the optional relaxation. The joint search
    // keeps the original stop policy, including searches without a deadline.
    return Math.min(120, 0.95 * (r.seconds ?? Infinity));
}
