import {View, Text} from 'nsh';
import {useEmit, renderSlot, each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {ShadTooltipProvider, ShadTooltip, ShadTooltipTrigger, ShadTooltipContent, ShadButton, ShadSlider} from '../../../ui';
import {Info, Minus, Plus} from '../../../lib/icons';
import {useSlots, computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsModelsParamCard(
	props: {
		label: string;
		tooltip: string;
		enabled: boolean;
		display?: string;
		modelValue?: number | null;
		min?: number;
		max?: number;
		step?: number;
		labels?: string[];
	} & ComponentProps
) {
	const emit = useEmit(props);

	const slots = useSlots(props);
	const hasBody = computed(() => props.enabled && (props.min !== undefined || !!slots.default));

	return (
		<View
			class={cx(
				'border-border shrink min-w-auto block rounded-lg border transition-colors',
				props.enabled ? 'border-border bg-card' : 'border-dashed border-border/50 bg-muted/20',
				props.class
			)}
			testID={props.testID}
		>
			<View class={cx('flex items-center justify-between px-3 pt-3', hasBody.value ? 'pb-2' : 'pb-3')}>
				<View class='shrink min-w-auto flex items-center gap-1.5'>
					<Text class={cx('shrink min-w-auto text-sm font-medium', props.enabled ? 'text-foreground' : 'text-muted-foreground')}>{props.label}</Text>
					<ShadTooltipProvider>
						<ShadTooltip>
							<ShadTooltipTrigger asChild>
								<Info class='h-3.5 w-3.5 text-muted-foreground cursor-help' />
							</ShadTooltipTrigger>
							<ShadTooltipContent class='max-w-xs text-xs' side='top'>
								<Text>{props.tooltip}</Text>
							</ShadTooltipContent>
						</ShadTooltip>
					</ShadTooltipProvider>
				</View>
				<View class='shrink min-w-auto flex items-center gap-2'>
					<If when={props.enabled && props.display}>
						<Text class='shrink min-w-auto text-sm font-mono font-medium text-primary tabular-nums'>{props.display}</Text>
					</If>
					{renderSlot(props.extraSlot)}
					<ShadButton
						class='h-6 w-6'
						variant='ghost'
						size='icon'
						onClick={() => {
							emit('toggle');
						}}
					>
						<If when={props.enabled} else={<Plus class='h-3.5 w-3.5 text-muted-foreground' />}>
							<Minus class='h-3.5 w-3.5 text-muted-foreground hover:text-destructive' />
						</If>
					</ShadButton>
				</View>
			</View>
			<If when={hasBody.value}>
				<View class='block px-3 pb-3 space-y-2'>
					<If when={props.min !== undefined}>
						<ShadSlider
							modelValue={[props.modelValue ?? props.min]}
							min={props.min}
							max={props.max}
							step={props.step}
							onUpdateModelValue={($event: any) => {
								emit('update:modelValue', $event?.[0] ?? null);
							}}
						/>
						<View class='flex justify-between text-[10px] text-muted-foreground'>
							<Each of={each(props.labels)} key={l => l}>
								{l => <Text class='shrink min-w-auto'>{l()}</Text>}
							</Each>
						</View>
					</If>
					{renderSlot(props.children)}
				</View>
			</If>
		</View>
	);
}
