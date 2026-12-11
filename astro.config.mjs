// @ts-check
import node from '@astrojs/node';
import icon from 'astro-icon';
import { defineConfig } from 'astro/config';

// https://astro.build/config
export default defineConfig({
	output: 'server',
	adapter: node({
		mode: 'standalone',
	}),
	// En Astro 7 standalone sin allowedDomains estáticos en build time, la verificación
	// dinámica de origen (SITE_URL + Host + X-Forwarded-Proto + Sec-Fetch-Site) se delega
	// a verifySameOrigin() en src/middleware.ts para evitar falsos 403 detrás de proxy TLS.
	security: {
		checkOrigin: false,
	},
	integrations: [
		icon({
			include: {
				'simple-icons': ['whatsapp', 'github', 'linkedin'],
			},
		}),
	],
});
