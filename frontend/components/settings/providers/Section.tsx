import {View, Text} from 'nsh';
import {renderSlot} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersSection(props: {title?: string; description?: string} & ComponentProps) {
	return (
		<View
			class='shrink min-w-auto block space-y-4 rounded-lg border border-border bg-card p-5'
			testID={props.testID}
			classList={props.classList}
			web={{element: 'section'}}
		>
			<If when={props.title || props.actionsSlot}>
				<View class='flex items-start justify-between gap-3'>
					<View class='shrink min-w-auto block'>
						<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{props.title}
						</Text>
						<If when={props.description}>
							<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
								{props.description}
							</Text>
						</If>
					</View>
					{renderSlot(props.actionsSlot)}
				</View>
			</If>
			{renderSlot(props.children)}
		</View>
	);
}
