import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
const headers = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
};
export default defineConfig({
    base: './',
    plugins: [
        tailwindcss(),
        svelte(),
        {
            name: 'isolate-preview',
            configurePreviewServer(server) {
                // The static preview can return 304 before applying preview.headers.
                // WebKit requires the isolation headers when revalidating workers.
                server.middlewares.use((_request, response, next) => {
                    for (const [name, value] of Object.entries(headers))
                        response.setHeader(name, value);
                    next();
                });
            },
        },
    ],
    worker: { format: 'es' },
    server: { headers },
});
