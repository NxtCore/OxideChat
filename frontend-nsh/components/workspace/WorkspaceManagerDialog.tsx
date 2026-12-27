import {View, Text, Scroll} from 'nsh';
import {useEmit, each, css, onKeys} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadInput,
	ShadButton,
	ShadBadge,
	ShadFormField,
	ShadLabel,
} from '../../ui';
import {ref} from '../../lib/vue';
import {Check, X, Star, Pencil, Trash2, Ban, Plus} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import DeleteWorkspaceDialog from './DeleteWorkspaceDialog';
import type {Workspace} from '../../../frontend/types/chat';
import type {ComponentProps} from '../../lib/vue';

export default function WorkspaceManagerDialog(props: {open: boolean} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const workspaceStore = useWorkspaceStore();

	const COLORS = [
		{hex: '#ef4444', name: 'Red'},
		{hex: '#f97316', name: 'Orange'},
		{hex: '#eab308', name: 'Yellow'},
		{hex: '#22c55e', name: 'Green'},
		{hex: '#14b8a6', name: 'Teal'},
		{hex: '#3b82f6', name: 'Blue'},
		{hex: '#8b5cf6', name: 'Violet'},
		{hex: '#ec4899', name: 'Pink'},
	];

	const newName = ref('');
	const newColor = ref<string | null>(null);
	const creating = ref(false);

	const editingId = ref<string | null>(null);
	const editingName = ref('');
	const editingColor = ref<string | null>(null);

	const showDelete = ref(false);
	const deleteTarget = ref<Workspace | null>(null);

	async function create() {
		if (!newName.value.trim()) return;
		creating.value = true;
		const created = await workspaceStore.createWorkspace({name: newName.value.trim(), color: newColor.value ?? undefined});
		creating.value = false;
		if (created) {
			newName.value = '';
			newColor.value = null;
		}
	}

	function startRename(ws: Workspace) {
		editingId.value = ws.id;
		editingName.value = ws.name;
		editingColor.value = ws.color;
	}

	function cancelRename() {
		editingId.value = null;
	}

	async function saveRename(ws: Workspace) {
		const name = editingName.value.trim();
		if (!name) return;
		await workspaceStore.updateWorkspace(ws.id, {name, color: editingColor.value});
		editingId.value = null;
	}

	async function setDefault(ws: Workspace) {
		await workspaceStore.updateWorkspace(ws.id, {is_default: true});
		await workspaceStore.fetchWorkspaces();
	}

	function requestDelete(ws: Workspace) {
		deleteTarget.value = ws;
		emit('update:open', false);
		showDelete.value = true;
	}

	return (
		<>
			<ShadDialog
				open={props.open}
				onUpdateOpen={($event: any) => {
					emit('update:open', $event);
				}}
			>
				<ShadDialogContent class='sm:max-w-[540px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('workspace.manage_title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('workspace.manage_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='block space-y-4'>
						<If
							when={workspaceStore.workspaces.length === 0}
							else={
								<Scroll keyboardShouldPersistTaps='handled' class={cx('max-h-[40vh]')} contentClass='block space-y-2 pr-1'>
									<Each of={each(workspaceStore.workspaces)} key={ws => ws.id}>
										{ws => (
											<View class='block rounded-md border border-border p-2'>
												<View class='flex items-center gap-2'>
													<View
														class='block h-3 w-3 shrink-0 rounded-full border border-border'
														accessibilityElementsHidden
														style={css({backgroundColor: ws().color || 'var(--muted)'})}
													/>
													<If
														when={editingId.value === ws().id}
														else={
															<>
																<Text class='shrink truncate text-sm font-medium text-foreground'>{ws().name}</Text>
																<If when={ws().is_default}>
																	<ShadBadge class='text-xs' variant='secondary'>
																		<Text class='shrink min-w-auto'>{store.getTranslation('workspace.default_badge')}</Text>
																	</ShadBadge>
																</If>
																<Text class='shrink min-w-auto ml-auto text-xs text-muted-foreground'>
																	{store.getTranslation('workspace.chat_count', {count: ws().chat_count})}
																</Text>
																<If when={!ws().is_default}>
																	<ShadButton
																		class='h-8 w-8'
																		size='icon'
																		variant='ghost'
																		accessibilityHint={store.getTranslation('workspace.set_default')}
																		accessibilityLabel={`${store.getTranslation('workspace.set_default')}: ${ws().name}`}
																		onClick={() => {
																			setDefault(ws());
																		}}
																	>
																		<Star class='h-4 w-4' accessibilityElementsHidden />
																	</ShadButton>
																</If>
																<ShadButton
																	class='h-8 w-8'
																	size='icon'
																	variant='ghost'
																	accessibilityHint={store.getTranslation('workspace.rename')}
																	accessibilityLabel={`${store.getTranslation('workspace.rename')}: ${ws().name}`}
																	onClick={() => {
																		startRename(ws());
																	}}
																>
																	<Pencil class='h-4 w-4' accessibilityElementsHidden />
																</ShadButton>
																<If when={!ws().is_default}>
																	<ShadButton
																		class='h-8 w-8 text-destructive'
																		size='icon'
																		variant='ghost'
																		accessibilityHint={store.getTranslation('workspace.delete')}
																		accessibilityLabel={`${store.getTranslation('workspace.delete')}: ${ws().name}`}
																		onClick={() => {
																			requestDelete(ws());
																		}}
																	>
																		<Trash2 class='h-4 w-4' accessibilityElementsHidden />
																	</ShadButton>
																</If>
															</>
														}
													>
														<ShadInput
															class='h-8 flex-1'
															modelValue={editingName.value}
															onUpdateModelValue={($value: any) => {
																editingName.value = $value;
															}}
															accessibilityLabel={store.getTranslation('workspace.rename')}
															onKeyup={onKeys('enter', () => {
																saveRename(ws());
															})}
														/>
														<ShadButton
															class='h-8 w-8'
															size='icon'
															variant='ghost'
															accessibilityLabel={store.getTranslation('common.save')}
															onClick={() => {
																saveRename(ws());
															}}
														>
															<Check class='h-4 w-4' accessibilityElementsHidden />
														</ShadButton>
														<ShadButton
															class='h-8 w-8'
															size='icon'
															variant='ghost'
															accessibilityLabel={store.getTranslation('common.cancel')}
															onClick={cancelRename}
														>
															<X class='h-4 w-4' accessibilityElementsHidden />
														</ShadButton>
													</If>
												</View>
												<If when={editingId.value === ws().id}>
													<View class='mt-2 flex items-center gap-1 pl-5'>
														<HtmlButton
															class={cx(
																'border-border shrink flex h-6 w-6 items-center justify-center rounded-full border-2 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
																!editingColor.value ? 'border-foreground' : 'border-transparent'
															)}
															type='button'
															accessibilityHint={store.getTranslation('workspace.color_none')}
															accessibilityLabel={store.getTranslation('workspace.color_none')}
															onClick={() => {
																editingColor.value = null;
															}}
															accessibilityState={{pressed: !editingColor.value}}
														>
															<Ban class='h-3 w-3' accessibilityElementsHidden />
														</HtmlButton>
														<Each of={each(COLORS)} key={c => c.hex}>
															{c => (
																<HtmlButton
																	class={cx(
																		'border-border shrink h-6 w-6 rounded-full border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
																		editingColor.value === c().hex ? 'border-foreground' : 'border-transparent'
																	)}
																	type='button'
																	accessibilityLabel={c().name}
																	onClick={() => {
																		editingColor.value = c().hex;
																	}}
																	accessibilityState={{pressed: editingColor.value === c().hex}}
																	style={css({backgroundColor: c().hex})}
																/>
															)}
														</Each>
													</View>
												</If>
											</View>
										)}
									</Each>
								</Scroll>
							}
						>
							<Text class='py-6 text-center text-sm text-muted-foreground'>{store.getTranslation('workspace.empty')}</Text>
						</If>
						<View class='block space-y-2 border-t border-border pt-3'>
							<ShadFormField>
								<ShadLabel class='text-sm text-foreground'>
									<Text class='shrink min-w-auto'>{store.getTranslation('workspace.create')}</Text>
								</ShadLabel>
								<View class='flex items-center gap-2'>
									<ShadInput
										class='h-9'
										modelValue={newName.value}
										onUpdateModelValue={($value: any) => {
											newName.value = $value;
										}}
										placeholder={store.getTranslation('workspace.name_placeholder')}
										onKeyup={onKeys('enter', create)}
									/>
									<ShadButton disabled={!newName.value.trim() || creating.value} onClick={create}>
										<Plus class='h-4 w-4' accessibilityElementsHidden />
										<Text class='shrink min-w-auto'>{store.getTranslation('workspace.create')}</Text>
									</ShadButton>
								</View>
							</ShadFormField>
							<View class='flex items-center gap-1'>
								<Text class='shrink min-w-auto mr-1 text-xs text-muted-foreground'>{store.getTranslation('workspace.color')}</Text>
								<HtmlButton
									class={cx(
										'border-border shrink flex h-6 w-6 items-center justify-center rounded-full border-2 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
										!newColor.value ? 'border-foreground' : 'border-transparent'
									)}
									type='button'
									accessibilityHint={store.getTranslation('workspace.color_none')}
									accessibilityLabel={store.getTranslation('workspace.color_none')}
									onClick={() => {
										newColor.value = null;
									}}
									accessibilityState={{pressed: !newColor.value}}
								>
									<Ban class='h-3 w-3' accessibilityElementsHidden />
								</HtmlButton>
								<Each of={each(COLORS)} key={c => c.hex}>
									{c => (
										<HtmlButton
											class={cx(
												'border-border shrink h-6 w-6 rounded-full border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
												newColor.value === c().hex ? 'border-foreground' : 'border-transparent'
											)}
											type='button'
											accessibilityLabel={c().name}
											onClick={() => {
												newColor.value = c().hex;
											}}
											accessibilityState={{pressed: newColor.value === c().hex}}
											style={css({backgroundColor: c().hex})}
										/>
									)}
								</Each>
							</View>
						</View>
					</View>
				</ShadDialogContent>
			</ShadDialog>
			<DeleteWorkspaceDialog
				open={showDelete.value}
				onUpdateOpen={($value: any) => {
					showDelete.value = $value;
				}}
				workspace={deleteTarget.value}
			/>
		</>
	);
}
