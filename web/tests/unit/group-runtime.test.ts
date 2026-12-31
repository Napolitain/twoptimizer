import { afterEach, expect, test, vi } from 'vitest';
import { shareRuntime } from '../../src/group-runtime';

const root = new URL('../../public/', import.meta.url).href;
afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
});

test('province workers share one binary and a failed download can be retried', async () => {
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(
            new Response('one copy', { headers: { 'Content-Type': 'application/wasm' } }),
        );
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;
    await expect(shareRuntime(root, signal)).rejects.toThrow('Could not load CP-SAT');
    const first = await shareRuntime(root, signal);
    const next = await shareRuntime(root, signal);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith(next.jsUrl.replace(/\.js$/, '.wasm'), { signal });
    expect(next.binary).toBe(first.binary);
    expect(await next.binary.text()).toBe('one copy');
});
