import {View, Text} from 'nsh';
import {useEmit, Dynamic} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton} from '../../../ui/html';
import type {Component} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersChoice(props: {selected: boolean; title: string; description?: string; icon?: Component} & ComponentProps) {
	const emit = useEmit(props);

	return (
		<HtmlButton
			class={cx(
				'border-border shrink min-w-auto flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
				props.selected ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/40',
				props.class
			)}
			type='button'
			role='radio'
			data-state={props.selected ? 'checked' : 'unchecked'}
			onClick={() => {
				emit('select');
			}}
			accessibilityState={{checked: props.selected}}
			testID={props.testID}
		>
			<View
				class={cx(
					'border-border mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
					props.selected ? 'border-primary' : 'border-muted-foreground/40'
				)}
			>
				<If when={props.selected}>
					<View class='shrink block h-2 w-2 rounded-full bg-primary' />
				</If>
			</View>
			<View class='shrink block min-w-0'>
				<View class='flex items-center gap-2 text-sm font-medium text-foreground'>
					<If when={props.icon}>
						<Dynamic class='h-4 w-4 shrink-0' is={props.icon} />
					</If>
					<Text class='shrink min-w-auto'>{props.title}</Text>
				</View>
				<If when={props.description}>
					<Text class='mt-0.5 block text-xs text-muted-foreground'>{props.description}</Text>
				</If>
			</View>
		</HtmlButton>
	);
}
