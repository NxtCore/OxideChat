import {View, Text} from 'nsh';
import {withDefaults, useEmit} from '../lib/vue';
import {cx} from '../lib/utils';
import {ShadPagination, ShadPaginationContent, ShadPaginationPrevious, ShadPaginationNext} from '../ui';
import type {HTMLAttributes} from '../lib/vue';
import {cn} from '../lib/utils';
import {computed} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';

export default function AppPagination(
	__props: {
		hasMore: boolean;
		modelValue?: number;
		class?: HTMLAttributes['class'];
	} & ComponentProps
) {
	const props = withDefaults(__props, {
		modelValue: 1,
	});

	const emit = useEmit(__props);

	const currentPage = computed(() => props.modelValue);

	function onPageClick(page: number) {
		emit('update:modelValue', page);
		emit('pageChange', page);
	}

	function onPrevious() {
		if (currentPage.value > 1) {
			onPageClick(currentPage.value - 1);
		}
	}

	function onNext() {
		if (props.hasMore) {
			onPageClick(currentPage.value + 1);
		}
	}

	return (
		<If when={currentPage.value > 1 || props.hasMore}>
			<View class='shrink min-w-auto flex flex-col w-full mt-6'>
				<ShadPagination class={cx(cn('justify-start', props.class))}>
					<ShadPaginationContent>
						<ShadPaginationPrevious onClick={onPrevious} disabled={currentPage.value === 1} />
						<View class='shrink min-w-auto flex items-center gap-1 px-2 text-sm text-foreground'>
							<Text class='shrink min-w-auto'>{currentPage.value}</Text>
						</View>
						<ShadPaginationNext onClick={onNext} disabled={!props.hasMore} />
					</ShadPaginationContent>
				</ShadPagination>
			</View>
		</If>
	);
}
