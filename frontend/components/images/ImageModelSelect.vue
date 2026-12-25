<template>
	<ModelPickerPopover
		v-model:open="open"
		:picker="picker"
		:empty="picker.models.length ? null : store.getTranslation('images.no_models')"
		:is-selected="model => model.id === selected?.id"
		@select="select"
	>
		<template #trigger>
			<ShadButton variant="ghost" size="sm" class="min-w-0 max-w-56" data-testid="image-model" :aria-label="store.getTranslation('images.model')">
				<ModelIcon :icon="selected?.icon" :provider="selected?.provider?.name" :model-id="selected?.model_id" size="h-4 w-4" />
				<span class="truncate">{{ selected?.display_name ?? store.getTranslation('images.model') }}</span>
				<ChevronDown class="text-muted-foreground" />
			</ShadButton>
		</template>
	</ModelPickerPopover>
</template>

<script setup lang="ts">
import {ChevronDown} from 'lucide-vue-next';
import ModelIcon from '~/components/ModelIcon.vue';
import ModelPickerPopover from '~/components/ModelPickerPopover.vue';
import type {ModelList} from '~/types/chat';
import type {ImageAction, ImageModel, ImageOutput} from '~/types/images';

const props = defineProps<{selected?: ImageModel; action: ImageAction; output: ImageOutput}>();
const emit = defineEmits<{select: [id: string]}>();

const store = useMainStore();
const open = ref(false);
const params = reactive({action: props.action, output: props.output});
const picker = reactive(useModelPicker({endpoint: imageModelsPath, params}));

watch(open, opened => {
	if (!opened) return;
	Object.assign(params, {action: props.action, output: props.output});
	picker.init();
});

function select(model: ModelList) {
	emit('select', model.id);
	open.value = false;
}
</script>
