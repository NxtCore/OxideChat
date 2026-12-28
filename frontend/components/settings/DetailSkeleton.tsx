import {View} from 'nsh';
import {withDefaults, each} from '../../lib/vue';
import {ShadSkeleton} from '../../ui';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsDetailSkeleton(__props: {tabs?: boolean; cards?: number; rows?: number} & ComponentProps) {
	const props = withDefaults(__props, {tabs: false, cards: 1, rows: 4});

	return (
		<View class='shrink min-w-auto block space-y-6' testID='detail-skeleton'>
			<If when={props.tabs}>
				<ShadSkeleton class='h-9 w-full max-w-md rounded-lg' />
			</If>
			<Each of={each(props.cards)} key={card => card}>
				{card => (
					<View class='block space-y-6 rounded-lg border border-border bg-card p-6'>
						<Each of={each(props.rows)} key={n => n}>
							{n => (
								<View class='block space-y-2'>
									<ShadSkeleton class='h-4 w-1/4' />
									<ShadSkeleton class='h-9 w-full' />
								</View>
							)}
						</Each>
					</View>
				)}
			</Each>
		</View>
	);
}
