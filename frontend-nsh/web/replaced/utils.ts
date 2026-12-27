// Replaces `lib/utils.ts`: Tailwind reads the classes as they are, so nothing has to be translated for NSH.
import {clsx, type ClassValue} from 'clsx';
import {twMerge} from 'tailwind-merge';
import {signal} from '../reactivity';

export const themed = signal<{tracking: number; shadows: Record<string, string>; font: string | null}>({tracking: 0.025, shadows: {}, font: null});
export const cx = (...values: ClassValue[]): string => clsx(values);
export const cn = (...values: ClassValue[]): string => twMerge(clsx(values));
export const raw = cn;
