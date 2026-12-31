import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.ts';

export default defineConfig({
    ...base,
    testDir: './tests',
    testMatch: '**/{browser,devices}/**/*.spec.ts',
    projects: [
        ...(base.projects ?? []),
        { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
        { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    ],
});
