import {View, Text} from 'nsh';
import {renderSlot} from '../../lib/vue';
import {cx} from '../../lib/utils';
import ConfigFileBadge from './ConfigFileBadge';
import {useMainStore} from '../../stores';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsRow(props: {label: string; hint?: string; warning?: boolean; stacked?: boolean; managed?: boolean} & ComponentProps) {
	const store = useMainStore();
	return (
		<View
			class={cx(
				'shrink min-w-auto block border-b border-border py-4 first:pt-0 last:border-b-0 last:pb-0',
				props.stacked ? 'space-y-2' : 'flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-4 [&>:last-child]:shrink-0'
			)}
			testID={props.testID}
		>
			<View class='shrink block min-w-0'>
				<View class='flex flex-wrap items-center gap-2'>
					<Text class='shrink text-sm font-medium text-foreground' web={{element: 'p'}}>
						{props.label}
					</Text>
					<If when={props.managed}>
						<ConfigFileBadge />
					</If>
				</View>
				<If when={props.hint}>
					<Text class={cx('mt-0.5 text-xs', props.warning ? 'text-destructive' : 'text-muted-foreground')} web={{element: 'p'}}>
						{props.hint}
					</Text>
				</If>
				<If when={props.managed}>
					<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('settings.config_file.setting_hint')}
					</Text>
				</If>
			</View>
			{renderSlot(props.children)}
		</View>
	);
}
