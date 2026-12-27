import {Text} from 'nsh';
import {cx} from '../../lib/utils';
import {ShadBadge} from '../../ui';
import {useMainStore} from '../../stores';
import type {DeveloperKey} from '../../../frontend/types/developer';
import {computed} from '../../lib/vue';
import {keyStatus} from '../../utils/developer';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperKeyStatusBadge(props: {apiKey: DeveloperKey} & ComponentProps) {
	const store = useMainStore();
	const status = computed(() => keyStatus(props.apiKey));
	const variant = computed(() => (status.value === 'active' ? 'default' : status.value === 'revoked' ? 'destructive' : 'secondary'));
	const extra = computed(() => (status.value === 'expired' ? 'text-destructive' : ''));

	return (
		<ShadBadge class={cx(extra.value)} variant={variant.value}>
			<Text class='shrink min-w-auto'>{store.getTranslation(`developer.status.${status.value}`)}</Text>
		</ShadBadge>
	);
}
