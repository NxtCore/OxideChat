import {cleanup, Keyboard, keyboardFrame, platform, safeArea, windowSize} from 'nsh';
import {window} from './browser';

type Field = {blur: () => void};
let focusedField: Field | undefined;

const usesMobileKeyboard = () => !platform.desktop || (platform.os === 'web' && window.matchMedia('(pointer: coarse)').matches);

export const activeField = () => focusedField;

export function trackField(field: Field) {
	if (platform.os === 'web' && !usesMobileKeyboard()) return;
	cleanup(() => {
		if (focusedField !== field) return;
		if (usesMobileKeyboard()) dismissMobileKeyboard();
		else focusedField = undefined;
	});
	return {
		onFocus() {
			focusedField = field;
		},
		onBlur() {
			if (focusedField === field) focusedField = undefined;
		},
	};
}

export function dismissMobileKeyboard() {
	if (!usesMobileKeyboard()) return;
	const field = focusedField;
	focusedField = undefined;
	field?.blur();
	Keyboard.dismiss();
}

/** What the system's bars and the keyboard leave of the bottom of the window. */
export const bottomInset = () => Math.max(safeArea().bottom, keyboardFrame().height);

/** The height the app has to itself: `100dvh` in a browser, less the system's bars and the keyboard on a phone. */
export const screenHeight = () => windowSize().height - safeArea().top - bottomInset();

/** Room for the system's bars, for what covers the whole height of the window. */
export const barsPadding = () => ({paddingTop: safeArea().top, paddingBottom: bottomInset()});
