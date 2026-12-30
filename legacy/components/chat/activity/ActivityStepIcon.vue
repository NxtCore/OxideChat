<template>
	<ModelIcon v-if="step.agent?.model" :icon="step.agent.model.icon" :provider="step.agent.model.provider?.name" :model-id="step.agent.model.model_id" :size="size" />
	<component :is="step.icon" v-else :class="size" aria-hidden="true" />
</template>

<script setup lang="ts">
import ModelIcon from '~/components/ModelIcon.vue';
import type {ActivityStep} from '~/utils/chatActivity';

withDefaults(defineProps<{step: ActivityStep; size?: string}>(), {size: 'h-3.5 w-3.5'});
</script>
