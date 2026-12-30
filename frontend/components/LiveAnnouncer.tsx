import {cx} from '../lib/utils';
import {Text} from 'nsh';
import {unref} from '../lib/vue';
import {useLiveAnnouncer} from '../composables/useLiveAnnouncer';
import type {ComponentProps} from '../lib/vue';

export default function LiveAnnouncer(props: ComponentProps) {
	const {politeMessage, assertiveMessage} = useLiveAnnouncer();

	return (
		<>
			<Text class={cx('sr-only')} accessibilityLiveRegion='polite' role='status'>
				{unref(politeMessage)}
			</Text>
			<Text class={cx('sr-only')} accessibilityLiveRegion='assertive' role='alert'>
				{unref(assertiveMessage)}
			</Text>
		</>
	);
}
