import {navigator} from '../lib/browser';
import {useMainStore} from '../stores';

/** Copies a text of the chat. When the browser refuses, a toast says how to copy it instead. */
export async function copyFromChat(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		const store = useMainStore();
		store.toast(store.getTranslation('chat.copy_failed'), {type: 'error'});
		return false;
	}
}
