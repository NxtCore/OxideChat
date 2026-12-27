import {View, Text} from 'nsh';
import {useEmit, each, Dynamic} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadFormField,
	ShadLabel,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadDialogFooter,
	ShadButton,
} from '../../ui';
import {ref, computed, watch} from '../../lib/vue';
import {ArrowRightLeft, Archive, Trash2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import type {Workspace, WorkspaceDeleteAction} from '../../../frontend/types/chat';
import type {ComponentProps} from '../../lib/vue';

export default function WorkspaceDeleteWorkspaceDialog(props: {open: boolean; workspace: Workspace | null} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const workspaceStore = useWorkspaceStore();

	const action = ref<WorkspaceDeleteAction>('archive');
	const targetId = ref<string | undefined>(undefined);
	const submitting = ref(false);

	const moveTargets = computed(() => workspaceStore.workspaces.filter(w => w.id !== props.workspace?.id));

	const options = computed(() => [
		{value: 'move' as const, label: store.getTranslation('workspace.delete_action_move'), icon: ArrowRightLeft},
		{value: 'archive' as const, label: store.getTranslation('workspace.delete_action_archive'), icon: Archive},
		{value: 'delete' as const, label: store.getTranslation('workspace.delete_action_delete'), icon: Trash2},
	]);

	watch(
		() => props.open,
		isOpen => {
			if (isOpen) {
				action.value = 'archive';
				const preferred =
					workspaceStore.defaultWorkspace && workspaceStore.defaultWorkspace.id !== props.workspace?.id
						? workspaceStore.defaultWorkspace
						: moveTargets.value[0];
				targetId.value = preferred?.id;
			}
		}
	);

	async function confirm() {
		if (!props.workspace) return;
		submitting.value = true;
		const ok = await workspaceStore.deleteWorkspace(props.workspace.id, {
			action: action.value,
			target_workspace_id: action.value === 'move' ? targetId.value : undefined,
		});
		submitting.value = false;
		if (ok) emit('update:open', false);
	}

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='sm:max-w-[460px]'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('workspace.delete_title')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('workspace.delete_description', {name: props.workspace?.name || ''})}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<View class='block space-y-2 py-2'>
					<View class='block space-y-2' role='radiogroup' accessibilityLabel={store.getTranslation('workspace.delete_title')}>
						<Each of={each(options.value)} key={opt => opt.value}>
							{opt => (
								<HtmlButton
									class={cx(
										'border-border flex w-full items-start gap-3 rounded-md border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
										action.value === opt().value ? 'border-primary bg-accent' : 'border-border hover:bg-accent/50'
									)}
									type='button'
									role='radio'
									onClick={() => {
										action.value = opt().value;
									}}
									accessibilityState={{checked: action.value === opt().value}}
								>
									<Dynamic
										class={cx('mt-0.5 h-4 w-4 shrink-0', opt().value === 'delete' ? 'text-destructive' : 'text-muted-foreground')}
										is={opt().icon}
										accessibilityElementsHidden
									/>
									<Text class={cx('shrink min-w-auto text-sm', opt().value === 'delete' ? 'text-destructive' : 'text-foreground')}>{opt().label}</Text>
								</HtmlButton>
							)}
						</Each>
					</View>
					<If when={action.value === 'move'}>
						<View class='block pt-1'>
							<ShadFormField>
								<ShadLabel class='mb-1 text-xs text-muted-foreground'>
									<Text class='shrink min-w-auto'>{store.getTranslation('workspace.delete_move_target')}</Text>
								</ShadLabel>
								<ShadSelect
									modelValue={targetId.value}
									onUpdateModelValue={($value: any) => {
										targetId.value = $value;
									}}
								>
									<ShadSelectTrigger class='h-9'>
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<Each of={each(moveTargets.value)} key={ws => ws.id}>
											{ws => (
												<ShadSelectItem value={ws().id}>
													<Text>{ws().name}</Text>
												</ShadSelectItem>
											)}
										</Each>
									</ShadSelectContent>
								</ShadSelect>
							</ShadFormField>
						</View>
					</If>
				</View>
				<ShadDialogFooter>
					<ShadButton
						variant='ghost'
						onClick={() => {
							emit('update:open', false);
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('workspace.cancel')}</Text>
					</ShadButton>
					<ShadButton
						variant={action.value === 'delete' ? 'destructive' : 'default'}
						disabled={submitting.value || (action.value === 'move' && !targetId.value)}
						onClick={confirm}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('workspace.confirm')}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
