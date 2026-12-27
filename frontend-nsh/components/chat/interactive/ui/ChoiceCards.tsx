import {View, Text} from 'nsh';
import {unref, each} from '../../../../lib/vue';
import {cx} from '../../../../lib/utils';
import {HtmlButton} from '../../../../ui/html';
import {ShadLabel} from '../../../../ui';
import {Check} from '../../../../lib/icons';
import {asString, normalizeOptions, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiChoiceCards(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {str, num, bool, array, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

	const options = computed(() => normalizeOptions(array('options')));
	const multi = computed(() => bool('multi'));

	const gridClass = computed(() => {
		const rawCols = Math.trunc(num('columns', options.value.length >= 2 ? 2 : 1));
		const cols = Math.min(3, Math.max(1, rawCols));
		if (cols === 1) return 'grid-cols-1';
		if (cols === 3) return 'grid-cols-1 sm:grid-cols-3';
		return 'grid-cols-1 sm:grid-cols-2';
	});

	const selectedList = computed<string[]>(() => {
		const raw = bound.value;
		if (Array.isArray(raw)) return raw.map(v => asString(v)).filter(Boolean);
		const single = asString(raw);
		return single ? [single] : [];
	});

	function isSelected(value: string): boolean {
		return selectedList.value.includes(value);
	}

	function toggle(value: string) {
		if (!multi.value) {
			setBound(value, true);
			return;
		}
		const next = isSelected(value) ? selectedList.value.filter(v => v !== value) : [...selectedList.value, value];
		setBound(next, true);
	}

	return (
		<View class='shrink min-w-auto block space-y-1.5' testID={unref(bindKey) ? `interactive-choice-cards-${unref(bindKey)}` : 'interactive-choice-cards'}>
			<If when={str('label')}>
				<ShadLabel class='text-xs font-medium text-foreground'>
					<Text class='shrink min-w-auto'>{str('label')}</Text>
				</ShadLabel>
			</If>
			<View class={cx('grid gap-2', gridClass.value)} role={multi.value ? 'group' : 'radiogroup'} accessibilityLabel={str('label') || undefined}>
				<Each of={each(options.value)} key={opt => opt.value}>
					{opt => (
						<HtmlButton
							class={cx(
								'border-border shrink flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors',
								isSelected(opt().value) ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-muted/50'
							)}
							type='button'
							role={multi.value ? 'checkbox' : 'radio'}
							testID={`interactive-choice-${opt().value}`}
							onClick={() => {
								toggle(opt().value);
							}}
							accessibilityState={{checked: isSelected(opt().value)}}
						>
							<View
								class={cx('border-border mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border transition-colors', [
									multi.value ? 'rounded-sm' : 'rounded-full',
									isSelected(opt().value) ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40 bg-background',
								])}
							>
								<If when={isSelected(opt().value)}>
									<Check class='h-3 w-3' />
								</If>
							</View>
							<View class='block min-w-0 flex-1 space-y-0.5'>
								<Text class='block text-sm font-medium text-foreground'>{opt().label}</Text>
								<If when={opt().description}>
									<Text class='block text-xs text-muted-foreground'>{opt().description}</Text>
								</If>
							</View>
						</HtmlButton>
					)}
				</Each>
			</View>
		</View>
	);
}
