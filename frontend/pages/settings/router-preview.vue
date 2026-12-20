<template>
	<SettingsPage :title="t('title')" :description="t('description')">
		<div class="h-[640px] overflow-hidden rounded-xl border border-border">
			<FlowCanvas :nodes="nodes" :edges="edges" />
		</div>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.models', titleFallback: 'Router Preview'});

import FlowCanvas from '~/components/flow/FlowCanvas.vue';
import {useMainStore} from '~/stores';
import type {FlowCanvasEdge, FlowCanvasNode} from '~/utils/flow';

const store = useMainStore();
const t = (key: string, args?: Record<string, string>) => store.getTranslation(`router_preview.${key}`, args);

const nodes = computed<FlowCanvasNode[]>(() => [
	{id: 'start', x: 300, y: 0, badge: t('start'), title: 'dynamic / support'},
	{id: 'decide', x: 300, y: 130, badge: t('decision_model'), tone: 'accent', title: 'Jev 1.14', subtitle: t('outputs', {count: '2'})},
	{id: 'simple', x: 60, y: 290, badge: t('model'), title: 'GPT OSS 120B', subtitle: 'Cerebras'},
	{id: 'complex', x: 540, y: 290, badge: t('model'), title: 'Claude Opus 5.5', subtitle: t('model_routes')},
	{id: 'simple-fallback', x: 160, y: 450, badge: t('model'), title: 'Gemini 3.8 Flash', subtitle: 'Google'},
	{id: 'complex-fallback', x: 640, y: 450, badge: t('model'), title: 'GPT-6 Astra', subtitle: t('model_routes')},
]);

const edges = computed<FlowCanvasEdge[]>(() => [
	{from: 'start', to: 'decide'},
	{from: 'decide', to: 'simple', label: t('simple')},
	{from: 'decide', to: 'complex', label: t('complex')},
	{from: 'simple', to: 'simple-fallback', label: t('fallback'), tone: 'danger'},
	{from: 'complex', to: 'complex-fallback', label: t('fallback'), tone: 'danger'},
]);
</script>
