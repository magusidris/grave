import inertia from '@inertiajs/vite';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import laravel from 'laravel-vite-plugin';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [
        laravel({
            input: ['resources/js/app.ts'],
            ssr: 'resources/js/ssr.ts',
            refresh: true,
        }),
        inertia(),
        {
            // iziToast mengakses `document` saat dimuat; gunakan stub saat SSR
            // (build SSR maupun SSR di dev server).
            name: 'izitoast-ssr-stub',
            enforce: 'pre' as const,
            resolveId(source: string, _importer: unknown, options?: { ssr?: boolean }) {
                if (options?.ssr && source === 'izitoast') {
                    return resolve(__dirname, 'resources/js/lib/izitoast-ssr.ts');
                }

                return null;
            },
        },
        tailwindcss(),
        vue({
            template: {
                transformAssetUrls: {
                    base: null,
                    includeAbsolute: false,
                },
            },
        }),
    ],
});
