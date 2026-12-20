<template>
	<SettingsPage :title="t('title')" :description="t('description')">
		<template v-if="currentTab === 'rules' && canEdit" #actions>
			<ShadButton data-testid="guard-rule-create" @click="router.push('/settings/guardrails/new')">
				<Plus class="h-4 w-4" />
				{{ t('create') }}
			</ShadButton>
		</template>

		<ShadTabs v-if="tabs.length > 1" v-model="currentTab" class="mb-5 w-full">
			<ShadTabsList>
				<ShadTabsTrigger v-for="tab in tabs" :key="tab" :value="tab" :data-testid="`guard-tab-${tab}`">{{ t(`tabs.${tab}`) }}</ShadTabsTrigger>
			</ShadTabsList>
		</ShadTabs>

		<KeepAlive>
			<SettingsGuardRuleList v-if="currentTab === 'rules'" />
			<SettingsGuardTestPanel v-else-if="currentTab === 'test'" />
			<SettingsGuardEventsTable v-else-if="currentTab === 'events'" />
		</KeepAlive>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.guardrails', titleFallback: 'Guardrails'});

import {Plus} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {ADMIN_GUARD_EDIT, ADMIN_GUARD_EVENTS_VIEW, ADMIN_GUARD_TEST, ADMIN_GUARD_VIEW} from '~/types/generated/permissions';

type GuardTab = 'rules' | 'test' | 'events';
const TABS: GuardTab[] = ['rules', 'test', 'events'];

const store = useMainStore();
const route = useRoute();
const router = useRouter();
const t = (key: string) => store.getTranslation(`guard.settings.${key}`);

const canEdit = computed(() => store.hasPermission(ADMIN_GUARD_EDIT));
const tabs = computed<GuardTab[]>(() => {
	const visible: GuardTab[] = [];
	if (store.hasPermission(ADMIN_GUARD_VIEW)) visible.push('rules');
	if (store.hasPermission(ADMIN_GUARD_TEST)) visible.push('test');
	if (store.hasPermission(ADMIN_GUARD_EVENTS_VIEW)) visible.push('events');
	return visible;
});

const queryTab = route.query.tab as GuardTab | undefined;
const currentTab = ref<GuardTab>(queryTab && TABS.includes(queryTab) ? queryTab : 'rules');
watchEffect(() => {
	if (tabs.value.length > 0 && !tabs.value.includes(currentTab.value)) currentTab.value = tabs.value[0]!;
});
watch(currentTab, tab => router.replace({query: tab === tabs.value[0] ? {} : {tab}}));
</script>
