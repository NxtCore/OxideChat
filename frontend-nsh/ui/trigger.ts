import {context} from 'nsh';
import type {JSX} from 'nsh';

/** What an `asChild` trigger puts on the control inside it. */
export interface Trigger {
	tooltip?: () => JSX.Element;
	class?: () => string;
	ref?: (node: any) => void;
	press?: () => void;
	role?: string;
	testID?: string;
	expanded?: () => boolean;
}

export const TriggerContext = context<Trigger | null>(null);
export const useTrigger = () => TriggerContext();

/** Inside a select's closed trigger only the text of the chosen item shows, not its icon. */
export const PlainText = context(false);

/** A control that sizes and colors the icons inside it, as `[&_svg]` selectors do. */
export interface IconHost {
	seen: () => void;
	muted?: boolean;
	size?: string;
}
export const IconContext = context<IconHost | null>(null);
