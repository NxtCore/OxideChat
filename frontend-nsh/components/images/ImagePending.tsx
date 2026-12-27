import {View} from 'nsh';
import {css} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlImg} from '../../ui/html';
import ImageCreating from './ImageCreating';
import type {ImageRun} from '../../../frontend/types/images';
import {svgUrl} from '../../../frontend/utils/svgEdit';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesImagePending(props: {run: ImageRun; preview?: string | null} & ComponentProps) {
	return (
		<View
			class={cx(
				'shrink min-w-auto block relative overflow-hidden rounded-xl',
				props.preview ? 'bg-artwork' : 'animate-pulse bg-muted motion-reduce:animate-none',
				props.class
			)}
			role='status'
			testID='image-pending'
			style={css({aspectRatio: (props.run.format.aspect_ratio ?? '1:1').replace(':', '/')})}
		>
			<If when={props.preview}>
				<HtmlImg class='h-full w-full object-contain' src={svgUrl(props.preview)} alt='' testID='image-preview' />
			</If>
			<ImageCreating class='absolute bottom-2 left-2' run={props.run} />
		</View>
	);
}
