import {View} from 'nsh';
import {withDefaults, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {ShadSkeleton} from '../../ui';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsListSkeleton(__props: {rows?: number; divided?: boolean; icon?: boolean} & ComponentProps) {
	const props = withDefaults(__props, {rows: 4, divided: false, icon: true});

	return (
		<View class={cx('shrink min-w-auto block', props.divided ? 'rounded-lg border border-border bg-card' : 'space-y-2')} testID='list-skeleton'>
			<Each of={each(props.rows)} key={n => n}>
				{n => (
					<View
						class={cx(
							'border-b border-border last:border-b-0 flex items-center gap-4 px-4 py-3',
							props.divided ? '' : 'rounded-lg border border-border bg-card'
						)}
					>
						<If when={props.icon}>
							<ShadSkeleton class='h-10 w-10 shrink-0 rounded-md' />
						</If>
						<View class='block min-w-0 flex-1 space-y-2'>
							<ShadSkeleton class='h-4 w-1/3' />
							<ShadSkeleton class='h-3 w-2/3' />
						</View>
					</View>
				)}
			</Each>
		</View>
	);
}
