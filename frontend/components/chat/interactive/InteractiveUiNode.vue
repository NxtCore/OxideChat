<template>
	<div v-if="node.kind === 'text' && textHtml" class="prose prose-sm dark:prose-invert max-w-none" v-html="textHtml" />
	<template v-else-if="node.kind === 'text'">{{ node.text }}</template>
	<template v-else-if="node.kind === 'expr'">{{ exprDisplay }}</template>
	<component :is="view" v-else-if="view" :node="node" :path="path" />
</template>

<script setup lang="ts">
import type {Component} from 'vue';
import {evaluateExpression, type UiNode} from '~/utils/interactiveUi';

const VIEWS: Record<string, Component> = Object.fromEntries(
	Object.entries(import.meta.glob<Component>('./ui/*.vue', {eager: true, import: 'default'})).map(([file, view]) => [file.slice('./ui/'.length, -'.vue'.length), view])
);

const props = defineProps<{node: UiNode; path: string}>();
const host = useInteractiveUiHost();
const {renderComplete} = useMarkdown();

const view = computed(() => (props.node.kind === 'element' ? VIEWS[props.node.tag] : undefined));

const textHtml = computed(() => {
	if (props.node.kind !== 'text') return '';
	const text = props.node.text.trim();
	return text.includes('\n') ? renderComplete(text) : '';
});

const exprDisplay = computed(() => {
	if (props.node.kind !== 'expr') return '';
	const res = evaluateExpression(props.node.source, host.state.value);
	if (!res.ok || res.value === null || res.value === undefined) return '';
	return String(res.value);
});
</script>
