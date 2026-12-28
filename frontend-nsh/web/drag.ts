// Drags a view with a `dragValue` onto one that `canDrop` it, by mouse or touch.
const zones = new WeakMap<Element, any>();

export const dropZone = (element: HTMLElement, props: any) => void zones.set(element, props);

export function dragSource(element: HTMLElement, props: any) {
	element.style.touchAction = 'none';
	// Else the browser selects the text the pointer passes.
	element.addEventListener('mousedown', event => event.preventDefault());
	element.addEventListener('pointerdown', down => {
		if (down.button) return;
		const value = props.dragValue;
		let over: Element | null = null;
		const move = (event: PointerEvent) => {
			let zone = document.elementFromPoint(event.clientX, event.clientY);
			while (zone && !zones.get(zone)?.canDrop?.(value)) zone = zone.parentElement;
			if (zone === over) return;
			over?.removeAttribute('data-drop');
			zone?.setAttribute('data-drop', '');
			over = zone;
		};
		const end = (event: PointerEvent) => {
			element.removeEventListener('pointermove', move);
			element.removeEventListener('pointerup', end);
			element.removeEventListener('pointercancel', end);
			over?.removeAttribute('data-drop');
			if (over && event.type === 'pointerup') zones.get(over).onDrop?.({value});
		};
		element.setPointerCapture(down.pointerId);
		element.addEventListener('pointermove', move);
		element.addEventListener('pointerup', end);
		element.addEventListener('pointercancel', end);
	});
}
