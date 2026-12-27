import {View, Text} from 'nsh';
import {Dynamic} from '../../../../lib/vue';
import {cx} from '../../../../lib/utils';
import {AlertCircle, AlertTriangle, Info, Lightbulb} from '../../../../lib/icons';
import {asEnum, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiCallout(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {resolved, str} = useInteractiveUiNode(() => props.node);

	const TONES = {
		info: {box: 'border-primary/30 bg-primary/5', iconClass: 'text-primary', titleClass: 'text-primary', icon: Info},
		tip: {box: 'border-success/30 bg-success/5', iconClass: 'text-success', titleClass: 'text-success', icon: Lightbulb},
		warning: {box: 'border-warning/30 bg-warning/5', iconClass: 'text-warning', titleClass: 'text-warning', icon: AlertTriangle},
		danger: {box: 'border-destructive/30 bg-destructive/5', iconClass: 'text-destructive', titleClass: 'text-destructive', icon: AlertCircle},
	} as const;

	const tone = computed(() => {
		const variant = asEnum(resolved.value.variant, ['info', 'tip', 'warning', 'danger'] as const, 'info');
		return TONES[variant];
	});

	return (
		<View class={cx('border-border shrink min-w-auto flex gap-3 rounded-lg border px-3.5 py-3', tone.value.box)} testID='interactive-callout'>
			<Dynamic class={cx('mt-0.5 h-4 w-4 shrink-0', tone.value.iconClass)} is={tone.value.icon} />
			<View class='block min-w-0 flex-1 space-y-1'>
				<If when={str('title')}>
					<Text class={cx('text-sm font-semibold', tone.value.titleClass)} web={{element: 'p'}}>
						{str('title')}
					</Text>
				</If>
				<View class='block space-y-2 text-sm text-foreground'>
					<InteractiveUiChildren nodes={props.node.children} path={props.path} />
				</View>
			</View>
		</View>
	);
}
