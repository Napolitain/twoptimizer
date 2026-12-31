import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

interface Export {
    request: { seconds: number | null };
    solver: { status: string; target_gap_percent: number | null; stop_reason: string };
    gap_percent: number;
    income: number;
    reused: boolean;
}

async function download(page: Page) {
    const file = page.waitForEvent('download');
    await page.getByText('↓ JSON').click();
    const text = await readFile(await (await file).path(), 'utf8');
    return JSON.parse(text) as Export[];
}

test('joint searches have no automatic timeout, batches do, and a selected limit stays in effect', async ({
    page,
}) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Attila', exact: true }).click();
    const mode = page.getByLabel('Stop condition');
    await expect(mode).toHaveValue('manual');
    await page.getByText('Full map').click();
    await expect(mode).toHaveValue('seconds');
    await expect(page.getByLabel('Seconds per run')).toHaveValue('20');
    await page.getByText('Together').click();
    await expect(mode).toHaveValue('manual');
    await mode.selectOption('minutes');
    await page.getByLabel('Minutes per run').fill('0.001');
    await page.getByText('Separately').click();
    await expect(mode).toHaveValue('minutes');
    await page.getByText('Together').click();
    await page.locator('.primary').click();
    await expect(page.locator('.reason')).toHaveText('Time limit reached (0.06 s).', {
        timeout: 15000,
    });
    const rows = await download(page);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.request.seconds).toBe(0.06);
    expect(rows[0]?.solver).toMatchObject({ stop_reason: 'time_limit', target_gap_percent: null });
});

test('both solvers limit the gap, preserve a feasible layout and accept a stricter follow-up', async ({
    page,
}) => {
    test.setTimeout(50000);
    await page.goto('/');
    await page.getByRole('button', { name: 'Attila', exact: true }).click();
    const mode = page.getByLabel('Stop condition');
    await page.getByLabel('Compare both solvers').check();
    await mode.selectOption('gap');
    await page.getByLabel('Target gap (%)').fill('40');
    await page.locator('.primary').click();
    await expect(page.locator('.runs button')).toHaveCount(2, { timeout: 20000 });
    const rows = await download(page);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
        expect(row.request.seconds).toBeNull();
        expect(row.solver.target_gap_percent).toBe(40);
        expect(row.gap_percent).toBeLessThanOrEqual(40);
        expect(row.income).toBeGreaterThan(0);
        if (row.gap_percent > 0)
            expect(row.solver).toMatchObject({ status: 'FEASIBLE', stop_reason: 'gap_target' });
    }
    await page.getByLabel('Compare both solvers').uncheck();
    await page.getByLabel('Target gap (%)').fill('0');
    await page.locator('.primary').click();
    await expect(page.locator('.results')).toContainText('24,140.375', { timeout: 24000 });
    const [proof] = await download(page);
    expect(proof?.solver).toMatchObject({
        status: 'OPTIMAL',
        target_gap_percent: 0,
        stop_reason: 'optimal',
    });
    expect(proof?.gap_percent).toBe(0);
    if (rows[0]?.solver.status === 'FEASIBLE') expect(proof?.reused).toBe(false);
});

test('manual stop returns the current full Attila layout and its upper bound', async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/');
    await page.getByRole('button', { name: 'Attila', exact: true }).click();
    await page.getByText('Full map').click();
    await page.getByText('Together').click();
    await page.getByLabel('Threads').fill('4');
    await page.locator('.primary').click();
    await expect(page.locator('.status')).toContainText('Preparing provinces', { timeout: 15000 });
    await expect(page.locator('.status')).toContainText('Best ', { timeout: 40000 });
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.locator('.reason')).toHaveText('Stopped by request.', { timeout: 15000 });
    const [row] = await download(page);
    expect(row?.request.seconds).toBeNull();
    expect(row?.income).toBeGreaterThan(0);
    expect(row?.solver.stop_reason).toBe('manual_stop');
    expect(row?.gap_percent).toBeGreaterThanOrEqual(0);
});

test('a joint Attila gap target still works after cancelling province preparation', async ({
    page,
}) => {
    test.setTimeout(80000);
    await page.goto('/');
    await page.getByRole('button', { name: 'Attila', exact: true }).click();
    await page.getByText('Full map').click();
    await page.getByText('Together').click();
    await page.getByLabel('Threads').fill('4');
    await page.locator('.primary').click();
    await expect(page.locator('.status')).toContainText('Preparing provinces', { timeout: 15000 });
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.getByText('Stopped before a layout was available.')).toBeVisible();
    await page.getByLabel('Stop condition').selectOption('gap');
    await page.getByLabel('Target gap (%)').fill('60');
    await page.locator('.primary').click();
    await expect(page.locator('.results')).toBeVisible({ timeout: 50000 });
    const [row] = await download(page);
    expect(row?.request.seconds).toBeNull();
    expect(row?.solver.target_gap_percent).toBe(60);
    expect(row?.gap_percent).toBeLessThanOrEqual(60);
    expect(row?.solver.stop_reason).toBe(row?.gap_percent ? 'gap_target' : 'optimal');
    expect(row?.income).toBeGreaterThan(0);
});

for (const solver of ['cp-sat', 'highs']) {
    test(`Stop keeps the latest verified ${solver} layout on a host without shared memory`, async ({
        page,
    }) => {
        await page.route('/', async (route) => {
            // Playwright can forward a Zstandard body as raw bytes when we
            // rewrite the isolation headers. Request plain HTML for this mock.
            const response = await route.fetch({ headers: { 'accept-encoding': 'identity' } });
            const headers = response.headers();
            delete headers['cross-origin-embedder-policy'];
            delete headers['cross-origin-opener-policy'];
            await route.fulfill({ response, headers });
        });
        await page.goto('/');
        expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
        await page.getByRole('button', { name: 'Attila', exact: true }).click();
        await page.getByRole('combobox', { name: 'Solver', exact: true }).selectOption(solver);
        for (const name of ['Macedonia', 'Italia', 'Aegyptus'])
            await page.getByRole('checkbox', { name, exact: true }).check();
        await page.getByText('Together').click();
        await page.locator('.primary').click();
        await expect(page.locator('.status')).toContainText('Best ', { timeout: 15000 });
        await page.getByRole('button', { name: 'Stop', exact: true }).click();
        await expect(page.locator('.reason')).toHaveText('Stopped by request.');
        const [row] = await download(page);
        expect(row?.solver.stop_reason).toBe('manual_stop');
        expect(row?.income).toBeGreaterThan(0);
        await expect(page.locator('.slots').first()).toBeVisible();
    });
}
