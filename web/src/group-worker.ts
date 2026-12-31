import { cpSat, decode } from './solver';
import { classify } from './lib/search';
import { loadRuntime, type Runtime } from './group-runtime';

export interface Setup {
    root: string;
    runtime: Runtime;
}

export interface Job {
    bytes: Uint8Array;
    seconds: number;
    seed: number;
}

async function initialize({ root, runtime }: Setup) {
    await loadRuntime(root, runtime);
    return cpSat(root);
}

async function solve(ready: ReturnType<typeof initialize>, { bytes, seed, seconds }: Job) {
    const api = await ready;
    const { response } = await api.solveProto(bytes, {
        executor: 'direct',
        numWorkers: 1,
        randomSeed: seed,
        maxTimeInSeconds: seconds,
        linearizationLevel: 2,
        // Keep these settings local to the small province models.
        // See docs/browser-performance.md for the full-map comparisons.
        cpModelProbingLevel: 0,
        useImpliedBounds: false,
        addCgCuts: false,
        addMirCuts: false,
        addZeroHalfCuts: false,
    });
    postMessage(classify(decode(response), null));
}

self.onmessage = (setup: MessageEvent<Setup>) => {
    let ready: ReturnType<typeof initialize> | undefined;
    self.onmessage = (event: MessageEvent<Job>) => {
        ready ??= initialize(setup.data);
        void solve(ready, event.data).catch((error: unknown) => {
            postMessage(error instanceof Error ? error.message : String(error));
        });
    };
};
