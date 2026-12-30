<script setup lang="ts">
import {type HTMLAttributes, computed, useAttrs} from 'vue';
import {type SliderRootEmits, type SliderRootProps, SliderRange, SliderRoot, SliderThumb, SliderTrack, useForwardPropsEmits} from 'reka-ui';
import {cn} from '~/lib/utils';
import {useFormField} from '~/components/ui/field/context';

const props = defineProps<SliderRootProps & {class?: HTMLAttributes['class']}>();
const emits = defineEmits<SliderRootEmits>();
const attrs = useAttrs();
const field = useFormField();

const delegatedProps = computed(() => {
	const {class: _, ...delegated} = props;

	return delegated;
});

const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
	<SliderRoot
		v-bind="forwarded"
		:id="(attrs.id as string | undefined) ?? field?.id.value"
		:aria-labelledby="(attrs['aria-labelledby'] as string | undefined) ?? (attrs['aria-label'] ? undefined : field?.labelId.value)"
		:aria-describedby="(attrs['aria-describedby'] as string | undefined) ?? field?.describedBy.value"
		:class="cn('relative flex w-full touch-none select-none items-center', props.class)"
	>
		<SliderTrack class="relative h-2 w-full grow overflow-hidden rounded-full bg-secondary border border-border">
			<SliderRange class="absolute h-full bg-primary" />
		</SliderTrack>
		<SliderThumb
			v-for="(_, key) in modelValue"
			:key="key"
			:aria-labelledby="(attrs['aria-labelledby'] as string | undefined) ?? (attrs['aria-label'] ? undefined : field?.labelId.value)"
			:aria-label="attrs['aria-label'] as string | undefined"
			class="block h-5 w-5 rounded-full border-2 border-primary bg-background ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
		/>
	</SliderRoot>
</template>
