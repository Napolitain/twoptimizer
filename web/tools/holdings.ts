/** Exercise the production UI and save exports for the independent native validators. */
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { preview } from 'vite';
const [directory, limit = '15', repeat = '3'] = process.argv.slice(2);
if (!directory || !(Number(limit) > 0) || !(Number(repeat) >= 1))
    throw Error('Provide output folder, seconds, repeats');
const folder = resolve(directory);
await mkdir(folder, { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 4218, strictPort: true } });
const browser = await chromium.launch();
try {
    for (let i = 0; i <= Number(repeat); i++) {
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:4218/');
        for (const game of ['Shogun 2', 'Rome II', 'Attila', 'Three Kingdoms']) {
            await page.getByRole('button', { name: game, exact: true }).click();
            await page.getByText('Full map').click();
            await page.getByText('Together').click();
            await page.getByLabel('Stop condition').selectOption('seconds');
            await page.getByLabel('Seconds per run').fill(limit);
            await page.getByLabel('Threads').fill('4');
            const start = performance.now();
            await page.locator('.primary').click();
            await page
                .locator('.results,.error')
                .first()
                .waitFor({ timeout: 60000 + Number(limit) * 1000 });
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
