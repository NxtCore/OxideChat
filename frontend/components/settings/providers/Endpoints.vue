<template>
	<SettingsProvidersSection v-if="setup.ownProtocol === undefined" :title="t('setup.endpoints_title')">
		<p class="text-sm text-muted-foreground" data-testid="provider-endpoints-own-api">{{ t('setup.endpoints_own_api') }}</p>
		<div v-for="path in extraPaths" :key="path" class="flex items-center gap-3">
			<ShadLabel :for="`provider-path-${path}`" class="w-44 shrink-0 font-mono text-xs font-normal">{{ path }}</ShadLabel>
			<ShadInput :id="`provider-path-${path}`" v-model="setup.form.paths[path]" type="text" class="h-8 font-mono text-xs" :placeholder="path" />
		</div>
	</SettingsProvidersSection>

	<div v-else class="space-y-5">
		<SettingsProvidersSection :title="t('setup.chat_title')" :description="t('setup.chat_description')">
			<template v-if="setup.editableEndpoint" #actions>
				<ShadButton variant="outline" size="sm" :aria-pressed="editPaths" data-testid="provider-paths" @click="editPaths = !editPaths">
					<Pencil class="h-3.5 w-3.5" />
					{{ t('paths') }}
				</ShadButton>
			</template>
			<p v-if="editPaths" class="text-xs text-muted-foreground">{{ t('paths_hint') }}</p>
			<div class="-mx-5 divide-y divide-border border-y border-border">
				<div v-for="protocol in CHAT_PROTOCOLS" :key="protocol" v-bind="rowAttrs(protocol)">
					<SettingsProvidersRouteCheck :setup="setup" :protocol="protocol" />
					<SettingsProvidersRoutePath :setup="setup" :protocol="protocol" :edit="editPaths" />
					<span v-if="protocol === setup.mainProtocol" class="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-foreground" data-testid="provider-protocol-default">
						{{ t('setup.chat_default') }}
					</span>
					<ShadButton
						v-else-if="setup.defaultMovable && setup.servedProtocols.includes(protocol)"
						variant="ghost"
						size="sm"
						class="h-7 shrink-0 text-xs"
						:data-testid="`provider-protocol-own-${protocol}`"
						@click="setup.makeDefault(protocol)"
					>
						{{ t('setup.chat_make_default') }}
					</ShadButton>
					<span v-else class="w-[4.5rem] shrink-0" />
				</div>
			</div>
			<p class="text-xs text-muted-foreground">{{ t('setup.chat_hint') }}</p>
		</SettingsProvidersSection>

		<SettingsProvidersSection :title="t('setup.routes_title')" :description="t('setup.routes_description')">
			<div v-for="group in ROUTE_GROUPS" :key="group.label" class="-mx-5">
				<p class="border-y border-border bg-muted/40 px-5 py-1.5 text-xs font-medium text-muted-foreground">{{ store.getTranslation(group.label) }}</p>
				<div class="divide-y divide-border">
					<div v-for="protocol in group.protocols.filter(setup.offered)" :key="protocol" v-bind="rowAttrs(protocol)">
						<SettingsProvidersRouteCheck :setup="setup" :protocol="protocol" />
						<SettingsProvidersRoutePath :setup="setup" :protocol="protocol" :edit="editPaths" />
					</div>
				</div>
			</div>
			<div v-for="path in editPaths ? extraPaths : []" :key="path" class="-mx-5 flex items-center gap-3 border-t border-border px-5 py-2.5">
				<ShadLabel :for="`provider-path-${path}`" class="w-44 shrink-0 pl-7 font-mono text-xs font-normal">{{ path }}</ShadLabel>
				<ShadInput :id="`provider-path-${path}`" v-model="setup.form.paths[path]" type="text" class="h-8 font-mono text-xs" :placeholder="path" />
			</div>
			<div v-if="editPaths" class="-mx-5 -mb-5 flex items-center gap-3 border-t border-border px-5 py-2.5">
				<ShadLabel for="provider-path-models" class="w-44 shrink-0 pl-7 font-normal">{{ t('paths_models') }}</ShadLabel>
				<ShadInput id="provider-path-models" v-model="setup.form.paths[MODELS_PATH]" type="text" class="h-8 font-mono text-xs" :placeholder="MODELS_PATH" data-testid="provider-path-models" />
			</div>
		</SettingsProvidersSection>
	</div>
</template>

<script setup lang="ts">
import {Pencil} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {ROUTE_GROUPS, type ProviderSetup} from '~/composables/useProviderSetup';
import {CHAT_PROTOCOLS, UPSTREAM_PATHS} from '~/types/generated/protocols';
import type {Protocol} from '~/types/generated/Protocol';

const props = defineProps<{setup: ProviderSetup}>();
const store = useMainStore();
const t = (key: string) => store.getTranslation(`settings.providers.${key}`);
const MODELS_PATH = '/v1/models';
const editPaths = ref(false);
const KNOWN_PATHS = new Set([...Object.values(UPSTREAM_PATHS), MODELS_PATH]);
const extraPaths = computed(() => (props.setup.editableEndpoint ? Object.keys(props.setup.form.paths).filter(path => !KNOWN_PATHS.has(path)) : []));

const rowAttrs = (protocol: Protocol) => ({
	class: 'flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-2.5 sm:flex-nowrap',
	'data-testid': `provider-protocol-${protocol}`,
	'data-disabled': props.setup.locked(protocol) ? '' : undefined,
});
</script>
