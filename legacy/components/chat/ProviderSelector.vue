<template>
	<Popover v-if="isVisible" v-model:open="isOpen">
		<PopoverTrigger as-child>
			<button
				type="button"
				:class="
					cn(
						'flex items-center gap-2 px-2 py-1 rounded-md hover:bg-accent transition-colors text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
						modelStore.selectedProviderSlug ? 'text-primary' : 'text-muted-foreground',
						props.class,
					)
				"
			>
				<template v-if="modelStore.selectedProviderSlug">
					<div
						v-if="triggerIcon?.type === 'svg'"
						class="h-4 w-4 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full"
						v-html="triggerIcon.icon"
					/>
					<img v-else-if="triggerIcon?.type === 'png'" :src="triggerIcon.icon" class="h-4 w-4" alt="" />
					<Server v-else class="h-4 w-4" aria-hidden="true" />
				</template>
				<Server v-else class="h-4 w-4" aria-hidden="true" />
				<span class="max-w-32 truncate font-medium">{{ selectedLabel }}</span>
				<ChevronDown class="h-3 w-3 text-muted-foreground" aria-hidden="true" />
			</button>
		</PopoverTrigger>
		<PopoverContent
			data-testid="provider-picker"
			class="w-[560px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl p-0"
			align="end"
			:side-offset="8"
			:collision-padding="8"
		>
			<div class="flex h-[min(460px,var(--reka-popover-content-available-height))] flex-col sm:h-[min(380px,var(--reka-popover-content-available-height))] sm:flex-row">
				<div class="flex min-h-0 flex-1 flex-col border-b sm:w-60 sm:flex-none sm:border-r sm:border-b-0">
					<div class="group relative h-12 shrink-0 border-b p-2">
						<Search class="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground group-focus-within:text-primary" aria-hidden="true" />
						<input
							v-model="searchQuery"
							type="text"
							:aria-label="store.getTranslation('chat.provider_selector.search_placeholder')"
							:placeholder="store.getTranslation('chat.provider_selector.search_placeholder')"
							class="h-8 w-full rounded-md bg-muted/60 pr-9 pl-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:inset-ring focus-visible:inset-ring-primary/50"
						/>
						<div class="absolute right-3 top-1/2 flex -translate-y-1/2">
							<div class="relative">
								<button
									type="button"
									:aria-label="store.getTranslation('chat.provider_selector.sort_label')"
									:aria-expanded="showSortMenu"
									class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									:class="sortBy !== 'recommend' ? 'text-primary' : ''"
									@click="showSortMenu = !showSortMenu"
								>
									<Filter class="h-3.5 w-3.5" aria-hidden="true" />
								</button>
								<div
									v-if="showSortMenu"
									class="absolute right-0 top-7 z-50 w-40 rounded-md border border-border bg-popover shadow-md py-1"
								>
									<button
										v-for="opt in sortOptions"
										:key="opt.value"
										type="button"
										class="w-full px-3 py-1.5 text-xs text-left hover:bg-accent transition-colors flex items-center justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
										@click="sortBy = opt.value; showSortMenu = false"
									>
										{{ store.getTranslation(opt.labelKey) }}
										<Check v-if="sortBy === opt.value" class="h-3 w-3 text-primary" aria-hidden="true" />
									</button>
								</div>
							</div>
						</div>
					</div>

					<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]">
						<div v-if="loading" class="flex items-center justify-center py-8 text-muted-foreground">
							<Loader2 class="h-5 w-5 animate-spin" aria-hidden="true" />
						</div>
						<template v-else>
							<div
								class="flex w-full items-center gap-1 pr-2 transition-colors"
								:class="!modelStore.selectedProviderSlug && hoveredOpt === null ? 'bg-accent/70' : 'hover:bg-accent/40'"
							>
								<button
									type="button"
									class="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:inset-ring-2 focus-visible:inset-ring-ring"
									@mouseenter="hoveredOpt = null; isHoveringAuto = true"
									@mouseleave="isHoveringAuto = false"
									@focus="hoveredOpt = null; isHoveringAuto = true"
									@blur="isHoveringAuto = false"
									@click="selectAuto"
								>
									<div class="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
										<Sparkles class="h-4 w-4 text-muted-foreground" aria-hidden="true" />
									</div>
									<div class="flex-1 min-w-0">
										<div class="text-sm font-medium">{{ store.getTranslation('chat.provider_selector.automatic') }}</div>
										<div class="text-xs text-muted-foreground">{{ store.getTranslation('chat.provider_selector.automatic_hint') }}</div>
									</div>
									<Check v-if="!modelStore.selectedProviderSlug" class="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
								</button>
								<Tooltip v-if="selectedModelIsDefault">
									<TooltipTrigger as-child>
										<button
											type="button"
											:aria-label="store.getTranslation('chat.provider_selector.set_as_default')"
											:aria-pressed="isDefaultProvider(null)"
											class="inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
											@click="setDefaultProvider(null)"
										>
											<Bookmark class="h-4 w-4" :class="isDefaultProvider(null) ? 'fill-primary stroke-primary' : 'text-muted-foreground'" aria-hidden="true" />
										</button>
									</TooltipTrigger>
									<TooltipContent>
										<p>{{ store.getTranslation('chat.provider_selector.set_as_default') }}</p>
									</TooltipContent>
								</Tooltip>
							</div>

							<div v-if="parentUnavailable" class="p-4 text-center text-xs text-muted-foreground">
								{{ store.getTranslation('chat.provider_selector.unavailable_for_key') }}
							</div>
							<template v-else-if="sortedOptions.length > 0">
								<div
									v-for="opt in sortedOptions"
									:key="opt.id"
									class="flex w-full items-center gap-1 pr-2 transition-colors"
									:class="[
										rowDisabled(opt) ? 'opacity-40 pointer-events-none' : '',
										(hoveredOpt?.id === opt.id || (isSelected(opt) && hoveredOpt === null && !isHoveringAuto)) ? 'bg-accent/70' : 'hover:bg-accent/40',
									]"
								>
									<button
										type="button"
										:disabled="rowDisabled(opt)"
										class="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:inset-ring-2 focus-visible:inset-ring-ring"
										@mouseenter="hoveredOpt = opt; isHoveringAuto = false"
										@mouseleave="hoveredOpt = null"
										@focus="hoveredOpt = opt; isHoveringAuto = false"
										@blur="hoveredOpt = null"
										@click="selectOption(opt)"
									>
										<div class="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0 overflow-hidden">
											<div
												v-if="getProviderIconData(opt.provider_name, opt.provider_slug)?.type === 'svg'"
												class="h-4 w-4 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full"
												v-html="providerIconHtml(opt.provider_name, opt.provider_slug)"
											/>
											<img
												v-else-if="getProviderIconData(opt.provider_name, opt.provider_slug)?.type === 'png'"
												:src="getProviderIconData(opt.provider_name, opt.provider_slug)?.icon"
												class="h-4 w-4"
												alt=""
											/>
											<Bot v-else class="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
										</div>
										<div class="flex-1 min-w-0">
											<div class="text-sm font-medium truncate">{{ opt.provider_name || opt.provider_slug || '—' }}</div>
											<div class="text-xs text-muted-foreground truncate">{{ opt.provider_slug }}</div>
										</div>
										<div class="h-2 w-2 rounded-full shrink-0" :class="getStatusColor(opt)" aria-hidden="true" />
									</button>
									<Tooltip v-if="selectedModelIsDefault">
										<TooltipTrigger as-child>
											<button
												type="button"
												:aria-label="store.getTranslation('chat.provider_selector.set_as_default')"
												:aria-pressed="isDefaultProvider(opt.provider_slug)"
												class="inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												@click="setDefaultProvider(opt.provider_slug)"
											>
												<Bookmark class="h-4 w-4" :class="isDefaultProvider(opt.provider_slug) ? 'fill-primary stroke-primary' : 'text-muted-foreground'" aria-hidden="true" />
											</button>
										</TooltipTrigger>
										<TooltipContent>
											<p>{{ store.getTranslation('chat.provider_selector.set_as_default') }}</p>
										</TooltipContent>
									</Tooltip>
								</div>
							</template>
							<div v-else class="p-4 text-center text-xs text-muted-foreground">
								{{ store.getTranslation('chat.provider_selector.no_providers') }}
							</div>
						</template>
					</div>
				</div>

				<!-- Right: details panel -->
				<div class="flex min-h-0 min-w-0 flex-col overflow-y-auto overscroll-contain max-sm:max-h-[42%] sm:flex-1">
					<template v-if="detailOpt === null">
						<!-- Automatic header -->
						<div class="flex h-10 shrink-0 items-center gap-2 border-b px-4 sm:h-12">
							<Sparkles class="h-4 w-4 text-muted-foreground shrink-0" />
							<span class="font-semibold text-sm">{{ store.getTranslation('chat.provider_selector.automatic') }}</span>
						</div>
						<div class="space-y-1.5 px-4 py-2 text-xs sm:space-y-2.5 sm:py-3">
							<template v-if="autoDetails">
								<div class="flex items-center justify-between gap-2">
									<div class="flex items-center gap-1.5 text-muted-foreground">
										<Tag class="h-3 w-3" />
										<span class="text-xs">{{ store.getTranslation('chat.provider_selector.col_price') }}</span>
									</div>
									<div class="text-right">
										<span class="text-xs font-medium tabular-nums">{{ formatPrice(autoDetails.price_input) }} / {{ formatPrice(autoDetails.price_output) }}</span>
										<span class="text-[10px] text-muted-foreground ml-1">{{ store.getTranslation('chat.provider_selector.price_io_label') }}</span>
									</div>
								</div>
								<div class="flex items-center justify-between gap-2">
									<div class="flex items-center gap-1.5 text-muted-foreground">
										<Cpu class="h-3 w-3" />
										<span class="text-xs">{{ store.getTranslation('chat.provider_selector.col_context') }}</span>
									</div>
									<span class="text-xs font-medium tabular-nums">{{ formatContextFull(autoDetails.context_length) }} {{ store.getTranslation('chat.provider_selector.context_tokens') }}</span>
								</div>
								<div class="flex items-center justify-between gap-2">
									<div class="flex items-center gap-1.5 text-muted-foreground">
										<Clock class="h-3 w-3" />
										<span class="text-xs">{{ store.getTranslation('chat.provider_selector.col_latency') }}</span>
									</div>
									<div class="text-right">
										<span class="text-xs font-medium tabular-nums">{{ formatLatency(autoDetails.latency) }}</span>
										<span class="text-[10px] text-muted-foreground ml-1">{{ store.getTranslation('chat.provider_selector.latency_estimated') }}</span>
									</div>
								</div>
								<div class="flex items-center justify-between gap-2">
									<div class="flex items-center gap-1.5 text-muted-foreground">
										<Gauge class="h-3 w-3" />
										<span class="text-xs">{{ store.getTranslation('chat.provider_selector.col_throughput') }}</span>
									</div>
									<span class="text-xs font-medium tabular-nums">{{ formatThroughput(autoDetails.throughput) }}</span>
								</div>
							</template>
						</div>
					</template>

					<template v-else>
						<!-- Provider header -->
						<div class="flex h-10 shrink-0 items-center gap-2 border-b px-4 sm:h-12">
							<div class="h-4 w-4 flex items-center justify-center shrink-0 overflow-hidden">
								<div
									v-if="getProviderIconData(detailOpt.provider_name, detailOpt.provider_slug)?.type === 'svg'"
									class="h-4 w-4 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full"
									v-html="providerIconHtml(detailOpt.provider_name, detailOpt.provider_slug)"
								/>
								<img
									v-else-if="getProviderIconData(detailOpt.provider_name, detailOpt.provider_slug)?.type === 'png'"
									:src="getProviderIconData(detailOpt.provider_name, detailOpt.provider_slug)?.icon"
									class="h-4 w-4"
									alt=""
								/>
								<Bot v-else class="h-4 w-4 text-muted-foreground" />
							</div>
							<span class="font-semibold text-sm truncate">{{ detailOpt.provider_name || detailOpt.provider_slug }}</span>
						</div>
						<div class="space-y-1.5 px-4 py-2 text-xs sm:space-y-2.5 sm:py-3">
							<div class="flex items-center justify-between gap-2">
								<div class="flex items-center gap-1.5 text-muted-foreground">
									<Tag class="h-3 w-3" />
									<span class="text-xs">{{ store.getTranslation('chat.provider_selector.col_price') }}</span>
								</div>
								<div class="text-right">
									<span class="text-xs font-medium tabular-nums">{{ formatPrice(detailOpt.price_input) }} / {{ formatPrice(detailOpt.price_output) }}</span>
									<span class="text-[10px] text-muted-foreground ml-1">{{ store.getTranslation('chat.provider_selector.price_io_label') }}</span>
								</div>
							</div>
							<div class="flex items-center justify-between gap-2">
								<div class="flex items-center gap-1.5 text-muted-foreground">
									<Cpu class="h-3 w-3" />
									<span class="text-xs">{{ store.getTranslation('chat.provider_selector.col_context') }}</span>
								</div>
								<span class="text-xs font-medium tabular-nums">{{ formatContextFull(detailOpt.context_length) }} {{ store.getTranslation('chat.provider_selector.context_tokens') }}</span>
							</div>
							<div class="flex items-center justify-between gap-2">
								<div class="flex items-center gap-1.5 text-muted-foreground">
									<Clock class="h-3 w-3" />
									<span class="text-xs">{{ store.getTranslation('chat.provider_selector.col_latency') }}</span>
								</div>
								<div class="text-right">
									<span class="text-xs font-medium tabular-nums">{{ formatLatency(detailOpt.latency) }}</span>
									<span class="text-[10px] text-muted-foreground ml-1">{{ store.getTranslation('chat.provider_selector.latency_estimated') }}</span>
								</div>
							</div>
							<div class="flex items-center justify-between gap-2">
								<div class="flex items-center gap-1.5 text-muted-foreground">
									<Gauge class="h-3 w-3" />
									<span class="text-xs">{{ store.getTranslation('chat.provider_selector.col_throughput') }}</span>
								</div>
								<span class="text-xs font-medium tabular-nums">{{ formatThroughput(detailOpt.throughput) }}</span>
							</div>
							<div class="flex items-center justify-between gap-2">
								<div class="flex items-center gap-1.5 text-muted-foreground">
									<Activity class="h-3 w-3" />
									<span class="text-xs">{{ store.getTranslation('chat.provider_selector.col_uptime') }}</span>
								</div>
								<span class="text-xs font-medium tabular-nums">{{ formatUptime(detailOpt.uptime) }}</span>
							</div>
						</div>
					</template>
				</div>
			</div>
		</PopoverContent>
	</Popover>
