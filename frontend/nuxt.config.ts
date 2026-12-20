// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite';

export default defineNuxtConfig({
	compatibilityDate: '2025-12-26',
	devtools: {enabled: true},
	app: {
		head: {
			title: 'OxideChat',
			htmlAttrs: {
				lang: 'en',
			},
		},
	},
	modules: ['@pinia/nuxt', 'floating-vue/nuxt', 'shadcn-nuxt', 'vue-sonner/nuxt'],
	plugins: ['plugins/fetch.ts'],
	imports: {dirs: ['composables/api']},
	runtimeConfig: {
		baseURL: '',
		public: {baseURL: ''},
	},
	vite: {
		server: {
			allowedHosts: ['.local'],
		},
		plugins: [tailwindcss()],
	},
	vueSonner: {
		css: true,
	},
	shadcn: {
		prefix: 'shad',
		componentDir: 'components/ui',
	},
	css: ['./assets/css/tailwind.css', 'vue-sonner/style.css'],
});
