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
	integrations: [
		icon({
			include: {
				'simple-icons': ['whatsapp', 'github', 'linkedin'],
			},
		}),
	],
});
