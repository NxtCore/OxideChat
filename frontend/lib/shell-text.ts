// Shown before a server, and with it the translations, is known.
import {locale} from 'nsh';

const en = {
	title: 'Connect to your server',
	description: 'Enter the address you open OxideChat with in the browser.',
	address: 'Server address',
	connect: 'Connect',
	connecting: 'Connecting…',
	recent: 'Your servers',
	plain_http: 'This connection is not encrypted. Only use it in a network you trust.',
	change: 'Change server',
	updated: 'The server has a new version.',
	reload: 'Reload',
	reopen: 'Close OxideChat in the app switcher, then open it again to continue.',
	invalid: 'This is not a valid address.',
	unreachable: 'The server does not answer. Check the address and your connection.',
	unsupported: 'This server does not support the app. Open it in the browser, or ask its administrator to update it.',
	outdated: 'This server needs a newer version of the app. Please update the app.',
	damaged: 'The download was damaged. Please try again.',
	refused: 'The app could not start what this server sent. Please try again or ask its administrator.',
	failed: 'The connection failed. Please try again.',
	local_title: 'Allow access to {origin}?',
	local_description: 'Your server wants to use a service on this device or in your local network. It can then run every tool of that service. Only allow this if you added it yourself.',
	local_allow: 'Allow',
	local_deny: 'Don’t allow',
};

const de: typeof en = {
	title: 'Mit deinem Server verbinden',
	description: 'Gib die Adresse ein, unter der du OxideChat im Browser öffnest.',
	address: 'Serveradresse',
	connect: 'Verbinden',
	connecting: 'Verbinde…',
	recent: 'Deine Server',
	plain_http: 'Diese Verbindung ist nicht verschlüsselt. Nutze sie nur in einem Netzwerk, dem du vertraust.',
	change: 'Server wechseln',
	updated: 'Der Server hat eine neue Version.',
	reload: 'Neu laden',
	reopen: 'Schließe OxideChat im App-Umschalter und öffne die App erneut, um fortzufahren.',
	invalid: 'Das ist keine gültige Adresse.',
	unreachable: 'Der Server antwortet nicht. Prüfe die Adresse und deine Verbindung.',
	unsupported: 'Dieser Server unterstützt die App nicht. Öffne ihn im Browser oder bitte den Administrator um ein Update.',
	outdated: 'Dieser Server braucht eine neuere Version der App. Bitte aktualisiere die App.',
	damaged: 'Der Download war beschädigt. Bitte versuche es erneut.',
	refused: 'Die App konnte nicht starten, was dieser Server geschickt hat. Bitte versuche es erneut oder frag den Administrator.',
	failed: 'Die Verbindung ist fehlgeschlagen. Bitte versuche es erneut.',
	local_title: 'Zugriff auf {origin} erlauben?',
	local_description: 'Dein Server möchte einen Dienst auf diesem Gerät oder in deinem lokalen Netzwerk nutzen. Er kann dann jedes Tool dieses Dienstes ausführen. Erlaube das nur, wenn du ihn selbst hinzugefügt hast.',
	local_allow: 'Erlauben',
	local_deny: 'Nicht erlauben',
};

export const shellText = (key: keyof typeof en, language = locale(), values: Record<string, string> = {}) =>
	(language.startsWith('de') ? de : en)[key].replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);
