import {View, Text} from 'nsh';
import {css} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {useMainStore} from '../../../stores';
import {computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsGuardScoreBar(props: {score: number; threshold: number | null} & ComponentProps) {
	const store = useMainStore();
	const matched = computed(() => props.threshold !== null && props.score >= props.threshold);

	return (
		<View class={cx('shrink min-w-auto block space-y-1', props.class)} testID='guard-score-bar'>
			<View class='block relative h-2 w-full rounded-full bg-muted'>
				<View class={cx('block h-2 rounded-full', matched.value ? 'bg-destructive' : 'bg-primary')} style={css({width: `${Math.round(props.score * 100)}%`})} />
				<If when={props.threshold !== null}>
					<View
						class='block absolute -top-1 h-4 w-0.5 bg-foreground'
						accessibilityHint={store.getTranslation('guard.settings.threshold')}
						style={css({left: `${Math.round(props.threshold * 100)}%`})}
					/>
				</If>
			</View>
			<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
				{store.getTranslation('guard.settings.score', {score: props.score.toFixed(2), threshold: props.threshold === null ? '–' : props.threshold.toFixed(2)})}
			</Text>
		</View>
	);
}
