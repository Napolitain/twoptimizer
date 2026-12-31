/** Replay one frozen binary model in the actual browser package, through a loopback-only server. */
import { chromium, firefox, webkit } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { CpSatApi, CpSolverResponse } from 'cp-sat-wasm';

const [path, engine, limit, threads, level, runs] = process.argv.slice(2);
if (!path || !engine || !limit || !threads || !level || !runs)
    throw Error('Missing replay options');
const root = resolve('node_modules/cp-sat-wasm/build/javascript');

const browsers = new Map(Object.entries({ chromium, firefox, webkit }));
const selected = browsers.get(engine);
if (!selected) throw Error('Unknown browser');
const browser = await selected.launch();
const server = createServer((req, res) => {
    const target = resolve(root, '.' + new URL(req.url ?? '/', 'http://localhost').pathname);
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    if (target === root) {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><title>Replay</title>');
        return;
    }
    if (!target.startsWith(root + sep)) {
        res.writeHead(404).end();
        return;
    }
    res.setHeader(
        'Content-Type',
        target.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
    );
    void readFile(target === resolve(root, 'model') ? path : target).then(
        (data) => res.end(data),
        () => res.writeHead(404).end(),
    );
});
try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('No local server');
    const page = await browser.newPage();
    page.on('pageerror', (err) => {
        console.error(err);
    });
    page.on('console', (msg) => {
        if (msg.type() === 'error') console.error(msg.text());
    });
    await page.goto('http://127.0.0.1:' + String(address.port));
    const results = await page.evaluate(
        async (opts) => {
            const url = '/browser/cp-sat.js';
            const { CpSat } = (await import(url)) as { CpSat: CpSatApi };
            if (!crossOriginIsolated) throw Error('Browser is not isolated');
            const bytes = new Uint8Array(await (await fetch('/model')).arrayBuffer());
            const samples = [];
            for (let i = 0; i <= opts.runs; i++) {
                const start = performance.now();
                let first: number | null = null;
                const result = await CpSat.solveProto(bytes, {
                    executor: 'worker',
                    numWorkers: opts.threads,
                    maxTimeInSeconds: opts.limit,
                    randomSeed: i,
                    linearizationLevel: opts.level,
                    eventMask: { solution: true },
                    onEvent(event) {
                        if (event.type === 'solution') first ??= (performance.now() - start) / 1000;
                    },
                });
                const wall = (performance.now() - start) / 1000;
                const response: CpSolverResponse | null = result.response;
                if (!response) throw Error('No solver response');
                samples.push({ first, wall, bytes: Array.from(result.bytes) });
            }
            return samples;
        },
        {
            limit: Number(limit),
            threads: Number(threads),
            level: Number(level),
            runs: Number(runs),
        },
    );
    console.log(JSON.stringify({ version: browser.version(), results }));
} finally {
    server.close();
    await browser.close();
}
