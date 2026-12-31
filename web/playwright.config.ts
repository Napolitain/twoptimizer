import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT ?? 4182);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PLAYWRIGHT_PORT must be an integer from 1 to 65535');
}
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const baseURL = `http://127.0.0.1:${String(port)}`;

export default defineConfig({
    testDir: './tests/browser',
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 2 : 0,
    reporter: 'list',
    use: {
        baseURL,
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    projects: [
        {
            name: 'chromium',
            use: {
                ...devices['Desktop Chrome'],
                // A custom Chromium binary must never override Firefox or WebKit.
                launchOptions: executablePath ? { executablePath } : {},
            },
        },
    ],
    webServer: {
        command: `pnpm preview --host 127.0.0.1 --port ${String(port)} --strictPort`,
        url: baseURL,
        reuseExistingServer: false,
    },
});
