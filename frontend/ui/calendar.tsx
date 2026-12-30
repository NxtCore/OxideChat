import {View} from 'nsh';
import type {JSX} from 'nsh';
import {Calendar} from 'nsh/base';
import {cx} from '../lib/utils';

export class CalendarDate {
	constructor(
		readonly year: number,
		readonly month: number,
		readonly day: number
	) {}
	toString() {
		return `${this.year}-${String(this.month).padStart(2, '0')}-${String(this.day).padStart(2, '0')}`;
	}
}
const parse = (value: string | null) => {
	const [year, month, day] = (value ?? '').split('-').map(Number);
	return year ? new CalendarDate(year, month, day) : undefined;
};

/** The shadcn range calendar: one month, Sunday first. */
export function ShadRangeCalendar(props: any): JSX.Element {
	return (
		<View class={cx('p-3', props.class)}>
			<Calendar
				range
				numberOfMonths={props.numberOfMonths ?? 1}
				value={props.modelValue?.start ? [String(props.modelValue.start), props.modelValue.end ? String(props.modelValue.end) : null] : null}
				onChange={({value}) => props.onUpdateModelValue?.({start: parse(value?.[0] ?? null), end: parse(value?.[1] ?? null)})}
				headerClass='flex flex-row w-full items-center justify-between pt-1 text-sm font-medium'
				bodyClass='mt-4'
				rowClass='flex flex-row mt-2'
				itemClass='size-8 rounded-md text-sm text-center items-center justify-center hover:bg-accent hover:text-accent-foreground selected:bg-accent selected:text-accent-foreground data-range-start:bg-primary data-range-start:text-primary-foreground data-range-end:bg-primary data-range-end:text-primary-foreground data-outside:text-muted-foreground data-outside:opacity-50'
			/>
		</View>
	);
}
