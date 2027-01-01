import { expect, test } from '@playwright/test';

for (const [game, count] of [
    ['Rome II', 57],
    ['Attila', 62],
] as const) {
    test(
        game + ' has clickable provinces and synchronized keyboard and list selection',
        async ({ page }) => {
            await page.goto('/');
            await page.getByRole('button', { name: game, exact: true }).click();
            await page.getByRole('button', { name: 'Clear', exact: true }).click();
            const map = page.getByRole('group', { name: 'Campaign provinces' });
            await expect(map.getByRole('button')).toHaveCount(count);
            await expect(map.locator('[role="button"] path')).toHaveCount(count);
            const province = map.getByRole('button', { name: 'Dacia', exact: true });
            const entry = page.getByRole('checkbox', { name: 'Dacia', exact: true });
            await province.click();
            await expect(entry).toBeChecked();
            await expect(province).toHaveAttribute('aria-pressed', 'true');
            await province.press('Space');
            await expect(entry).not.toBeChecked();
            await entry.check();
            await expect(province).toHaveAttribute('aria-pressed', 'true');
            const initial = await map.getAttribute('viewBox');
            await page.getByRole('button', { name: 'Zoom in' }).click();
            await expect(map).not.toHaveAttribute('viewBox', String(initial));
            await page.getByRole('button', { name: 'Fit', exact: true }).click();
            await expect(map).toHaveAttribute('viewBox', String(initial));
            await expect(province).toHaveAttribute('aria-pressed', 'true');
        },
    );

    test(game + ' keeps every province marker on selectable land on a phone', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto('/');
        await page.getByRole('button', { name: game, exact: true }).click();
        const map = page.getByRole('group', { name: 'Campaign provinces' });
        await expect(map.getByRole('button')).toHaveCount(count);
        const missing = await map.evaluate(async (svg) => {
            const misses: (string | null)[] = [];
            for (const button of svg.querySelectorAll<SVGGElement>('[role="button"]')) {
                button.focus();
                await new Promise(requestAnimationFrame);
                const marker = svg.querySelector('.marker circle');
                if (!marker) throw Error('No marker on focus');
                const { x, y, width, height } = marker.getBoundingClientRect();
                const target = document.elementFromPoint(x + width / 2, y + height / 2);
                if (!button.contains(target)) misses.push(button.getAttribute('aria-label'));
            }
            return misses;
        });
        expect(missing).toEqual([]);
    });
}
