import {View, Text} from 'nsh';
import {useEmit, css, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadDialogFooter,
	ShadButton,
} from '../../ui';
import {Loader2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useDeveloperStore} from '../../stores/developerStore';
import type {BudgetInterval, BudgetOnExceed, DeveloperKey, DeveloperKeyBudget} from '../../../frontend/types/developer';
import {ref, reactive, computed, watch} from '../../lib/vue';
import {errorMessage, formatMoney} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperKeyBudgetDialog(props: {open: boolean; apiKey: DeveloperKey | null} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const developer = useDeveloperStore();
	const intervals: BudgetInterval[] = ['daily', 'weekly', 'monthly', 'total'];
	const current = ref<DeveloperKeyBudget | null>(null);
	const loading = ref(false);
	const saving = ref(false);
	const form = reactive({amount: '' as string | number, interval: 'monthly' as BudgetInterval, on_exceed: 'block' as BudgetOnExceed});

	const percent = computed(() => {
		const amount = Number(current.value?.amount ?? 0);
		return amount > 0 ? Math.min(100, (Number(current.value?.spent ?? 0) / amount) * 100) : 0;
	});

	function applyCurrent(budget: DeveloperKeyBudget | null) {
		current.value = budget;
		form.amount = budget ? Number(budget.amount) : '';
		form.interval = budget?.interval ?? 'monthly';
		form.on_exceed = budget?.on_exceed ?? 'block';
	}

	watch(
		() => props.open,
		async value => {
			if (!value || !props.apiKey) return;
			loading.value = true;
			applyCurrent(null);
			try {
				applyCurrent(await developer.getBudget(props.apiKey.id));
			} catch (e: any) {
				store.toast(store.getTranslation('developer.budget.load_error'), {type: 'error', description: errorMessage(e, '')});
				emit('update:open', false);
			} finally {
				loading.value = false;
			}
		}
	);

	async function save() {
		if (!props.apiKey) return;
		saving.value = true;
		try {
			await developer.setBudget(props.apiKey.id, {amount: Number(form.amount), interval: form.interval, on_exceed: form.on_exceed});
			store.toast(store.getTranslation('developer.budget.saved'), {type: 'success'});
			emit('update:open', false);
		} catch (e: any) {
			store.toast(store.getTranslation('developer.budget.save_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			saving.value = false;
		}
	}

	async function clear() {
		if (!props.apiKey) return;
		saving.value = true;
		try {
			await developer.clearBudget(props.apiKey.id);
			store.toast(store.getTranslation('developer.budget.cleared'), {type: 'success'});
			emit('update:open', false);
		} catch (e: any) {
			store.toast(store.getTranslation('developer.budget.save_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			saving.value = false;
		}
	}

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='max-h-[90dvh] overflow-y-auto sm:max-w-[480px]'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('developer.budget.title')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('developer.budget.description', {name: props.apiKey?.name ?? ''})}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<If
					when={loading.value}
					else={
						<View class='block space-y-4 py-2'>
							<If
								when={current.value}
								else={
									<Text class='rounded-md border border-dashed border-border p-3 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('developer.budget.none')}
									</Text>
								}
							>
								<View class='block space-y-2 rounded-md border border-border bg-muted/30 p-3' testID='budget-status'>
									<View class='flex items-center justify-between text-sm'>
										<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('developer.budget.spent')}</Text>
										<Text class='shrink min-w-auto font-medium tabular-nums text-foreground'>
											{formatMoney(current.value.spent)}
											{' / '}
											{formatMoney(current.value.amount)}
										</Text>
									</View>
									<View class='block h-1.5 rounded-full bg-muted'>
										<View
											class={cx('block h-1.5 rounded-full', current.value.exhausted ? 'bg-destructive' : 'bg-primary')}
											style={css({width: `${percent.value}%`})}
										/>
									</View>
									<View class='flex items-center justify-between text-xs text-muted-foreground'>
										<Text class='shrink min-w-auto'>
											{store.getTranslation('developer.budget.remaining', {amount: formatMoney(current.value.remaining)})}
										</Text>
										<Text class='shrink min-w-auto'>
											{current.value.resets_at
												? store.getTranslation('developer.budget.resets', {
														date: new Date(current.value.resets_at).toLocaleString(store.base?.language ?? 'en'),
													})
												: store.getTranslation('developer.budget.no_reset')}
										</Text>
									</View>
									<If when={current.value.exhausted}>
										<Text class='text-xs text-destructive' web={{element: 'p'}}>
											{store.getTranslation('developer.budget.exhausted')}
										</Text>
									</If>
								</View>
							</If>
							<View class='block space-y-1.5'>
								<ShadLabel for='budget-amount'>
									<Text class='shrink min-w-auto'>{store.getTranslation('developer.budget.amount')}</Text>
								</ShadLabel>
								<ShadInput
									id='budget-amount'
									modelValue={form.amount}
									onUpdateModelValue={($value: any) => {
										form.amount = $value;
									}}
									type='number'
									min='0'
									step='0.01'
								/>
							</View>
							<View class='grid gap-4 sm:grid-cols-2'>
								<View class='shrink block space-y-1.5'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('developer.budget.interval')}</Text>
									</ShadLabel>
									<ShadSelect
										modelValue={form.interval}
										onUpdateModelValue={($value: any) => {
											form.interval = $value;
										}}
									>
										<ShadSelectTrigger class='w-full'>
											<ShadSelectValue />
										</ShadSelectTrigger>
										<ShadSelectContent>
											<Each of={each(intervals)} key={interval => interval}>
												{interval => (
													<ShadSelectItem value={interval()}>
														<Text>{store.getTranslation(`developer.budget.interval_${interval()}`)}</Text>
													</ShadSelectItem>
												)}
											</Each>
										</ShadSelectContent>
									</ShadSelect>
								</View>
								<View class='shrink block space-y-1.5'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('developer.budget.on_exceed')}</Text>
									</ShadLabel>
									<ShadSelect
										modelValue={form.on_exceed}
										onUpdateModelValue={($value: any) => {
											form.on_exceed = $value;
										}}
									>
										<ShadSelectTrigger class='w-full'>
											<ShadSelectValue />
										</ShadSelectTrigger>
										<ShadSelectContent>
											<ShadSelectItem value='block'>
												<Text>{store.getTranslation('developer.budget.on_exceed_block')}</Text>
											</ShadSelectItem>
											<ShadSelectItem value='warn'>
												<Text>{store.getTranslation('developer.budget.on_exceed_warn')}</Text>
											</ShadSelectItem>
										</ShadSelectContent>
									</ShadSelect>
								</View>
							</View>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('developer.budget.rotation_hint')}
							</Text>
						</View>
					}
				>
					<View class='flex justify-center py-8 text-muted-foreground'>
						<Loader2 class='h-5 w-5 animate-spin' />
					</View>
				</If>
				<ShadDialogFooter class='gap-2'>
					<If when={current.value}>
						<ShadButton class='text-destructive hover:text-destructive' variant='outline' disabled={saving.value} onClick={clear}>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.budget.clear')}</Text>
						</ShadButton>
					</If>
					<ShadButton
						variant='outline'
						onClick={() => {
							emit('update:open', false);
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
					</ShadButton>
					<ShadButton disabled={loading.value || saving.value || !(Number(form.amount) > 0)} onClick={save}>
						<If when={saving.value}>
							<Loader2 class='mr-2 h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
