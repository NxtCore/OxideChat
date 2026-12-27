import {useAsyncAction} from './useAsyncAction';
import {ref} from '../lib/vue';
import type {UnwrapNestedRefs} from '../lib/vue';
import {useDeveloperStore} from '../stores/developerStore';
import type {DeveloperKey, DeveloperKeyRotation, DeveloperKeyWithToken} from '../../frontend/types/developer';

export function useDeveloperKeyDialogs() {
	const {run} = useAsyncAction();
	const developer = useDeveloperStore();

	const createOpen = ref(false);
	const rotateTarget = ref<DeveloperKey | null>(null);
	const limitsTarget = ref<DeveloperKey | null>(null);
	const budgetTarget = ref<DeveloperKey | null>(null);
	const revokeTarget = ref<DeveloperKey | null>(null);
	const revealOpen = ref(false);
	const revealToken = ref('');
	const revealTitle = ref('developer.reveal.title_created');
	const revealPreviousExpiry = ref<string | null>(null);

	function showToken(token: string, title: string, previousExpiry: string | null) {
		revealToken.value = token;
		revealTitle.value = title;
		revealPreviousExpiry.value = previousExpiry;
		revealOpen.value = true;
	}

	function onCreated(key: DeveloperKeyWithToken) {
		showToken(key.token, 'developer.reveal.title_created', null);
	}

	function onRotated(rotation: DeveloperKeyRotation) {
		showToken(rotation.key.token, 'developer.reveal.title_rotated', rotation.previous.expires_at);
	}

	async function revoke() {
		const target = revokeTarget.value;
		if (!target) return;
		if (await run(() => developer.revokeKey(target.id), 'developer.keys.revoked', 'developer.keys.update_error')) {
			revokeTarget.value = null;
		}
	}

	return {
		createOpen,
		rotateTarget,
		limitsTarget,
		budgetTarget,
		revokeTarget,
		revealOpen,
		revealToken,
		revealTitle,
		revealPreviousExpiry,
		onCreated,
		onRotated,
		revoke,
	};
}

export type DeveloperKeyDialogsState = UnwrapNestedRefs<ReturnType<typeof useDeveloperKeyDialogs>>;
