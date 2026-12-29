import {useModel} from '../../lib/vue';
import {ShadButton} from '../../ui';
import {Eye, EyeOff} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesImageHideButton<T extends string | number>(props: {id: T; name: string} & ComponentProps) {
	const hidden = useModel<T[]>(props, 'hidden', {required: true});

	const store = useMainStore();
	const isHidden = computed(() => hidden.value.includes(props.id));

	function toggle() {
		hidden.value = isHidden.value ? hidden.value.filter(id => id !== props.id) : [...hidden.value, props.id];
	}

	return (
		<ShadButton
			variant='ghost'
			size='icon-sm'
			accessibilityLabel={store.getTranslation(isHidden.value ? 'images.show_part' : 'images.hide_part', {name: props.name})}
			onClick={toggle}
		>
			<If when={isHidden.value} else={<Eye />}>
				<EyeOff class='text-muted-foreground' />
			</If>
		</ShadButton>
	);
}
