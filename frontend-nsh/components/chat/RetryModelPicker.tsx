import {Text} from 'nsh';
import {useEmit} from '../../lib/vue';
import {ShadButton} from '../../ui';
import {ChevronDown, Sparkles} from '../../lib/icons';
import ModelPickerPopover from '../ModelPickerPopover';
import {useMainStore} from '../../stores';
import {useBudgetStore} from '../../stores/budgetStore';
import {useModelStore} from '../../stores/modelStore';
import type {ModelList} from '../../../frontend/types/chat';
import {ref, reactive, watch} from '../../lib/vue';
import {useModelPicker} from '../../composables/useModelPicker';
import type {ComponentProps} from '../../lib/vue';

export default function ChatRetryModelPicker(props: {disabled?: boolean} & ComponentProps) {
	const emit = useEmit(props);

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

	return (
		<ModelPickerPopover
			open={isOpen.value}
			onUpdateOpen={($value: any) => {
				isOpen.value = $value;
			}}
			picker={picker}
			empty={picker.models.length === 0 ? store.getTranslation('chat.model_selector.no_models') : null}
			isSelected={model => model.id === modelStore.selectedModel?.id}
			showBudget
			onSelect={selectModel}
			triggerSlot={() => (
				<ShadButton class='h-7 gap-1.5 bg-background/80 text-xs' variant='outline' size='sm' testID='stream-error-retry-model' disabled={props.disabled}>
					<Sparkles class='h-3.5 w-3.5' accessibilityElementsHidden />
					<Text class='shrink min-w-auto'>{store.getTranslation('chat.stream_error.retry_with_model')}</Text>
					<ChevronDown class='h-3 w-3 opacity-70' accessibilityElementsHidden />
				</ShadButton>
			)}
		/>
	);
}
