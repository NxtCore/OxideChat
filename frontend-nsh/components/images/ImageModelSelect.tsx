import {Text} from 'nsh';
import {useEmit} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import {ShadButton} from '../../ui';
import {ChevronDown, Star} from '../../lib/icons';
import {toast} from '../../lib/toast';
import RowTooltip from '../chat/RowTooltip';
import ModelIcon from '../ModelIcon';
import ModelPickerPopover from '../ModelPickerPopover';
import {useBudgetStore} from '../../stores/budgetStore';
import {useModelStore} from '../../stores/modelStore';
import type {ModelList} from '../../../frontend/types/chat';
import type {ImageAction, ImageModel, ImageOutput} from '../../../frontend/types/images';
import {useMainStore} from '../../stores';
import {useImageStore} from '../../stores/imageStore';
import {ref, computed, reactive, watch} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesImageModelSelect(props: {selected?: ImageModel; action: ImageAction; output: ImageOutput; references?: number} & ComponentProps) {
	const emit = useEmit(props);

	const PAGE_SIZE = 50;

	const store = useMainStore();
	const images = useImageStore();
	const budgetStore = useBudgetStore();
	const modelStore = useModelStore();

	const open = ref(false);
	const searchQuery = ref('');
	const selectedFilter = ref('all');
	const shown = ref(PAGE_SIZE);

	/** The page holds every model, so the picker searches that list instead of asking the server. */
	const able = computed(() => images.modelsFor(props.action, props.output, props.references));
	const matches = computed(() => {
		const query = searchQuery.value.trim().toLowerCase();
		return able.value.filter(
			model =>
				(model.display_name.toLowerCase().includes(query) || model.model_id.toLowerCase().includes(query)) &&
				(selectedFilter.value === 'all' || (selectedFilter.value === 'favorites' ? model.is_favorite : model.provider.id === selectedFilter.value))
		);
	});

	const picker = reactive({
		models: computed(() => matches.value.slice(0, shown.value)),
		providers: computed(() => [...new Map(able.value.map(({provider}) => [provider.id, provider])).values()].sort((a, b) => a.name.localeCompare(b.name))),
		loading: false,
		loadingMore: false,
		searchQuery,
		selectedFilter,
		canLoadMore: computed(() => matches.value.length > shown.value),
		loadMore: () => (shown.value += PAGE_SIZE),
		onSearchInput: (value: string) => (searchQuery.value = value),
		selectFilter: (filter: string) => (selectedFilter.value = filter),
	});

	watch([searchQuery, selectedFilter], () => (shown.value = PAGE_SIZE));
	watch(open, () => {
		searchQuery.value = '';
		selectedFilter.value = 'all';
	});

	function select(model: ModelList) {
		if (budgetStore.isModelBlocked(model)) {
			toast.warning(budgetStore.blockedReasonText);
			return;
		}
		emit('select', model.id);
		open.value = false;
	}

	return (
		<ModelPickerPopover
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
			picker={picker}
			empty={picker.models.length ? null : store.getTranslation(able.value.length ? 'images.no_match' : 'images.no_models')}
			isSelected={model => model.id === props.selected?.id}
			showBudget
			onSelect={select}
			triggerSlot={() => (
				<ShadButton class='min-w-0 max-w-56' variant='ghost' size='sm' testID='image-model' accessibilityLabel={store.getTranslation('images.model')}>
					<ModelIcon icon={props.selected?.icon} provider={props.selected?.provider?.name} modelId={props.selected?.model_id} size='h-4 w-4' />
					<Text class='shrink truncate'>{props.selected?.display_name ?? store.getTranslation('images.model')}</Text>
					<ChevronDown class='text-muted-foreground' />
				</ShadButton>
			)}
			modelActionsSlot={(slot: any) => (
				<RowTooltip active={slot.active} text={store.getTranslation('chat.model_selector.toggle_favorite')}>
					<HtmlButton
						class='inline-flex size-6 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring'
						type='button'
						accessibilityLabel={store.getTranslation('chat.model_selector.toggle_favorite')}
						testID='image-model-favorite'
						onClick={() => {
							modelStore.toggleFavoriteModel(slot.model.id);
						}}
						accessibilityState={{pressed: slot.model.is_favorite}}
					>
						<Star class={cx('h-4 w-4', {'fill-primary stroke-primary': slot.model.is_favorite})} accessibilityElementsHidden />
					</HtmlButton>
				</RowTooltip>
			)}
			tabsSlot={(slot: any) => (
				<HtmlButton
					class={cx(
						'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
						slot.tabClass('favorites')
					)}
					type='button'
					accessibilityLabel={store.getTranslation('images.favorites')}
					accessibilityHint={store.getTranslation('images.favorites')}
					testID='image-model-favorites'
					onClick={() => {
						picker.selectFilter('favorites');
					}}
					accessibilityState={{pressed: picker.selectedFilter === 'favorites'}}
				>
					<Star class={cx('h-5 w-5', {'fill-primary': picker.selectedFilter === 'favorites'})} accessibilityElementsHidden />
				</HtmlButton>
			)}
		/>
	);
}
