<template>
	<div class="space-y-3">
		<ShadPopover v-model:open="open">
			<ShadPopoverTrigger as-child>
				<ShadButton id="provider-vendor" variant="outline" role="combobox" :aria-expanded="open" :aria-label="t('vendor')" class="w-full justify-between font-normal" data-testid="provider-vendor">
					<span v-if="chosen" class="font-mono">{{ chosen }}</span>
					<span v-else class="truncate">{{ t('vendor_auto') }}<span v-if="auto" class="font-mono text-muted-foreground"> · {{ auto }}</span></span>
					<ChevronsUpDown class="size-4 shrink-0 opacity-50" />
				</ShadButton>
			</ShadPopoverTrigger>
			<ShadPopoverContent class="w-(--reka-popover-trigger-width) p-0" align="start">
				<div class="border-b p-2">
					<ShadInput v-model="query" :placeholder="t('vendor_search')" class="h-8" data-testid="provider-vendor-search" @keydown.enter.prevent="pickTyped" />
				</div>
				<div class="max-h-72 overflow-y-auto p-1" role="listbox">
					<button v-if="!query" type="button" :class="ROW" :data-selected="!chosen" data-testid="provider-vendor-auto" @click="pick('')">
						<span>{{ t('vendor_auto') }}</span>
						<span class="text-xs text-muted-foreground">{{ auto ?? t('vendor_none') }}</span>
					</button>
					<button v-for="slug in shown" :key="slug" type="button" :class="ROW" :data-selected="slug === chosen" :data-testid="`provider-vendor-option-${slug}`" @click="pick(slug)">
						<span class="font-mono">{{ slug }}</span>
						<span class="flex items-center gap-2 text-xs text-muted-foreground">
							<ShadBadge v-if="slug in VENDOR_PROFILES" variant="secondary">{{ t('vendor_profile_badge') }}</ShadBadge>
							<span v-if="CATALOG_VENDORS[slug]">{{ store.getTranslation('settings.providers.vendor_models', {count: CATALOG_VENDORS[slug]}) }}</span>
						</span>
					</button>
					<button v-if="custom" type="button" :class="ROW" data-testid="provider-vendor-custom" @click="pick(custom)">
						<span>{{ t('vendor_use') }} <span class="font-mono">{{ custom }}</span></span>
						<span class="text-xs text-muted-foreground">{{ t('vendor_unknown_short') }}</span>
					</button>
					<p v-if="!shown.length && !custom" class="px-2 py-6 text-center text-sm text-muted-foreground">{{ t('vendor_invalid') }}</p>
				</div>
			</ShadPopoverContent>
		</ShadPopover>

		<div class="flex gap-2 rounded-md border p-3 text-sm" :class="known ? 'bg-muted/40' : 'border-destructive/40 bg-destructive/5'" data-testid="provider-vendor-status">
			<component :is="known ? Info : TriangleAlert" class="mt-0.5 size-4 shrink-0" :class="known ? 'text-muted-foreground' : 'text-destructive'" />
			<div class="space-y-1">
				<p v-if="!chosen && autoSource">{{ store.getTranslation(`settings.providers.vendor_auto_${autoSource}`, {vendor: auto, host}) }}</p>
				<p>{{ status }}</p>
			</div>
		</div>

		<div class="flex flex-wrap gap-x-4 gap-y-1 text-xs">
			<a href="https://models.dev" target="_blank" rel="noopener" class="inline-flex items-center gap-1 text-primary hover:underline">{{ t('vendor_link_catalog') }}<ExternalLink class="size-3" /></a>
			<a href="https://github.com/Henrik-3/omniference/blob/main/docs/vendor-profiles.md" target="_blank" rel="noopener" class="inline-flex items-center gap-1 text-primary hover:underline">{{ t('vendor_link_profiles') }}<ExternalLink class="size-3" /></a>
		</div>
	</div>
</template>

<script setup lang="ts">
import {ChevronsUpDown, ExternalLink, Info, TriangleAlert} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {CATALOG_VENDORS, KIND_VENDOR, VENDOR_PROFILES} from '~/types/generated/vendors';
import type {ProviderSetup} from '~/composables/useProviderSetup';

const props = defineProps<{setup: ProviderSetup}>();
const store = useMainStore();
const t = (key: string) => store.getTranslation(`settings.providers.${key}`);

const open = ref(false);
const query = ref('');
const ALL = [...new Set([...Object.keys(VENDOR_PROFILES), ...Object.keys(CATALOG_VENDORS)])].sort((a, b) => Number(b in VENDOR_PROFILES) - Number(a in VENDOR_PROFILES) || a.localeCompare(b));
const ROW = 'flex w-full items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none data-[selected=true]:bg-accent';
const VALID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const chosen = computed(() => props.setup.form.vendor.trim());
const host = computed(() => {
	try {
		return new URL(props.setup.baseUrl).hostname.toLowerCase();
	} catch {
		return '';
	}
});
const hostProfile = computed(() => Object.entries(VENDOR_PROFILES).find(([, hosts]) => hosts.some((h) => (h.startsWith('.') ? host.value.endsWith(h) : host.value === h)))?.[0]);
const auto = computed(() => hostProfile.value ?? KIND_VENDOR[props.setup.kind] ?? null);
const autoSource = computed(() => (hostProfile.value ? 'host' : auto.value ? 'kind' : null));
const effective = computed(() => chosen.value || auto.value);
const known = computed(() => !effective.value || effective.value in CATALOG_VENDORS || effective.value in VENDOR_PROFILES);

const status = computed(() => {
	const vendor = effective.value;
	if (!vendor) return t('vendor_status_none');
	const count = CATALOG_VENDORS[vendor] ?? 0;
	const profile = vendor in VENDOR_PROFILES;
	if (!count && !profile) return store.getTranslation('settings.providers.vendor_status_unknown', {vendor});
	const prices = count ? store.getTranslation('settings.providers.vendor_status_prices', {vendor, count}) : t('vendor_status_no_prices');
	return profile ? `${prices} ${t('vendor_status_profile')}` : prices;
});

const shown = computed(() => {
	const q = query.value.trim().toLowerCase();
	return q ? ALL.filter((slug) => slug.includes(q)) : ALL;
});
const custom = computed(() => {
	const q = query.value.trim().toLowerCase();
	return q && VALID.test(q) && !ALL.includes(q) ? q : '';
});

function pick(slug: string) {
	props.setup.form.vendor = slug;
	open.value = false;
	query.value = '';
}

function pickTyped() {
	const exact = query.value.trim().toLowerCase();
	if (ALL.includes(exact)) pick(exact);
	else if (shown.value.length === 1) pick(shown.value[0]!);
	else if (custom.value) pick(custom.value);
}
</script>
