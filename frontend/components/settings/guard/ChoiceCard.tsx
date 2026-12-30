import {Text} from 'nsh';
import {cx} from '../../../lib/utils';
import {HtmlButton} from '../../../ui/html';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsGuardChoiceCard(props: {title: string; hint?: string; selected?: boolean} & ComponentProps) {
	return (
		<HtmlButton
			class={cx(
				'border-border shrink min-w-auto rounded-lg border p-3 text-left transition-colors hover:bg-accent/50 disabled:cursor-not-allowed disabled:opacity-60',
				props.selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border bg-card',
				props.class
			)}
			type='button'
			accessibilityState={{pressed: props.selected}}
			testID={props.testID}
			onClick={props.onClick}
		>
			<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
				{props.title}
			</Text>
			<If when={props.hint}>
				<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}}>
					{props.hint}
				</Text>
			</If>
		</HtmlButton>
	);
}