</template>

<script setup lang="ts">
import {Bookmark, Server, ChevronDown, Check, Loader2, Sparkles, Search, Filter, Bot, Tag, Cpu, Clock, Gauge, Activity} from 'lucide-vue-next';
import {useModelStore} from '~/stores/modelStore';
import {usePreferencesStore} from '~/stores/preferencesStore';
import {useMainStore} from '~/stores';
import {useIconsStore} from '~/stores/icons';
import {sanitizeSvg} from '~/utils/sanitizeSvg';
import {cn} from '~/lib/utils';
import {Popover, PopoverContent, PopoverTrigger} from '~/components/ui/popover';
import {Tooltip, TooltipContent, TooltipTrigger} from '~/components/ui/tooltip';
import type {ProviderOption} from '~/types/chat';



const props = defineProps<{class?: string}>();

const modelStore = useModelStore();
const preferencesStore = usePreferencesStore();
const store = useMainStore();
const iconStore = useIconsStore();

const isOpen = ref(false);
const loading = computed(() => modelStore.providerOptionsLoading);
const options = computed(() => modelStore.providerOptions);
const parentUnavailable = computed(() => modelStore.providerOptionsUnavailable);

const searchQuery = ref('');
const sortBy = ref<'recommend' | 'latency' | 'throughput' | 'price' | 'uptime'>('recommend');
const showSortMenu = ref(false);

