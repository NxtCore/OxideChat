<template>
	<ShadCheckbox :id="`provider-route-${protocol}`" :model-value="served" :disabled="setup.locked(protocol)" @update:model-value="checked => setup.toggleProtocol(protocol, checked === true)" />
	<label :for="`provider-route-${protocol}`" class="w-44 shrink-0 cursor-pointer">
		<span class="block text-sm font-medium text-foreground">{{ store.getTranslation(`developer.protocol.${protocol}`) }}</span>
		<span v-if="note" class="block text-xs text-muted-foreground">{{ store.getTranslation(note) }}</span>
	</label>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import type {ProviderSetup} from '~/composables/useProviderSetup';
import type {Protocol} from '~/types/generated/Protocol';
import {CHAT_PROTOCOLS} from '~/types/generated/protocols';

const props = defineProps<{setup: ProviderSetup; protocol: Protocol}>();
const store = useMainStore();
const served = computed(() => props.setup.servedProtocols.includes(props.protocol));
const note = computed(() => {
	if (props.setup.ownApi.includes(props.protocol)) return 'settings.providers.protocols_own_api';
	if (props.setup.ownProtocols.includes(props.protocol) && !CHAT_PROTOCOLS.includes(props.protocol)) return 'settings.providers.setup.route_built_in';
	return null;
});
</script>
