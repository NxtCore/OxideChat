import {context, View} from 'nsh';
import type {JSX} from 'nsh';
import type {ComponentProps} from '../../lib/vue';
import {each, renderSlot} from '../../lib/vue';
import {moveArrayElement} from '../../lib/vueuse';

const RowContext = context<(() => {list: symbol; index: number}) | null>(null);

/** The element of a row that drags it, by mouse or touch. */
export function DragHandle(props: ComponentProps): JSX.Element {
	const row = RowContext();
	return (
		<View {...props} dragValue={row?.()}>
			{props.children}
		</View>
	);
}

/** A list whose rows can be dragged into a new order by the `DragHandle` in them. */
export default function SettingsSortableList<T>(props: {items: T[]; itemKey: (item: T) => string; disabled?: boolean} & ComponentProps) {
	const list = Symbol('list');
	const from = (value: any) => (value?.list === list && !props.disabled ? (value.index as number) : -1);
	return (
		<View class='shrink min-w-auto block space-y-2'>
			<Each of={each(props.items)} key={item => props.itemKey(item)}>
				{(item: any, index: any) => (
					<View
						class='block'
						canDrop={value => from(value) >= 0}
						onDrop={event => {
							if (from(event.value) !== index()) moveArrayElement(props.items, from(event.value), index());
						}}
					>
						<RowContext.Provider value={() => ({list, index: index()})}>
							{renderSlot(props.children, {
								get item() {
									return item();
								},
								get index() {
									return index();
								},
							})}
						</RowContext.Provider>
					</View>
				)}
			</Each>
		</View>
	);
}