const sortOptions = [
	{value: 'recommend', labelKey: 'chat.provider_selector.sort_recommended'},
	{value: 'latency', labelKey: 'chat.provider_selector.sort_latency'},
	{value: 'throughput', labelKey: 'chat.provider_selector.sort_throughput'},
	{value: 'price', labelKey: 'chat.provider_selector.sort_price'},
	{value: 'uptime', labelKey: 'chat.provider_selector.sort_uptime'},
] as const;

const hoveredOpt = ref<ProviderOption | null>(null);
const isHoveringAuto = ref(false);

function recommendScore(opt: ProviderOption): number {
	const operational = opt.status == null || opt.status >= 0 ? 1 : 0;
	const uptime = (opt.uptime ?? 50) / 100;
	const latencyScore = opt.latency != null ? Math.max(0, 1 - opt.latency / 5000) : 0.5;
	const throughputScore = opt.throughput != null ? Math.min(opt.throughput / 300, 1) : 0.5;
	return operational * (uptime * 0.4 + latencyScore * 0.35 + throughputScore * 0.25);
}

const filteredOptions = computed(() => {
	if (!searchQuery.value.trim()) return options.value;
	const q = searchQuery.value.toLowerCase();
	return options.value.filter(o => (o.provider_name ?? '').toLowerCase().includes(q) || (o.provider_slug ?? '').toLowerCase().includes(q));
});

