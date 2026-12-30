<script setup lang="ts">
import type {HTMLAttributes} from 'vue';
import {onMounted, onUnmounted} from 'vue';
import {cn} from '@/lib/utils';
import {useFormField} from './context';

const props = defineProps<{
	class?: HTMLAttributes['class'];
}>();

const field = useFormField();

onMounted(() => {
	if (field) field.hasDescription.value = true;
});

onUnmounted(() => {
	if (field) field.hasDescription.value = false;
});
</script>

<template>
	<p :id="field?.descriptionId.value" data-slot="form-field-description" :class="cn('text-xs text-muted-foreground', props.class)">
		<slot />
	</p>
</template>
