import { compile, type Pack } from './lib/compile';
import { lookup, type Model } from './lib/model';
import type { Request } from './lib/types';
import { report, type Command, type Message } from './results';
import { cp, cpSat, highs, type Progress } from './solver';
import { prepare } from './prepare';
import { combine, satisfies, type Outcome } from './lib/search';
import type highsLoader from 'highs';

const cache = new Map<string, Outcome>();
let current: AbortController | undefined;
let linear: Awaited<ReturnType<typeof highsLoader>> | undefined;
let catalog: { url: string; data: Pack } | undefined;
type Solve = Extract<Command, { type: 'solve' }>;
function send(message: Message) {
    postMessage(message);
}
async function load(url: string) {
    if (catalog?.url !== url) {
        const response = await fetch(url);
        if (!response.ok) throw Error('Could not load faction data');
        catalog = { url, data: (await response.json()) as Pack };
    }
    return catalog.data;
}
function sessionKey(url: string, r: Request) {
    return JSON.stringify([url, { ...r, seconds: null, workers: null }]);
}
async function run(command: Solve, signal: AbortSignal) {
    const { catalog: c, request: r, root } = command;
    const start = performance.now();
    const url = root + 'data/' + lookup(c.packs, r.faction);
    const key = sessionKey(url, r);
    send({ type: 'progress', phase: 'Building model' });
    const m = compile(c, r, await load(url));
    const prior = cache.get(key);
    const reused = prior !== undefined && satisfies(prior, command.targetGap);
    const search = performance.now();
    const summarize = (candidate: Outcome, stopped: boolean) => {
        const now = performance.now();
        return report(
            c,
            r,
            m,
            candidate,
            (now - search) / 1000,
            (now - start) / 1000,
            reused,
            command.baseline,
            command.targetGap,
            stopped,
        );
    };
    const save = (candidate: Outcome) => {
        send({ type: 'checkpoint', result: summarize(candidate, true) });
    };
    const out = reused ? prior : await searchModel(command, m, signal, save, prior);
    const result = summarize(
        out,
        signal.aborted || Boolean(command.flag && Atomics.load(command.flag, 0)),
    );
    if (result.income !== null) {
        cache.set(key, out);
        for (const k of cache.keys()) {
            if (cache.size <= 32) break;
            cache.delete(k);
        }
    }
    send({ type: 'result', result });
}
self.onmessage = (event: MessageEvent<Command>) => {
    const command = event.data;
    if (command.type === 'stop') {
        current?.abort();
        return;
    }
    current = new AbortController();
    void run(command, current.signal).catch((err: unknown) => {
        send({ type: 'error', error: err instanceof Error ? err.message : String(err) });
    });
};

// A host without shared memory cannot interrupt synchronous Wasm. Keep an
// independently checked layout outside the worker so Stop can terminate it.
function progress(command: Solve, m: Model, save: (candidate: Outcome) => void, prior?: Outcome) {
    let best = prior?.objective ?? -Infinity;
    let bound = prior?.bound ?? Infinity;
    const update: Progress = (data) => {
        if (data.bound !== undefined) bound = Math.min(bound, data.bound / m.unit);
        send({ type: 'progress', phase: 'Searching', ...data });
    };
    const checkpoint = (values: number[]) => {
        const objective = m.objective.value(values);
        if (objective <= best) return;
        best = objective;
        save({
            status: 'FEASIBLE',
            values,
            objective,
            bound: Number.isFinite(bound) ? bound : null,
        });
    };
    update({});
    if (prior) {
        if (!command.flag) save(prior);
        update({ income: prior.objective * m.unit });
        if (prior.bound !== null) update({ bound: prior.bound * m.unit });
    }
    return { update, control: command.flag ? command : { ...command, checkpoint } };
}
async function searchModel(
    command: Solve,
    m: Model,
    signal: AbortSignal,
    save: (candidate: Outcome) => void,
    prior?: Outcome,
) {
    const { request: r, root } = command;
    if (signal.aborted && prior) return prior;
    signal.throwIfAborted();
    if (r.algorithm === 'cp-sat') return searchCp(command, m, signal, save, prior);
    const { update, control } = progress(command, m, save, prior);
    const { default: init } = (await import(/* @vite-ignore */ root + 'solver/highs.mjs')) as {
        default: typeof highsLoader;
    };
    linear ??= await init({ locateFile: (file: string) => root + 'solver/' + file });
    signal.throwIfAborted();
    const outcome = highs(linear, m, r, prior?.values, control, update);
    return prior ? combine(prior, outcome) : outcome;
}

function groupProgress(unit: number) {
    return (phase: string, seed?: Outcome) => {
        send({
            type: 'progress',
            phase,
            ...(seed ? { income: seed.objective * unit } : {}),
            ...(seed?.bound != null ? { bound: seed.bound * unit } : {}),
        });
    };
}

function remainingSeconds(limit: number | null, start: number) {
    if (limit === null) return null;
    return Math.max(0.001, limit - (performance.now() - start) / 1000);
}

async function searchCp(
    command: Solve,
    m: Model,
    signal: AbortSignal,
    save: (candidate: Outcome) => void,
    prior?: Outcome,
) {
    const { request: r, root, targetGap } = command;
    const api = await cpSat(root);
    const start = performance.now();
    const { seed, cuts, hint } = await prepare(
        m,
        { api, root, request: r, signal, targetGap, progress: groupProgress(m.unit) },
        prior,
    );
    if (seed && (signal.aborted || satisfies(seed, targetGap))) return seed;
    const { update, control } = progress(command, m, save, seed);
    const seconds = remainingSeconds(r.seconds, start);
    let out: Outcome;
    try {
        out = await cp(api, m, { ...r, seconds }, signal, update, seed?.values ?? hint, {
            ...control,
            cuts,
        });
    } catch (error) {
        if (seed && signal.aborted) return seed;
        throw error;
    }
    return seed ? combine(seed, out) : out;
}