const sortedOptions = computed(() => {
	const list = [...filteredOptions.value];
	list.sort((a, b) => {
		switch (sortBy.value) {
			case 'latency':
				return (a.latency ?? Infinity) - (b.latency ?? Infinity);
			case 'throughput':
				return (b.throughput ?? 0) - (a.throughput ?? 0);
			case 'price':
				return ((a.price_input ?? Infinity) + (a.price_output ?? Infinity)) - ((b.price_input ?? Infinity) + (b.price_output ?? Infinity));
			case 'uptime':
				return (b.uptime ?? 0) - (a.uptime ?? 0);
			default:
				return recommendScore(b) - recommendScore(a);
		}
	});
	return list;
});

const detailOpt = computed<ProviderOption | null>(() => {
	if (hoveredOpt.value) return hoveredOpt.value;
	if (isHoveringAuto.value) return null;
	if (modelStore.selectedProviderSlug) {
		return options.value.find(o => (o.provider_slug || '') === modelStore.selectedProviderSlug) ?? null;
	}
	return null;
});

const autoDetails = computed(() => sortedOptions.value[0] ?? null);

const isVisible = computed(() => modelStore.providerSelectorVisible);

const selectedLabel = computed(() => modelStore.selectedProviderName ?? store.getTranslation('chat.provider_selector.automatic'));

