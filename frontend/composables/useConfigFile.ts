import {ref} from '../lib/vue';
import {configFile} from './api/app';

/** The settings the configuration file of the server sets, by their stored key. The API refuses to change them. */
export function useConfigFile() {
	const settings = ref<string[]>([]);

	async function load() {
		try {
			settings.value = (await configFile()).settings;
		} catch (e) {
			console.error('Failed to load which settings the configuration file sets:', e);
		}
	}

	return {load, manages: (...keys: string[]) => keys.some(key => settings.value.includes(key))};
}
