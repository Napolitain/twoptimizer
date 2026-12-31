/** Exercise the production UI and save exports for the independent native validators. */
import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { preview } from 'vite';
const [directory, limit = '15', repeat = '3', gameName, threads = '4', settings] =
    process.argv.slice(2);
const games = ['Shogun 2', 'Rome II', 'Attila', 'Three Kingdoms'];
const gap = limit.endsWith('%');
const value = gap ? limit.slice(0, -1) : limit;
if (!directory || !Number.isInteger(Number(repeat)) || Number(repeat) < 1)
    throw Error('Provide output folder, seconds or gap percentage, and positive integer repeats');
if (!value.trim() || !Number.isFinite(Number(value)) || Number(value) < (gap ? 0 : 0.001))
    throw Error('Invalid search limit');
if (gameName && !games.includes(gameName)) throw Error('Unknown game');
if (!Number.isInteger(Number(threads)) || Number(threads) < 1 || Number(threads) > 128)
    throw Error('Expected 1 to 128 threads');
if (settings && gameName !== 'Attila') throw Error('Advanced settings require Attila');
const advanced = settings ? await readFile(settings, 'utf8') : null;
const folder = resolve(directory);
await mkdir(folder, { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 4218, strictPort: true } });
const browser = await chromium.launch();
try {
    for (let i = 0; i <= Number(repeat); i++) {
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:4218/');
        for (const game of gameName ? [gameName] : games) {
            await page.getByRole('button', { name: game, exact: true }).click();
            await page.getByText('Full map').click();
            await page.getByText('Together').click();
            if (advanced !== null) {
                await page.getByText('Campaign inputs', { exact: true }).click();
                await page.getByLabel('Advanced settings (JSON)').fill(advanced);
            }
            await page.getByLabel('Stop condition').selectOption(gap ? 'gap' : 'seconds');
            await page.getByLabel(gap ? 'Target gap (%)' : 'Seconds per run').fill(value);
            await page.getByLabel('Threads').fill(threads);
            const start = performance.now();
            await page.locator('.primary').click();
            await page
                .locator('.results,.error')
                .first()
                .waitFor({ timeout: gap ? 0 : 60000 + Number(value) * 1000 });
            const elapsed = performance.now() - start;
            if (await page.locator('.error').count())
                throw Error(await page.locator('.error').first().innerText());
            const wait = page.waitForEvent('download');
            await page.getByText('↓ JSON').click();
            const dl = await wait;
            await dl.saveAs(resolve(folder, game.replaceAll(' ', '') + '-' + String(i) + '.json'));
            console.log(
                JSON.stringify({
                    game,
                    i,
                    elapsed,
                    threads: Number(threads),
                    version: browser.version(),
                    values: await page.locator('.metrics strong').allTextContents(),
                }),
            );
        }
        await page.close();
    }
} finally {
    await browser.close();
    await server.close();
}
