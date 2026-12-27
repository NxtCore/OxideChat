import {View, Text} from 'nsh';
import {useEmit, each} from '../../lib/vue';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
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
import type {DeveloperKey, DeveloperKeyRotation} from '../../../frontend/types/developer';
import {ref, watch} from '../../lib/vue';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperRotateKeyDialog(props: {open: boolean; apiKey: DeveloperKey | null} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const developer = useDeveloperStore();
	const saving = ref(false);
	const overlap = ref('86400');

	const options = [
		{value: '0', label: 'developer.rotate.overlap_none'},
		{value: '3600', label: 'developer.rotate.overlap_hour'},
		{value: '86400', label: 'developer.rotate.overlap_day'},
		{value: '604800', label: 'developer.rotate.overlap_week'},
	];

	watch(
		() => props.open,
		value => {
			if (value) overlap.value = '86400';
		}
	);

	async function submit() {
		if (!props.apiKey) return;
		saving.value = true;
		try {
			const rotation = await developer.rotateKey(props.apiKey.id, Number(overlap.value));
			emit('update:open', false);
			emit('rotated', rotation);
		} catch (e: any) {
			store.toast(store.getTranslation('developer.rotate.error'), {type: 'error', description: errorMessage(e, '')});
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
			<ShadDialogContent class='sm:max-w-[440px]'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('developer.rotate.title')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('developer.rotate.description', {name: props.apiKey?.name ?? ''})}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<View class='block space-y-1.5 py-2'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.rotate.overlap')}</Text>
					</ShadLabel>
					<ShadSelect
						modelValue={overlap.value}
						onUpdateModelValue={($value: any) => {
							overlap.value = $value;
						}}
					>
						<ShadSelectTrigger class='w-full'>
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<Each of={each(options)} key={option => option.value}>
								{option => (
									<ShadSelectItem value={option().value}>
										<Text>{store.getTranslation(option().label)}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('developer.rotate.overlap_hint')}
					</Text>
				</View>
				<ShadDialogFooter>
					<ShadButton
						variant='outline'
						onClick={() => {
							emit('update:open', false);
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
					</ShadButton>
					<ShadButton disabled={saving.value} onClick={submit}>
						<If when={saving.value}>
							<Loader2 class='h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.rotate.submit')}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
