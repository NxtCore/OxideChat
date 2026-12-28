import {cleanup, Keyboard, keyboardFrame, platform, safeArea, windowSize} from 'nsh';
import {window} from './browser';

type Field = {blur: () => void};
let focusedField: Field | undefined;

const usesMobileKeyboard = () => !platform.desktop || (platform.os === 'web' && window.matchMedia('(pointer: coarse)').matches);

export function trackMobileField(field: Field) {
	if (!usesMobileKeyboard()) return;
	cleanup(() => {
		if (focusedField === field) dismissMobileKeyboard();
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
	const field = focusedField;
	focusedField = undefined;
	if (!usesMobileKeyboard()) return;
	field?.blur();
	Keyboard.dismiss();
}

/** What the system's bars and the keyboard leave of the bottom of the window. */
export const bottomInset = () => Math.max(safeArea().bottom, keyboardFrame().height);

/** The height the app has to itself: `100dvh` in a browser, less the system's bars and the keyboard on a phone. */
export const screenHeight = () => windowSize().height - safeArea().top - bottomInset();

/** Room for the system's bars, for what covers the whole height of the window. */
export const barsPadding = () => ({paddingTop: safeArea().top, paddingBottom: bottomInset()});
