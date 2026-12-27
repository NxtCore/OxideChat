import {View, Text, Scroll} from 'nsh';
import {cx} from '../../lib/utils';
import {useEmit, renderSlot, each} from '../../lib/vue';
import {ShadLabel, ShadTextarea, ShadSeparator, ShadButton, ShadInput, ShadSheetClose} from '../../ui';
import {Loader2, Plus, X} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useModelStore} from '../../stores/modelStore';
import type {ChatSampling} from '../../../frontend/types/chat';
import ParamCard from '../settings/models/ParamCard';
import {computed, ref, reactive} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

type NumericKey = 'temperature' | 'top_p' | 'max_tokens' | 'frequency_penalty' | 'presence_penalty' | 'seed';

type SliderParam = {key: Exclude<NumericKey, 'seed'>; def: number; min: number; max: number; step: number; show: (v: number) => string; labels: string[]};

export default function ChatChatParameters(props: ComponentProps) {
	const store = useMainStore();
	const chatStore = useChatStore();
	const modelStore = useModelStore();

	const preset = computed(() => modelStore.selectedModel?.preset ?? null);
	const presetName = computed(() => preset.value?.name ?? '');

	function presetValue(key: NumericKey): number | null {
		const value = preset.value?.sampling[key];
		return typeof value === 'number' ? value : null;
	}

	const presetDefaults = computed(() => {
		const parts = numericKeys.filter(key => presetValue(key) !== null).map(key => `${editor(key)} ${presetValue(key)}`);
		return parts.length > 0 ? parts.join(', ') : null;
	});

	const t = (key: string) => store.getTranslation(`chat.sampling.${key}`);
	const editor = (key: string) => store.getTranslation(`settings.models.editor.${key}`);

	const fixed = (v: number) => v.toFixed(2);
	const signed = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
	const penalty = {min: -2, max: 2, step: 0.01, show: signed, labels: ['-2', '0', '+2']};

	const sliders: SliderParam[] = [
		{key: 'temperature', def: 0.7, min: 0, max: 2, step: 0.01, show: fixed, labels: ['0', '2']},
		{key: 'top_p', def: 1, min: 0, max: 1, step: 0.01, show: fixed, labels: ['0', '1']},
		{key: 'max_tokens', def: 4096, min: 256, max: 128000, step: 256, show: v => v.toLocaleString(), labels: ['256', '128 000']},
		{key: 'frequency_penalty', def: 0, ...penalty},
		{key: 'presence_penalty', def: 0, ...penalty},
	];

	const numericKeys: NumericKey[] = ['temperature', 'top_p', 'max_tokens', 'frequency_penalty', 'presence_penalty', 'seed'];

	const emit = useEmit(props);
	const current = chatStore.currentSampling;
	const systemPrompt = ref(current.system_prompt ?? '');
	const saving = ref(false);
	const form = reactive<Record<NumericKey, number | null>>({
		temperature: null,
		top_p: null,
		max_tokens: null,
		frequency_penalty: null,
		presence_penalty: null,
		seed: null,
	});
	const customFields = ref(Object.entries(current.custom ?? {}).map(([key, value]) => ({key, value: JSON.stringify(value)})));

	for (const key of numericKeys) form[key] = current[key] ?? null;

	function resetSampling() {
		for (const key of numericKeys) form[key] = null;
		customFields.value = [];
	}

	function toggle(key: NumericKey, def: number) {
		form[key] = form[key] !== null ? null : def;
	}

	function parseValue(raw: string): unknown {
		try {
			return JSON.parse(raw);
		} catch {
			return raw;
		}
	}

	function buildSampling(): ChatSampling {
		const sampling: ChatSampling = {};
		if (systemPrompt.value.trim()) sampling.system_prompt = systemPrompt.value.trim();
		for (const key of numericKeys) {
			const value = form[key];
			if (typeof value === 'number' && Number.isFinite(value)) sampling[key] = value;
		}
		const custom: Record<string, unknown> = {};
		for (const field of customFields.value) {
			const key = field.key.trim();
			if (key) custom[key] = parseValue(field.value.trim());
		}
		if (Object.keys(custom).length > 0) sampling.custom = custom;
		return sampling;
	}

	async function save() {
		saving.value = true;
		try {
			await chatStore.saveSampling(buildSampling());
			emit('saved');
			store.toast(t('saved'), {type: 'success'});
		} catch (e: any) {
			store.toast(e?.data?.errors?.[0]?.message || t('save_failed'), {type: 'error'});
		} finally {
			saving.value = false;
		}
	}

	return (
		<View class='shrink min-w-auto flex min-h-0 flex-1 flex-col' testID='sampling-panel'>
			<Scroll keyboardShouldPersistTaps='handled' class='min-h-0 flex-1 overscroll-contain' contentClass='block space-y-4 p-4'>
				<View class='block space-y-2'>
					<ShadLabel for='chat-system-prompt'>
						<Text class='shrink min-w-auto'>{store.getTranslation('chat.composer.system_prompt')}</Text>
					</ShadLabel>
					<ShadTextarea
						class='min-h-28 max-h-56 resize-y'
						id='chat-system-prompt'
						modelValue={systemPrompt.value}
						onUpdateModelValue={($value: any) => {
							systemPrompt.value = $value;
						}}
						testID='chat-system-prompt'
						placeholder={store.getTranslation('chat.composer.system_prompt_placeholder')}
						aria-describedby='chat-system-prompt-hint'
						maxlength='50000'
					/>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('chat.composer.system_prompt_hint')}
					</Text>
				</View>
				{renderSlot(props.children)}
				<ShadSeparator />
				<View class='block'>
					<View class='flex items-center justify-between gap-2'>
						<Text class='shrink min-w-auto text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{t('title')}
						</Text>
						<ShadButton
							class='text-xs text-muted-foreground'
							variant='ghost'
							size='sm'
							testID='sampling-reset'
							disabled={saving.value}
							onClick={resetSampling}
						>
							<Text class='shrink min-w-auto'>{presetDefaults.value ? store.getTranslation('presets.sampling.reset') : t('reset')}</Text>
						</ShadButton>
					</View>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{t('description')}
					</Text>
					<If when={presetDefaults.value}>
						<Text class='mt-2 rounded-md bg-primary/10 px-2 py-1.5 text-xs text-primary' testID='sampling-preset-defaults' web={{element: 'p'}}>
							{store.getTranslation('presets.sampling.defaults', {preset: presetName.value, values: presetDefaults.value})}
						</Text>
					</If>
				</View>
				<View class='block space-y-3'>
					<Each of={each(sliders)} key={p => p.key}>
						{p => (
							<ParamCard
								modelValue={form[p().key]}
								onUpdateModelValue={($value: any) => {
									form[p().key] = $value;
								}}
								testID={`sampling-param-${p().key}`}
								label={editor(p().key)}
								tooltip={editor(`${p().key}_tooltip`)}
								enabled={form[p().key] !== null}
								display={form[p().key] === null ? undefined : p().show(form[p().key] as number)}
								min={p().min}
								max={p().max}
								step={p().step}
								labels={p().labels}
								onToggle={() => {
									toggle(p().key, presetValue(p().key) ?? p().def);
								}}
							/>
						)}
					</Each>
					<ParamCard
						testID='sampling-param-seed'
						label={editor('seed')}
						tooltip={editor('seed_tooltip')}
						enabled={form.seed !== null}
						onToggle={() => {
							toggle('seed', presetValue('seed') ?? 42);
						}}
					>
						<ShadInput
							class='h-8 text-xs font-mono'
							modelValue={form.seed}
							onUpdateModelValue={($value: any) => {
								form.seed = $value === '' ? '' : Number($value);
							}}
							type='number'
							step='1'
							placeholder={editor('seed_placeholder')}
						/>
					</ParamCard>
				</View>
				<View class='block space-y-2'>
					<View class='block'>
						<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
							{t('custom')}
						</Text>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{t('custom_description')}
						</Text>
					</View>
					<Each of={each(customFields.value)} key={(field, idx) => idx}>
						{(field, idx) => (
							<View class='flex gap-1.5' testID='sampling-custom-field'>
								<ShadInput
									class='h-8 text-xs font-mono w-2/5'
									modelValue={field().key}
									onUpdateModelValue={($value: any) => {
										field().key = $value;
									}}
									placeholder={t('custom_key')}
									testID='sampling-custom-key'
								/>
								<ShadInput
									class='h-8 text-xs font-mono flex-1'
									modelValue={field().value}
									onUpdateModelValue={($value: any) => {
										field().value = $value;
									}}
									placeholder={t('custom_value')}
									testID='sampling-custom-value'
								/>
								<ShadButton
									class={cx('h-8 w-8 flex-shrink-0')}
									variant='ghost'
									size='icon'
									accessibilityLabel={t('remove_custom')}
									onClick={() => {
										customFields.value.splice(idx(), 1);
									}}
								>
									<X class='h-3.5 w-3.5' />
								</ShadButton>
							</View>
						)}
					</Each>
					<ShadButton
						class='h-8 w-full text-xs'
						variant='outline'
						size='sm'
						testID='sampling-add-custom'
						onClick={() => {
							customFields.value.push({key: '', value: ''});
						}}
					>
						<Plus class='h-3.5 w-3.5' />
						<Text class='shrink min-w-auto'>{t('add_custom')}</Text>
					</ShadButton>
				</View>
			</Scroll>
			<View class='border-border flex shrink-0 justify-end gap-2 border-t p-4'>
				<ShadSheetClose asChild>
					<Text>
						<ShadButton variant='ghost' size='sm' disabled={saving.value}>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
					</Text>
				</ShadSheetClose>
				<ShadButton size='sm' testID='sampling-save' disabled={saving.value} onClick={save}>
					<If when={saving.value}>
						<Loader2 class='h-3.5 w-3.5 animate-spin' />
					</If>
					<Text class='shrink min-w-auto'>{t('save')}</Text>
				</ShadButton>
			</View>
		</View>
	);
}
