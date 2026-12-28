import {View, Text} from 'nsh';
import {useEmit, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {ShadButton} from '../../ui';
import {ref, watch} from '../../lib/vue';
import {Plus, Trash2} from '../../lib/icons';
import {ShadInput as Input} from '../../ui';
import {ShadLabel as Label} from '../../ui';
import {useMainStore} from '../../stores';
import type {ComponentProps} from '../../lib/vue';

interface HeaderPair {
	key: string;
	value: string;
}

export default function SettingsHeaderEditor(props: {modelValue: string} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();

	const headers = ref<HeaderPair[]>([]);

	function parseModel(value: string): HeaderPair[] {
		const trimmed = value?.trim();
		if (!trimmed) return [];
		try {
			const parsed = JSON.parse(trimmed);
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				return Object.entries(parsed).map(([key, val]) => ({key, value: String(val ?? '')}));
			}
		} catch {
			return [];
		}
		return [];
	}

	function serialize(pairs: HeaderPair[]): string {
		const obj: Record<string, string> = {};
		for (const pair of pairs) {
			const key = pair.key.trim();
			if (key) obj[key] = pair.value;
		}
		return JSON.stringify(obj);
	}

	function emitChange() {
		emit('update:modelValue', serialize(headers.value));
	}

	function addHeader() {
		headers.value.push({key: '', value: ''});
	}

	function removeHeader(idx: number) {
		headers.value.splice(idx, 1);
		emitChange();
	}

	function updateKey(idx: number, val: string) {
		headers.value[idx].key = val;
		emitChange();
	}

	function updateValue(idx: number, val: string) {
		headers.value[idx].value = val;
		emitChange();
	}

	watch(
		() => props.modelValue,
		newValue => {
			const incoming = serialize(headers.value);
			if (incoming === newValue) return;
			headers.value = parseModel(newValue);
		},
		{immediate: true}
	);

	return (
		<View class={cx('shrink min-w-auto block space-y-2', props.class)}>
			<View class='flex items-center justify-between'>
				<Label class='text-xs text-muted-foreground'>
					<Text>{store.getTranslation('mcp.headers')}</Text>
				</Label>
				<ShadButton class='h-7 gap-1 text-xs' variant='ghost' size='sm' type='button' onClick={addHeader}>
					<Plus class='h-3 w-3' />
					<Text class='shrink min-w-auto'>{store.getTranslation('mcp.headers_add')}</Text>
				</ShadButton>
			</View>
			<If
				when={headers.value.length === 0}
				else={
					<View class='block space-y-2'>
						<Each of={each(headers.value)} key={(header, idx) => idx}>
							{(header, idx) => (
								<View class='flex items-center gap-2'>
									<Input
										class='flex-1 font-mono text-xs'
										modelValue={header().key}
										placeholder={store.getTranslation('mcp.headers_name')}
										onUpdateModelValue={(val: string) => updateKey(idx(), val)}
									/>
									<Input
										class='flex-1 font-mono text-xs'
										modelValue={header().value}
										placeholder={store.getTranslation('mcp.headers_value')}
										onUpdateModelValue={(val: string) => updateValue(idx(), val)}
									/>
									<ShadButton
										class='h-8 w-8 shrink-0 text-destructive hover:text-destructive'
										variant='ghost'
										size='icon'
										type='button'
										accessibilityHint={store.getTranslation('mcp.headers_remove')}
										onClick={() => {
											removeHeader(idx());
										}}
									>
										<Trash2 class='h-3.5 w-3.5' />
									</ShadButton>
								</View>
							)}
						</Each>
					</View>
				}
			>
				<Text class='rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground'>{store.getTranslation('mcp.headers_empty')}</Text>
			</If>
		</View>
	);
}
