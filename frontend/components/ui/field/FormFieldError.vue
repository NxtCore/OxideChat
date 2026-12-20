<script setup lang="ts">
import type {HTMLAttributes} from 'vue';
import {onMounted, onUnmounted} from 'vue';
import {cn} from '@/lib/utils';
import {useFormField} from './context';

const props = defineProps<{
	message?: string | null;
	class?: HTMLAttributes['class'];
}>();

const field = useFormField();

onMounted(() => {
	if (field) field.hasError.value = true;
});

onUnmounted(() => {
	if (field) field.hasError.value = false;
});
</script>

<template>
	<p
		:id="field?.errorId.value"
		data-slot="form-field-error"
		role="alert"
		aria-live="assertive"
		:class="cn('text-xs text-destructive', props.class)"
	>
		<slot>{{ message }}</slot>
	</p>
</template>
