import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
	// The workspace shares one .env at the repo root.
	const env = loadEnv(mode, '../../', '');
	const apiTarget = env.API_PROXY_TARGET || 'http://localhost:3000';
	const webPort = Number(env.WEB_PORT || 5173);

	return {
		envDir: '../../',
		plugins: [
			tailwindcss(),
			sveltekit({
				adapter: adapter(),
				compilerOptions: {
					// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
					runes: ({ filename }) =>
						filename.split(/[/\\]/).includes('node_modules') ? undefined : true
				}
			})
		],
		server: {
			port: webPort,
			strictPort: true,
			// Same-origin API in dev: cookies and CSRF checks behave exactly like production
			// behind a reverse proxy (the browser's Origin stays http://localhost:<webPort>).
			proxy: {
				'/api': {
					target: apiTarget,
					changeOrigin: false
				}
			}
		},
		test: {
			expect: { requireAssertions: true },
			projects: [
				{
					extends: './vite.config.js',
					test: {
						name: 'server',
						environment: 'node',
						setupFiles: ['./src/test/session-storage.ts'],
						include: ['src/**/*.{test,spec}.{js,ts}'],
						exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
					}
				}
			]
		}
	};
});
