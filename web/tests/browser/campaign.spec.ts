import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

test('the host keeps worker isolation headers on cache revalidation', async ({ request }) => {
    const url = '/solver/browser/cp_sat/worker.js';
    const first = await request.get(url);
    expect(first.status()).toBe(200);
    const isolation = {
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-embedder-policy': 'require-corp',
    };
    expect(first.headers()).toMatchObject(isolation);
    const etag = first.headers().etag;
    if (!etag) throw Error('Expected the host to provide a cache validator');
    const cached = await request.get(url, { headers: { 'If-None-Match': etag } });
    expect(cached.status()).toBe(304);
    expect(cached.headers()).toMatchObject(isolation);
});

test('solve, check exported layouts in Python and reuse an optimal proof', async ({
    page,
    baseURL,
}) => {
    const unexpected: string[] = [];
    page.on('request', (req) => {
        if (
            req.url().startsWith('http') &&
            (!req.url().startsWith(String(baseURL)) || req.method() !== 'GET')
        )
            unexpected.push(req.url());
    });
    await page.goto('/');
    await expect(page).toHaveTitle('Optimizer · Campaign planner');
    await expect(page.getByRole('banner')).toContainText('Optimizer');
    await expect(page.getByRole('heading', { name: 'Campaign planner' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Owari', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
    );
    await page.getByRole('checkbox', { name: 'Mikawa', exact: true }).check();
    await page.getByText('Together').click();
    await page.locator('.primary').click();
    await expect(page.locator('.results')).toContainText('5,497.49', { timeout: 20000 });
    const file = page.waitForEvent('download');
    await page.getByText('↓ JSON').click();
    expect((await file).suggestedFilename()).toBe('optimizer.json');
    const path = await (await file).path();
    execFileSync('uv', ['run', '--frozen', 'python', '-m', 'tools.web_validate', path], {
        cwd: resolve('..'),
    });
    await page.locator('.primary').click();
    await expect(page.locator('.results')).toContainText('reused proof');
    const csv = page.waitForEvent('download');
    await page.getByText('↓ CSV').click();
    expect((await csv).suggestedFilename()).toBe('optimizer.csv');
    const text = await readFile(await (await csv).path(), 'utf8');
    expect(text).toContain('Mikawa');
    expect(unexpected).toEqual([]);
});
test('on a phone, use HiGHS and change campaigns without carrying results over', async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('combobox', { name: 'Solver', exact: true }).selectOption('highs');
    await page.locator('.primary').click();
    await expect(page.locator('.results')).toContainText('4,318.16', { timeout: 15000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        390,
    );
    await page.getByRole('button', { name: 'Three Kingdoms' }).click();
    await expect(page.locator('.results')).toHaveCount(0);
    await expect(page.getByLabel('Population')).toHaveValue('1000000');
});
test('cancel without losing control of the next search', async ({ page }) => {
    await page.goto('/');
    await page.getByText('Full map').click();
    await page.getByText('Together').click();
    await page.locator('.primary').click();
    await page.getByText('Force stop').click();
    await expect(page.locator('.primary')).toBeEnabled();
    await page.getByRole('button', { name: 'Rome II' }).click();
    await page.getByRole('combobox', { name: 'Research', exact: true }).selectOption('public');
    await page.locator('.primary').click();
    await expect(page.getByRole('alert')).toContainText('incomplete');
});
test('solve historical and Attila snapshots', async ({ page }) => {
    test.setTimeout(65000);
    await page.goto('/');
    for (const [game, value] of [
        ['Three Kingdoms', '627.75'],
        ['Attila', '24,140.375'],
    ] as const) {
        await page.getByRole('button', { name: game, exact: true }).click();
        await page.locator('.primary').click();
        await expect(page.locator('.results')).toContainText(value, { timeout: 28000 });
        const file = page.waitForEvent('download');
        await page.getByText('↓ JSON').click();
        const path = await (await file).path();
        execFileSync('uv', ['run', '--frozen', 'python', '-m', 'tools.web_validate', path], {
            cwd: resolve('..'),
        });
    }
});

test('compare exact constraint cost against the same settings', async ({ page }) => {
    await page.goto('/');
    await page.getByText('Building requirements', { exact: true }).click();
    await page
        .getByRole('combobox', { name: 'Building', exact: true })
        .selectOption({ label: 'Land Consolidation · 4 · sho_farming_4_consolidation' });
    await page.getByText('Forbid', { exact: true }).click();
    await page.getByLabel('Compare with unrestricted income').check();
    await page.locator('.primary').click();
    await expect(page.locator('.cost')).toContainText('Cost of requirements', { timeout: 15000 });
    await expect(page.locator('.runs button')).toHaveCount(2);
    await expect(page.locator('.different').first()).toBeVisible();
});

test('compare selected clans and stop a full-map queue', async ({ page }) => {
    await page.goto('/');
    await page.getByText('Compare factions', { exact: true }).click();
    await page.getByRole('checkbox', { name: 'Chosokabe', exact: true }).check();
    await page.locator('.primary').click();
    await expect(page.locator('.runs button')).toHaveCount(2, { timeout: 15000 });
    await page.getByText('Full map').click();
    await page.getByText('Together').click();
    await page.locator('.primary').click();
    await expect(page.locator('.status')).toContainText('Searching');
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.locator('.primary')).toBeEnabled({ timeout: 26000 });
    await expect(page.locator('.output')).toContainText('Stopped');
    expect(await page.locator('.runs button').count()).toBeLessThan(2);
});
test('Rome II exports a native-evaluable campaign layout', async ({ page }) => {
    test.setTimeout(50000);
    await page.goto('/');
    await page.getByRole('button', { name: 'Rome II', exact: true }).click();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Italia', exact: true }).check();
    await page.getByLabel('Stop condition').selectOption('seconds');
    await page.getByLabel('Seconds per run').fill('6');
    await page.locator('.primary').click();
    await expect(page.locator('.slots').first()).toBeVisible({ timeout: 22000 });
    const file = page.waitForEvent('download');
    await page.getByText('↓ JSON').click();
    const path = await (await file).path();
    execFileSync('uv', ['run', '--frozen', 'python', '-m', 'tools.web_validate', path], {
        cwd: resolve('..'),
    });
});

test('both solvers optimize the same holdings and keep results selectable after sorting', async ({
    page,
}) => {
    await page.goto('/');
    await page.getByLabel('Compare both solvers').check();
    await page.getByRole('button', { name: 'Run 2 searches' }).click();
    await expect(page.locator('.runs button')).toHaveCount(2, { timeout: 15000 });
    await page.getByRole('combobox', { name: 'Sort results' }).selectOption('time');
    await page.locator('.runs button').filter({ hasText: 'highs' }).click();
    await expect(page.locator('.detail')).toContainText('4,318.16');
    await expect(page.locator('.detail')).toContainText('variables');
    await page.locator('.runs button').filter({ hasText: 'cp-sat' }).click();
    await expect(page.locator('.detail')).toContainText('4,318.16');
});
