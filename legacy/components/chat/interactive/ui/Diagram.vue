<template>
	<div class="overflow-hidden rounded-lg border border-border bg-card" data-testid="interactive-diagram">
		<div v-if="str('title') || layout.nodes.length > 0" class="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2">
			<p v-if="str('title')" class="truncate text-sm font-semibold text-foreground">{{ str('title') }}</p>
			<ShadButton
				v-if="layout.nodes.length > 0"
				type="button"
				variant="ghost"
				size="icon"
				class="ml-auto h-7 w-7 shrink-0"
				:title="store.getTranslation('chat.interactive_ui.expand')"
				:aria-label="store.getTranslation('chat.interactive_ui.expand')"
				data-testid="interactive-diagram-expand"
				@click="isExpanded = true"
			>
				<Maximize2 class="h-3.5 w-3.5" />
			</ShadButton>
		</div>

		<div v-if="layout.nodes.length === 0" class="py-6 text-center text-xs text-muted-foreground">
			{{ store.getTranslation('chat.interactive_ui.no_data') }}
		</div>

		<template v-else>
			<div :style="{height: `${canvasHeight}px`}">
				<FlowCanvas :nodes="layout.nodes" :edges="layout.edges" :selected="selectedId" selectable @select="onSelect" />
			</div>

			<div v-if="selectedNode" class="space-y-1 border-t border-border bg-muted/30 px-3.5 py-2.5 text-xs">
				<div class="flex items-center justify-between gap-2">
					<p class="font-semibold text-foreground">{{ selectedNode.title }}</p>
					<span v-if="selectedNode.badge" class="rounded-full border border-border bg-card px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
						{{ selectedNode.badge }}
					</span>
				</div>
				<p v-if="selectedNode.subtitle" class="text-muted-foreground">{{ selectedNode.subtitle }}</p>
				<p v-if="selectedNode.note" class="text-muted-foreground">{{ selectedNode.note }}</p>
			</div>
		</template>

		<ShadDialog v-model:open="isExpanded">
			<ShadDialogContent class="flex h-[80vh] max-w-5xl flex-col gap-0 p-0">
				<ShadDialogHeader class="border-b border-border px-4 py-3">
					<ShadDialogTitle class="text-sm font-semibold">{{ str('title') || store.getTranslation('chat.interactive_ui.diagram_title') }}</ShadDialogTitle>
				</ShadDialogHeader>
				<div class="min-h-0 flex-1">
					<FlowCanvas :nodes="layout.nodes" :edges="layout.edges" :selected="selectedId" selectable @select="onSelect" />
				</div>
				<div v-if="selectedNode" class="space-y-1 border-t border-border bg-muted/30 px-4 py-2.5 text-xs">
					<p class="font-semibold text-foreground">{{ selectedNode.title }}</p>
					<p v-if="selectedNode.subtitle" class="text-muted-foreground">{{ selectedNode.subtitle }}</p>
					<p v-if="selectedNode.note" class="text-muted-foreground">{{ selectedNode.note }}</p>
				</div>
			</ShadDialogContent>
		</ShadDialog>
	</div>
</template>

<script setup lang="ts">
import {Maximize2} from 'lucide-vue-next';
import FlowCanvas from '~/components/flow/FlowCanvas.vue';
import {useMainStore} from '~/stores';
import {layoutDiagram, type UiElementNode} from '~/utils/interactiveUi';

const props = defineProps<{node: UiElementNode; path: string}>();
const store = useMainStore();
const {str, num, array} = useInteractiveUiNode(() => props.node);

const isExpanded = ref(false);
const selectedId = ref<string | null>(null);

const layout = computed(() => layoutDiagram(array('nodes'), array('edges')));
const canvasHeight = computed(() => Math.min(460, Math.max(240, num('height', 320))));
const selectedNode = computed(() => (selectedId.value ? layout.value.nodes.find(n => n.id === selectedId.value) : undefined));

function onSelect(id: string) {
	selectedId.value = selectedId.value === id ? null : id;
}
</script>
