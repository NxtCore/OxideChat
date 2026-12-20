<template>
	<ShadTabs :model-value="active" class="w-full" @update:model-value="onChange">
		<ShadTabsList>
			<ShadTabsTrigger v-for="tab in tabs" :key="tab.value" :value="tab.value">
				{{ tab.label }}
			</ShadTabsTrigger>
		</ShadTabsList>
		<ShadTabsContent v-for="(tab, tIdx) in tabs" :key="tab.value" :value="tab.value" class="mt-3 space-y-3">
			<InteractiveUiChildren :nodes="tab.node.children" :path="`${path}-tab-${tIdx}`" />
		</ShadTabsContent>
	</ShadTabs>
</template>

<script setup lang="ts">
import {asString, resolveProps, type UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {host, str, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

const tabs = computed(() =>
	props.node.children
		.filter((c): c is UiElementNode => c.kind === 'element' && c.tag === 'Tab')
		.map((tab, idx) => {
			const tp = resolveProps(tab.props, host.state.value);
			const value = asString(tp.value, `tab-${idx}`);
			return {value, label: asString(tp.label, value), node: tab};
		})
);

const local = ref('');
const active = computed(() => {
	if (typeof bound.value === 'string' && bound.value) return bound.value;
	if (local.value) return local.value;
	return str('defaultValue') || tabs.value[0]?.value || '';
});

function onChange(val: string | number) {
	local.value = String(val);
	if (bindKey.value) setBound(local.value, true);
}
</script>
