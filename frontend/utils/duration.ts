/** A number of hours in words, whole days above one day: "24 hours", "30 days". */
export function formatHours(hours: number, language = 'en'): string {
	const inDays = hours > 24 && hours % 24 === 0;
	return new Intl.NumberFormat(language, {style: 'unit', unit: inDays ? 'day' : 'hour', unitDisplay: 'long'}).format(inDays ? hours / 24 : hours);
}

/** The time from `now` until `until`, such as "in 23 hours"; a moment that has passed counts as one minute. */
export function formatTimeUntil(until: string, now: number, language = 'en'): string {
	const minutes = Math.max(1, Math.ceil((new Date(until).getTime() - now) / 60_000));
	const format = new Intl.RelativeTimeFormat(language);
	if (minutes < 60) return format.format(minutes, 'minute');
	const hours = Math.round(minutes / 60);
	return hours < 48 ? format.format(hours, 'hour') : format.format(Math.round(hours / 24), 'day');
}
