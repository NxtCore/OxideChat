import {keyboardFrame, safeArea, windowSize} from 'nsh';

/** What the system's bars and the keyboard leave of the bottom of the window. */
export const bottomInset = () => Math.max(safeArea().bottom, keyboardFrame().height);

/** The height the app has to itself: `100dvh` in a browser, less the system's bars and the keyboard on a phone. */
export const screenHeight = () => windowSize().height - safeArea().top - bottomInset();
