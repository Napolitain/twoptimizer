import { compile, type Pack } from './lib/compile';
import { lookup } from './lib/model';
import type { Request } from './lib/types';
import { report, type Command, type Message } from './results';
import { cp, highs, type Outcome } from './solver';
import type highsLoader from 'highs';
import type { CpSatApi } from 'cp-sat-wasm';

const cache = new Map<string, Outcome>();
let current: AbortController | undefined;
let linear: Awaited<ReturnType<typeof highsLoader>> | undefined;
let catalog: { url: string; data: Pack } | undefined;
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
async function run(command: Extract<Command, { type: 'solve' }>, signal: AbortSignal) {
    const { catalog: c, request: r, root, baseline } = command;
    const start = performance.now();
    const url = root + 'data/' + lookup(c.packs, r.faction);
    const key = sessionKey(url, r);
    send({ type: 'progress', phase: 'Building model' });
    const m = compile(c, r, await load(url));
    const prior = cache.get(key);
    const reused = prior?.status === 'OPTIMAL';
    const search = performance.now();
    let out: Outcome;
    if (reused) out = prior;
    else {
        out = await searchModel(r, root, m, signal, prior);
        if (prior) out = combine(prior, out);
    }
    const now = performance.now();
    const result = report(
        c,
        r,
        m,
        out,
        (now - search) / 1000,
        (now - start) / 1000,
        reused,
        baseline,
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

async function searchModel(
    r: Request,
    root: string,
    m: ReturnType<typeof compile>,
    signal: AbortSignal,
    prior?: Outcome,
) {
    send({ type: 'progress', phase: 'Searching' });
    signal.throwIfAborted();
    if (r.algorithm === 'highs') {
        const { default: init } = (await import(/* @vite-ignore */ root + 'solver/highs.mjs')) as {
            default: typeof highsLoader;
        };
        linear ??= await init({ locateFile: (file: string) => root + 'solver/' + file });
        signal.throwIfAborted();
        return highs(linear, m, r, prior?.values);
    } else {
        const { CpSat } = (await import(/* @vite-ignore */ root + 'solver/browser/cp-sat.js')) as {
            CpSat: CpSatApi;
        };
        return cp(
            CpSat,
            m,
            r,
            signal,
            (update) => {
                send({ type: 'progress', phase: 'Searching', ...update });
            },
            prior?.values,
        );
    }
}

// A re-run may improve just the upper bound. Keep both pieces of valid information.
function combine(prior: Outcome, out: Outcome): Outcome {
    if (out.status === 'UNKNOWN') return prior;
    if (out.status === 'INFEASIBLE') throw Error('Result conflicts with a verified layout');
    const best = out.objective < prior.objective ? prior : out;
    const limit = Math.min(prior.bound ?? Infinity, out.bound ?? Infinity);
    return { ...best, bound: Number.isFinite(limit) ? limit : null };
}
