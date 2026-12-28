import {Keyboard, keyboardFrame, platform, safeArea, windowSize} from 'nsh';
import {window} from './browser';

export function dismissMobileKeyboard() {
	if (!platform.desktop || (platform.os === 'web' && window.matchMedia('(pointer: coarse)').matches)) Keyboard.dismiss();
}

/** What the system's bars and the keyboard leave of the bottom of the window. */
export const bottomInset = () => Math.max(safeArea().bottom, keyboardFrame().height);

/** The height the app has to itself: `100dvh` in a browser, less the system's bars and the keyboard on a phone. */
export const screenHeight = () => windowSize().height - safeArea().top - bottomInset();

/** Room for the system's bars, for what covers the whole height of the window. */
export const barsPadding = () => ({paddingTop: safeArea().top, paddingBottom: bottomInset()});
