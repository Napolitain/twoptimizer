import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
const headers = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
};
export default defineConfig({
    base: './',
    plugins: [tailwindcss(), svelte()],
    worker: { format: 'es' },
    server: { headers },
    preview: { headers },
});
