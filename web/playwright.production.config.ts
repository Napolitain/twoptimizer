import { defineConfig } from '@playwright/test';
import engines from './playwright.engines.config.ts';

// Only an explicit production check should contact the public site.
export default defineConfig({
    ...engines,
    webServer: [],
    workers: 1,
    use: { ...engines.use, baseURL: 'https://optimizer.mxboucher.me' },
});
