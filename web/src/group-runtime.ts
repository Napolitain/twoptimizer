// The pinned cp-sat-wasm loader caches a runtime per worker. Send one
// immutable Blob to the workers instead of relying on a shared HTTP cache.
export interface Runtime {
    jsUrl: string;
    binary: Blob;
}

async function loader(root: string) {
    return (await import(/* @vite-ignore */ root + 'solver/browser/runtime_loader.js')) as {
        isJspiSupported: () => boolean;
        loadBrowserRuntime: (
            name: 'cp_sat_runtime',
            resolve: () => { jsUrl: string; wasmUrl: string },
        ) => Promise<unknown>;
    };
}

let cached: Runtime | undefined;
export async function shareRuntime(root: string, signal: AbortSignal): Promise<Runtime> {
    const api = await loader(root);
    const base = root + 'solver/wasm/cp_sat_runtime' + (api.isJspiSupported() ? '' : '_asyncify');
    if (cached?.jsUrl !== base + '.js') {
        const response = await fetch(base + '.wasm', { signal });
        if (!response.ok) throw Error('Could not load CP-SAT');
        cached = { jsUrl: base + '.js', binary: await response.blob() };
    }
    return cached;
}

export async function loadRuntime(root: string, runtime: Runtime) {
    const api = await loader(root);
    // Keep the address local to this worker and release it after compilation.
    let url: string | undefined;
    try {
        await api.loadBrowserRuntime('cp_sat_runtime', () => {
            url = URL.createObjectURL(runtime.binary);
            return { jsUrl: runtime.jsUrl, wasmUrl: url };
        });
    } finally {
        if (url) URL.revokeObjectURL(url);
    }
}
