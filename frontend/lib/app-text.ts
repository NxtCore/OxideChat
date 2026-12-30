import {useMainStore} from '../stores';
import {shellText} from './shell-text';

/** The app's own texts in the language of the interface. They exist without a server, so they are not among its translations. */
export const appText = (key: Parameters<typeof shellText>[0], values?: Record<string, string>) => shellText(key, useMainStore().base?.language, values);
