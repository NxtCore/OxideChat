<template>
	<div class="flex min-w-0 flex-1 items-center gap-2">
		<template v-if="setup.ownApi.includes(protocol) && !veo" />
		<template v-else-if="edit && (native || veo) && protocol !== 'stored_responses'">
			<span class="hidden max-w-56 shrink truncate font-mono text-xs text-muted-foreground lg:inline">{{ base }}</span>
			<ShadInput
				:id="`provider-path-${protocol}`"
				v-model="setup.form.paths[usual]"
				type="text"
				class="h-8 font-mono text-xs"
				:placeholder="usual"
				:aria-label="store.getTranslation(`developer.protocol.${protocol}`)"
				:data-testid="`provider-path-${protocol}`"
			/>
		</template>
		<span v-else class="truncate font-mono text-xs" :class="native ? 'text-foreground' : 'text-muted-foreground/60'">{{ setup.upstreamUrl(protocol) }}</span>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import type {ProviderSetup} from '~/composables/useProviderSetup';
import type {Protocol} from '~/types/generated/Protocol';
import {UPSTREAM_PATHS} from '~/types/generated/protocols';

const props = defineProps<{setup: ProviderSetup; protocol: Protocol; edit: boolean}>();
const store = useMainStore();
const usual = computed(() => UPSTREAM_PATHS[props.protocol]);
const native = computed(() => props.setup.servedProtocols.includes(props.protocol));
/** Vertex serves Veo at a path that names the project and the location; it stays editable while it is emptied. */
const veo = computed(() => props.protocol === 'videos' && props.setup.form.kind === 'GOOGLE' && usual.value in props.setup.form.paths);
const base = computed(() => props.setup.baseUrl.replace(/\/+$/, ''));
</script>
