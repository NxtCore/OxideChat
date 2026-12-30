import {View, Text} from 'nsh';
import {renderSlot} from '../../lib/vue';
import {cx} from '../../lib/utils';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsPageHeader(props: {title: string; description?: string} & ComponentProps) {
	return (
		<View class={cx('shrink min-w-auto mb-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between', props.class)} web={{element: 'header'}}>
			<View class='shrink flex min-w-0 items-center gap-3'>
				{renderSlot(props.leadingSlot)}
				<View class='shrink block min-w-0'>
					<Text class='truncate text-lg font-semibold text-foreground' role='header' accessibilityLevel={2}>
						{props.title}
					</Text>
					<If when={props.description}>
						<Text class='line-clamp-2 text-sm text-muted-foreground' accessibilityHint={props.description} web={{element: 'p'}}>
							{props.description}
						</Text>
					</If>
				</View>
			</View>
			<If when={props.actionsSlot}>
				<View class='flex shrink-0 flex-wrap items-center gap-2'>{renderSlot(props.actionsSlot)}</View>
			</If>
		</View>
	);
}
