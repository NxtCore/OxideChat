<script setup lang="ts">
import type {SelectTriggerProps} from 'reka-ui';
import type {ComputedRef, HTMLAttributes} from 'vue';
import {inject, useAttrs} from 'vue';
import {reactiveOmit} from '@vueuse/core';
import {ChevronDown, X} from 'lucide-vue-next';
import {SelectIcon, SelectTrigger, useForwardProps} from 'reka-ui';
import {cn} from '@/lib/utils';
import {useFormField} from '~/components/ui/field/context';

const props = withDefaults(defineProps<SelectTriggerProps & {class?: HTMLAttributes['class']; size?: 'sm' | 'default'}>(), {size: 'default'});

const attrs = useAttrs();
const field = useFormField();
const delegatedProps = reactiveOmit(props, 'class', 'size');
const forwardedProps = useForwardProps(delegatedProps);

const clearable = inject<ComputedRef<boolean>>('selectClearable');
const hasValue = inject<ComputedRef<boolean>>('selectHasValue');
const clearValue = inject<() => void>('selectClear');
</script>

<template>
	<SelectTrigger
		v-bind="forwardedProps"
		data-slot="select-trigger"
		:data-size="size"
		:id="(attrs.id as string | undefined) ?? field?.id.value"
		:aria-labelledby="(attrs['aria-labelledby'] as string | undefined) ?? (attrs['aria-label'] ? undefined : field?.labelId.value)"
		:aria-invalid="attrs['aria-invalid'] !== undefined ? (attrs['aria-invalid'] as boolean | 'true' | 'false') : (field?.invalid.value ? 'true' : undefined)"
		:aria-describedby="(attrs['aria-describedby'] as string | undefined) ?? field?.describedBy.value"
		:class="
			cn(
				'border-input data-[placeholder]:text-muted-foreground [&_svg:not([class*=\'text-\'])]:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 dark:hover:bg-input/50 flex w-fit items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-9 data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*=\'size-\'])]:size-4',
				props.class
			)
		"
	>
		<slot />
		<div class="flex items-center gap-1">
			<button
				v-if="clearable && hasValue"
				type="button"
				class="inline-flex min-h-6 min-w-6 items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer rounded-sm transition-opacity focus-ring-visible"
				aria-label="Clear selected value"
				@pointerdown.stop.prevent="clearValue"
				@click.stop.prevent="clearValue"
			>
				<X class="size-3.5" aria-hidden="true" />
			</button>
			<SelectIcon>
				<ChevronDown class="size-4 opacity-50" aria-hidden="true" />
			</SelectIcon>
		</div>
	</SelectTrigger>
</template>
