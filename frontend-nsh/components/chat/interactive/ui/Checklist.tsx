import {View, Text} from 'nsh';
import {unref, css, each} from '../../../../lib/vue';
import {cx} from '../../../../lib/utils';
import {HtmlLabel} from '../../../../ui/html';
import {ShadCheckbox} from '../../../../ui';
import {useMainStore} from '../../../../stores';
import {asString, autoStateKey, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

interface ChecklistItem {
	id: string;
	label: string;
	description?: string;
}

export default function ChatInteractiveUiChecklist(props: {node: UiElementNode; path: string} & ComponentProps) {
	const store = useMainStore();
	const {host, str, array, bindKey} = useInteractiveUiNode(() => props.node);

	const stateKey = computed(() => bindKey.value || autoStateKey('checklist', props.path));

	const items = computed<ChecklistItem[]>(() =>
		array('items')
			.map((item, idx) => {
				if (typeof item === 'string' || typeof item === 'number') {
					const label = String(item);
					return label ? {id: `item-${idx}`, label} : null;
				}
				if (item && typeof item === 'object' && !Array.isArray(item)) {
					const rec = item as Record<string, unknown>;
					const id = asString(rec.id, `item-${idx}`);
					const label = asString(rec.label) || asString(rec.title) || id;
					const description = asString(rec.description) || undefined;
					return label ? (description ? {id, label, description} : {id, label}) : null;
				}
				return null;
			})
			.filter((item): item is ChecklistItem => item !== null)
	);

	const rawSaved = computed(() => (Object.hasOwn(host.state.value, stateKey.value) ? host.state.value[stateKey.value] : undefined));

	const checkedSet = computed<Set<string>>(() => {
		const saved = rawSaved.value;
		if (Array.isArray(saved)) return new Set(saved.map(v => asString(v)).filter(Boolean));
		if (saved && typeof saved === 'object') {
			return new Set(
				Object.entries(saved as Record<string, unknown>)
					.filter(([, v]) => Boolean(v))
					.map(([k]) => k)
			);
		}
		return new Set();
	});

	const doneCount = computed(() => items.value.filter(item => checkedSet.value.has(item.id)).length);
	const progressPct = computed(() => (items.value.length > 0 ? Math.round((doneCount.value / items.value.length) * 100) : 0));

	function isChecked(id: string): boolean {
		return checkedSet.value.has(id);
	}

	function setChecked(id: string, checked: boolean) {
		const saved = rawSaved.value;
		if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
			const next: Record<string, boolean> = {};
			for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
				next[k] = Boolean(v);
			}
			next[id] = checked;
			host.updateState({[stateKey.value]: next}, true);
			return;
		}
		const next = new Set(checkedSet.value);
		if (checked) next.add(id);
		else next.delete(id);
		host.updateState({[stateKey.value]: [...next]}, true);
	}

	return (
		<View
			class='shrink min-w-auto block space-y-3 rounded-lg border border-border bg-card p-3.5'
			testID={unref(bindKey) ? `interactive-checklist-${unref(bindKey)}` : 'interactive-checklist'}
		>
			<If when={str('title') || items.value.length > 0}>
				<View class='block space-y-2'>
					<View class='flex items-center justify-between gap-2'>
						<If when={str('title')}>
							<Text class='shrink truncate text-sm font-semibold text-foreground' web={{element: 'p'}}>
								{str('title')}
							</Text>
						</If>
						<Text class='min-w-auto ml-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground'>
							{store.getTranslation('chat.interactive_ui.checklist_progress', {done: doneCount.value, total: items.value.length})}
						</Text>
					</View>
					<View class='block h-1.5 w-full overflow-hidden rounded-full bg-muted'>
						<View class='block h-full rounded-full bg-primary transition-all duration-200' style={css({width: `${progressPct.value}%`})} />
					</View>
				</View>
			</If>
			<View class='block space-y-1.5'>
				<Each of={each(items.value)} key={item => item.id}>
					{item => (
						<HtmlLabel
							class='flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1 transition-colors hover:bg-muted/50'
							testID={`interactive-checklist-item-${item().id}`}
						>
							<ShadCheckbox class='mt-0.5' modelValue={isChecked(item().id)} onUpdateModelValue={val => setChecked(item().id, val === true)} />
							<View class='block min-w-0 flex-1 space-y-0.5 leading-tight'>
								<Text
									class={cx(
										'block text-sm font-medium transition-colors',
										isChecked(item().id) ? 'text-muted-foreground line-through' : 'text-foreground'
									)}
								>
									{item().label}
								</Text>
								<If when={item().description}>
									<Text class='block text-xs text-muted-foreground'>{item().description}</Text>
								</If>
							</View>
						</HtmlLabel>
					)}
				</Each>
			</View>
		</View>
	);
}
