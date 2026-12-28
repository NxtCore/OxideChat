import {Image} from 'nsh';
import {IconContext, PlainText} from '../ui/trigger';
import {cx} from './utils';

export interface IconProps {
	class?: any;
	style?: any;
	strokeWidth?: number | string;
	size?: number | string;
	[key: string]: any;
}

export function svgUrl(markup: string) {
	return `data:image/svg+xml,${encodeURIComponent(markup)}`;
}

/** The classes an icon has inside the control it is in. */
export function useIconClass(): (own: string) => string {
	const host = IconContext();
	host?.seen();
	return own => {
		if (!host) return own;
		const sized = /(^|\s|:)!?size-/.test(own) ? '' : (host.size ?? 'size-4');
		const colored = host.muted && !/(^|\s|:)text-/.test(own) ? 'text-muted-foreground' : '';
		return `${own.replace(sized ? /(^|\s)[hw]-\S+/g : /$^/, ' ')} ${sized} ${colored}`;
	};
}

/** A Lucide icon from the markup inside its <svg>, drawn in the text color around it. */
export function icon(inner: string) {
	const urls = new Map<string, string>();
	const url = (stroke: number | string, filled: boolean) => {
		const key = `${stroke}${filled}`;
		if (!urls.has(key))
			urls.set(
				key,
				svgUrl(
					`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="${filled ? 'black' : 'none'}" stroke="black" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`
				)
			);
		return urls.get(key)!;
	};
	return function Icon(props: IconProps) {
		if (PlainText()) return null;
		const inHost = useIconClass();
		const classes = () => inHost(cx(props.class));
		return (
			<Image
				src={url(props.strokeWidth ?? props['stroke-width'] ?? 2, /(^|\s)fill-(?!none)/.test(classes()))}
				class={`size-6 shrink-0 tint-current ${classes().replace(/(^|\s)\S*fill-\S+/g, ' ')}`}
				style={props.size ? {width: Number(props.size), height: Number(props.size)} : undefined}
				testID={props.testID}
				tooltip={props.tooltip}
				accessibilityLabel={props.accessibilityLabel}
				accessibilityElementsHidden={!props.accessibilityLabel}
			/>
		);
	};
}
