<template>
	<SettingsPage title="Router preview" description="Mock data only. A decision model picks the branch, backup models catch failures.">
		<div class="h-[640px] overflow-hidden rounded-xl border border-border">
			<FlowCanvas :nodes="nodes" :edges="edges" />
		</div>
	</SettingsPage>
</template>

<script setup lang="ts">
import FlowCanvas from '~/components/flow/FlowCanvas.vue';
import type {FlowCanvasEdge, FlowCanvasNode} from '~/utils/flow';

const nodes: FlowCanvasNode[] = [
	{id: 'start', x: 300, y: 0, badge: 'Start', title: 'dynamic / support'},
	{id: 'decide', x: 300, y: 130, badge: 'Decision model', tone: 'accent', title: 'Jev 1.14', subtitle: '2 outputs'},
	{id: 'simple', x: 60, y: 290, badge: 'Model', title: 'GPT OSS 120B', subtitle: 'Cerebras'},
	{id: 'complex', x: 540, y: 290, badge: 'Model', title: 'Claude Opus 5.5', subtitle: 'Model routes'},
	{id: 'simple-fallback', x: 160, y: 450, badge: 'Model', title: 'Gemini 3.8 Flash', subtitle: 'Google'},
	{id: 'complex-fallback', x: 640, y: 450, badge: 'Model', title: 'GPT-6 Astra', subtitle: 'Model routes'},
];

const edges: FlowCanvasEdge[] = [
	{from: 'start', to: 'decide'},
	{from: 'decide', to: 'simple', label: 'simple'},
	{from: 'decide', to: 'complex', label: 'complex'},
	{from: 'simple', to: 'simple-fallback', label: 'fallback', tone: 'danger'},
	{from: 'complex', to: 'complex-fallback', label: 'fallback', tone: 'danger'},
];
</script>
