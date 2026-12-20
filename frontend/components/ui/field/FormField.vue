<script setup lang="ts">
import type {HTMLAttributes} from 'vue';
import {computed, provide, ref, useId} from 'vue';
import {FORM_FIELD_KEY} from './context';

const props = defineProps<{
	id?: string;
	invalid?: boolean;
	error?: string | null;
	class?: HTMLAttributes['class'];
}>();

const generatedId = useId();
const id = computed(() => props.id || generatedId);
const labelId = computed(() => `${id.value}-label`);
const descriptionId = computed(() => `${id.value}-description`);
const errorId = computed(() => `${id.value}-error`);
const hasDescription = ref(false);
const hasError = ref(false);
const invalid = computed(() => Boolean(props.invalid || props.error || hasError.value));

const describedBy = computed(() => {
	const ids: string[] = [];
	if (hasDescription.value) ids.push(descriptionId.value);
	if (hasError.value || props.error) ids.push(errorId.value);
	return ids.length ? ids.join(' ') : undefined;
});

provide(FORM_FIELD_KEY, {
	id,
	labelId,
	descriptionId,
	errorId,
	invalid,
	hasDescription,
	hasError,
	describedBy,
});
</script>

<template>
	<div data-slot="form-field" :class="props.class">
		<slot :id="id" :label-id="labelId" :error-id="errorId" :description-id="descriptionId" :invalid="invalid" :described-by="describedBy" />
		<p v-if="error" :id="errorId" role="alert" aria-live="assertive" class="text-xs text-destructive mt-1">
			{{ error }}
		</p>
	</div>
</template>
