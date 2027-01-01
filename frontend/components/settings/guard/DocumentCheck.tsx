import {View, Text} from 'nsh';
import {ShadSwitch} from '../../../ui';
import {useMainStore} from '../../../stores';
import {ADMIN_GUARD_EDIT} from '../../../../legacy/types/generated/permissions';
import type {GuardSettings} from '../../../../legacy/types/generated/GuardSettings';
import type {UpdateGuardSettings} from '../../../../legacy/types/generated/UpdateGuardSettings';
import {useNuxtApp} from '../../../lib/nuxt';
import {computed, onMounted, ref} from '../../../lib/vue';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

const path = '/api/v1/admin/guard/settings';

export default function SettingsGuardDocumentCheck(props: ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`guard.settings.${key}`);
	const canEdit = computed(() => store.hasPermission(ADMIN_GUARD_EDIT));
	const settings = ref<GuardSettings | null>(null);
	const saving = ref(false);

	onMounted(async () => {
		try {
			settings.value = await useNuxtApp().$customFetch<GuardSettings>(path);
		} catch (e) {
			store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
		}
	});

	async function save(check_documents: boolean) {
		const body: UpdateGuardSettings = {check_documents};
		saving.value = true;
		try {
			settings.value = await useNuxtApp().$customFetch<GuardSettings>(path, {method: 'PUT', body});
		} catch (e) {
			store.toast(t('documents.error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			saving.value = false;
		}
	}

	return (
		<If when={settings.value}>
			<View class='mb-5 flex items-center gap-4 rounded-xl border border-border bg-card p-4'>
				<View class='block min-w-0 flex-1'>
					<Text class='font-medium text-foreground' web={{element: 'p'}}>
						{t('documents.title')}
					</Text>
					<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
						{t('documents.hint')}
					</Text>
				</View>
				<ShadSwitch
					testID='guard-check-documents'
					modelValue={settings.value!.check_documents}
					disabled={!canEdit.value || saving.value}
					accessibilityLabel={t('documents.title')}
					onUpdateModelValue={value => save(Boolean(value))}
				/>
			</View>
		</If>
	);
}
