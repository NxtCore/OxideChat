<script setup lang="ts">
import type {HTMLAttributes} from 'vue';
import type {ButtonVariants} from '~/components/ui/button';

defineOptions({inheritAttrs: false});

const props = withDefaults(
	defineProps<{
		label: string;
		tooltip?: string | boolean;
		variant?: ButtonVariants['variant'];
		size?: ButtonVariants['size'];
		pressed?: boolean;
		expanded?: boolean;
		disabled?: boolean;
		type?: 'button' | 'submit' | 'reset';
		class?: HTMLAttributes['class'];
	}>(),
	{
		tooltip: true,
		variant: 'ghost',
		size: 'icon-xs',
		pressed: undefined,
		expanded: undefined,
		disabled: false,
		type: 'button',
	}
);

const tooltipText = computed(() => {
	if (props.tooltip === false) return '';
	if (typeof props.tooltip === 'string') return props.tooltip;
	return props.label;
});
</script>

<template>
	<ShadTooltip v-if="tooltipText">
		<ShadTooltipTrigger as-child>
			<ShadButton
				v-bind="$attrs"
				:type="type"
				:variant="variant"
				:size="size"
				:disabled="disabled"
				:aria-label="label"
				:aria-pressed="pressed !== undefined ? pressed : undefined"
				:aria-expanded="expanded !== undefined ? expanded : undefined"
				:class="props.class"
			>
				<span aria-hidden="true" class="inline-flex items-center justify-center">
					<slot />
				</span>
			</ShadButton>
		</ShadTooltipTrigger>
		<ShadTooltipContent>{{ tooltipText }}</ShadTooltipContent>
	</ShadTooltip>
	<ShadButton
		v-else
		v-bind="$attrs"
		:type="type"
		:variant="variant"
		:size="size"
		:disabled="disabled"
		:aria-label="label"
		:aria-pressed="pressed !== undefined ? pressed : undefined"
		:aria-expanded="expanded !== undefined ? expanded : undefined"
		:class="props.class"
	>
		<span aria-hidden="true" class="inline-flex items-center justify-center">
			<slot />
		</span>
	</ShadButton>
</template>
