import {View, Text} from 'nsh';
import {document} from '../../lib/browser';
import {realPage} from '../../lib/page-parts';
import {useEmit, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadInput,
	ShadCheckbox,
	ShadDialogFooter,
	ShadButton,
} from '../../ui';
import {Loader2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useDeveloperStore} from '../../stores/developerStore';
import {KEY_SCOPES, type DeveloperKeyWithToken} from '../../../legacy/types/developer';
import {ref, computed, reactive, watch} from '../../lib/vue';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperCreateKeyDialog(props: {open: boolean; serviceAccount?: boolean} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const developer = useDeveloperStore();
	const saving = ref(false);
	const validExpiry = ref(true);

	const teams = computed<{id: string; name: string; models?: string[]}[]>(() => (props.serviceAccount ? developer.managedTeams : developer.teams));

	function emptyForm() {
		return {
			name: '',
			team_id: (props.serviceAccount ? teams.value[0]?.id : developer.teams.find(team => team.is_default)?.id) ?? teams.value[0]?.id ?? '',
			scopes: [...KEY_SCOPES] as string[],
			expires_at: '',
			max_concurrent_requests: '' as string | number,
		};
	}

	const form = reactive(emptyForm());

	watch(
		() => props.open,
		value => {
			if (value) {
				Object.assign(form, emptyForm());
				validExpiry.value = true;
			}
		}
	);

	const canSubmit = computed(() => !saving.value && validExpiry.value && form.name.trim().length > 0 && form.team_id !== '' && form.scopes.length > 0);

	function toggleScope(scope: string, checked: boolean) {
		form.scopes = checked ? [...form.scopes, scope] : form.scopes.filter(existing => existing !== scope);
	}

	function validateExpiry() {
		if (!realPage) return;
		const field = document.getElementById('key-expiry');
		validExpiry.value = !!field?.validity.valid;
		if (validExpiry.value && field) form.expires_at = field.value;
	}

	async function submit() {
		validateExpiry();
		if (!canSubmit.value) return;
		saving.value = true;
		try {
			const concurrency = Number(form.max_concurrent_requests);
			const created = await developer.createKey({
				name: form.name.trim(),
				team_id: form.team_id,
				scopes: form.scopes,
				expires_at: form.expires_at ? new Date(form.expires_at).toISOString() : null,
				max_concurrent_requests: concurrency > 0 ? concurrency : null,
				...(props.serviceAccount ? {service_account: true} : {}),
			});
			emit('update:open', false);
			emit('created', created);
		} catch (e: any) {
			store.toast(store.getTranslation('developer.create.error'), {type: 'error', description: errorMessage(e, '')});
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
			<ShadDialogContent class='max-h-[90dvh] overflow-y-auto sm:max-w-[520px]'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation(props.serviceAccount ? 'developer.service.create_title' : 'developer.create.title')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation(props.serviceAccount ? 'developer.service.create_description' : 'developer.create.description')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<View class='block space-y-4 py-2'>
					<View class='block space-y-1.5'>
						<ShadLabel for='key-name'>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.create.name')}</Text>
						</ShadLabel>
						<ShadInput
							id='key-name'
							testID='key-name'
							modelValue={form.name}
							onUpdateModelValue={($value: any) => {
								form.name = $value;
							}}
							maxlength='100'
							placeholder={store.getTranslation('developer.create.name_placeholder')}
						/>
					</View>
					<View class='block space-y-1.5'>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.create.team')}</Text>
						</ShadLabel>
						<If
							when={!teams.value.length}
							else={
								<View class='block space-y-2'>
									<Each of={each(teams.value)} key={team => team.id}>
										{team => (
											<HtmlButton
												class={cx(
													'border-border w-full rounded-md border p-3 text-left transition-colors',
													form.team_id === team().id ? 'border-primary bg-accent' : 'border-border hover:bg-accent/50'
												)}
												type='button'
												onClick={() => {
													form.team_id = team().id;
												}}
											>
												<View class='flex items-center justify-between gap-2'>
													<Text class='shrink min-w-auto font-medium text-foreground'>{team().name}</Text>
													<If when={team().models}>
														<Text class='shrink min-w-auto text-xs text-muted-foreground'>
															{store.getTranslation('developer.models_count', {count: team().models.length})}
														</Text>
													</If>
												</View>
												<If when={team().models && !team().models.length}>
													<Text class='mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
														{store.getTranslation('developer.no_models')}
													</Text>
												</If>
											</HtmlButton>
										)}
									</Each>
								</View>
							}
						>
							<Text class='rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('developer.create.no_teams')}
							</Text>
						</If>
					</View>
					<View class='block space-y-2'>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.create.scopes')}</Text>
						</ShadLabel>
						<Each of={each(KEY_SCOPES)} key={scope => scope}>
							{scope => (
								<View class='flex items-start gap-3'>
									<ShadCheckbox
										class='mt-0.5'
										id={`scope-${scope()}`}
										modelValue={form.scopes.includes(scope())}
										onUpdateModelValue={($event: any) => {
											toggleScope(scope(), $event === true);
										}}
									/>
									<ShadLabel class='cursor-pointer flex-col items-start gap-0.5 leading-snug' for={`scope-${scope()}`}>
										<Text class='shrink min-w-auto font-mono text-sm'>{scope()}</Text>
										<Text class='shrink min-w-auto text-xs font-normal text-muted-foreground'>
											{store.getTranslation(`developer.scope.${scope()}`)}
										</Text>
									</ShadLabel>
								</View>
							)}
						</Each>
					</View>
					<View class='grid gap-4 sm:grid-cols-2'>
						<View class='shrink block space-y-1.5'>
							<ShadLabel for='key-expiry'>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.create.expiry')}</Text>
							</ShadLabel>
							<ShadInput
								id='key-expiry'
								testID='key-expiry'
								onInput={validateExpiry}
								onBlur={validateExpiry}
								onKeyup={validateExpiry}
								aria-invalid={!validExpiry.value}
								onValidityChange={(valid: boolean) => {
									validExpiry.value = valid;
								}}
								modelValue={form.expires_at}
								onUpdateModelValue={($value: any) => {
									form.expires_at = $value;
								}}
								type='datetime-local'
							/>
							<Text class={cx('text-xs', validExpiry.value ? 'text-muted-foreground' : 'text-destructive')} web={{element: 'p'}}>
								{store.getTranslation(validExpiry.value ? 'developer.create.expiry_hint' : 'common.invalid_date')}
							</Text>
						</View>
						<View class='shrink block space-y-1.5'>
							<ShadLabel for='key-concurrency'>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.create.concurrency')}</Text>
							</ShadLabel>
							<ShadInput
								id='key-concurrency'
								modelValue={form.max_concurrent_requests}
								onUpdateModelValue={($value: any) => {
									form.max_concurrent_requests = $value;
								}}
								type='number'
								min='1'
							/>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('developer.create.concurrency_hint')}
							</Text>
						</View>
					</View>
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
					<ShadButton disabled={!canSubmit.value} onClick={submit}>
						<If when={saving.value}>
							<Loader2 class='h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.create.submit')}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