const triggerIcon = computed(() => {
	if (!modelStore.selectedProviderSlug) return null;
	const match = options.value.find(o => (o.provider_slug || '') === modelStore.selectedProviderSlug);
	const icon = iconStore.getProviderIcon(match?.provider_name ?? modelStore.selectedProviderSlug, undefined);
	if (icon?.type === 'svg') return {...icon, icon: sanitizeSvg(icon.icon)};
	return icon;
});


function rowDisabled(opt: ProviderOption): boolean {
	return opt.status != null && opt.status < 0;
}

function isSelected(opt: ProviderOption): boolean {
	return !!modelStore.selectedProviderSlug && (opt.provider_slug || '') === modelStore.selectedProviderSlug;
}

function isProviderHealthy(opt: ProviderOption): boolean {
	if (opt.status != null && opt.status < 0) return false;
	if (opt.uptime != null && opt.uptime < 95) return false;
	return true;
}

function getStatusColor(opt: ProviderOption): string {
	if (opt.status == null) return 'bg-success';
	if (opt.status < 0) return 'bg-destructive';
	if (opt.uptime != null && opt.uptime < 95) return 'bg-warning';
	return 'bg-success';
}

function getProviderIconData(name: string | null, slug: string | null) {
	return iconStore.getProviderIcon(name ?? slug ?? '', undefined);
}

function providerIconHtml(name: string | null, slug: string | null): string {
	const icon = getProviderIconData(name, slug);
	return icon?.type === 'svg' ? sanitizeSvg(icon.icon) : '';
}

function formatPrice(value: number | null): string {
	if (value == null) return '—';
	return `$${value.toFixed(2)}`;
}

function formatLatency(value: number | null): string {
	if (value == null) return '—';
	return `${Math.round(value)}ms`;
}

function formatThroughput(value: number | null): string {
	if (value == null) return '—';
	return `${Math.round(value)} t/s`;
}

function formatUptime(value: number | null): string {
	if (value == null) return '—';
	return `${value.toFixed(1)}%`;
}

function formatContextFull(value: number | null): string {
	if (value == null) return '—';
	if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(0)}M`;
	if (value >= 1_000) return `${(value / 1_000).toFixed(0)}K`;
	return String(value);
}

const selectedModelIsDefault = computed(() =>
	!!modelStore.selectedModel && modelStore.selectedModel.model_id === store.preferences?.default_model_key,
);

function isDefaultProvider(slug: string | null): boolean {
	const pref = store.preferences?.default_provider_slug ?? null;
	return pref === slug;
}

async function setDefaultProvider(slug: string | null) {
	if (!selectedModelIsDefault.value) return;
	await preferencesStore.updatePreferences({default_provider_slug: slug});
}

function selectAuto() {
	modelStore.setProviderSelection(null);
	isOpen.value = false;
}

function selectOption(opt: ProviderOption) {
	if (!opt.provider_slug) return;
	modelStore.setProviderSelection(opt.provider_slug, modelStore.providerRoutingMode);
	isOpen.value = false;
}

watch(isOpen, open => {
	if (open) {
		modelStore.loadProviderOptions();
	} else {
		hoveredOpt.value = null;
		isHoveringAuto.value = false;
	}
});
</script>
