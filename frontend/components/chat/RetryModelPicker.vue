<template>
	<ModelPickerPopover v-model:open="isOpen" :picker="picker" :empty="picker.models.length === 0 ? store.getTranslation('chat.model_selector.no_models') : null" :is-selected="model => model.id === modelStore.selectedModel?.id" show-budget @select="selectModel">
		<template #trigger>
			<ShadButton variant="outline" size="sm" class="h-7 gap-1.5 bg-background/80 text-xs" data-testid="stream-error-retry-model" :disabled="disabled">
				<Sparkles class="h-3.5 w-3.5" aria-hidden="true" />
				{{ store.getTranslation('chat.stream_error.retry_with_model') }}
				<ChevronDown class="h-3 w-3 opacity-70" aria-hidden="true" />
			</ShadButton>
		</template>
	</ModelPickerPopover>
</template>

<script setup lang="ts">
import {ChevronDown, Sparkles} from 'lucide-vue-next';
import ModelPickerPopover from '~/components/ModelPickerPopover.vue';
import {useMainStore} from '~/stores';
import {useBudgetStore} from '~/stores/budgetStore';
import {useModelStore} from '~/stores/modelStore';
import type {ModelList} from '~/types/chat';

defineProps<{disabled?: boolean}>();
const emit = defineEmits<{select: [model: ModelList]}>();

const store = useMainStore();
const budgetStore = useBudgetStore();
const modelStore = useModelStore();
const isOpen = ref(false);
const picker = reactive(useModelPicker());

watch(isOpen, open => (open ? picker.init() : picker.clearSearch()));

function selectModel(model: ModelList) {
	if (budgetStore.isModelBlocked(model)) {
		store.toast(budgetStore.blockedReasonText, {type: 'warning'});
		return;
	}
	isOpen.value = false;
	emit('select', model);
}
</script>
