import {useMainStore} from '~/stores';

/** Chat history designs up for selection; `current` is what ships today. */
export const CHAT_DESIGNS = ['current', 'log', 'thread', 'sheet', 'inspector', 'sentence'] as const;

export type ChatDesign = (typeof CHAT_DESIGNS)[number];

const STORAGE_KEY = 'oxide-chat-design';

const TEXT = {
	en: {
		thinking: 'Thinking',
		thought: 'Thought',
		thought_for: 'Thought for {time}',
		worked: 'Worked on this',
		worked_for: 'Worked for {time}',
		note: 'Note',
		steps: '{count} steps',
		step: '1 step',
		failed: '{count} failed',
		times: '{count} times',
		used: 'used {items}',
		asked: 'asked {items}',
		and: 'and',
		running: 'Running {name}',
		waiting_for: 'Waiting for {name}',
		sources: 'Sources',
		activity: 'Activity',
		close: 'Close activity',
		open_chat: 'Open chat',
		show_all: 'Show {count} earlier steps',
	},
	de: {
		thinking: 'Denkt nach',
		thought: 'Nachgedacht',
		thought_for: '{time} nachgedacht',
		worked: 'Daran gearbeitet',
		worked_for: '{time} gearbeitet',
		note: 'Notiz',
		steps: '{count} Schritte',
		step: '1 Schritt',
		failed: '{count} fehlgeschlagen',
		times: '{count}-mal',
		used: '{items} genutzt',
		asked: '{items} gefragt',
		and: 'und',
		running: '{name} läuft',
		waiting_for: 'Wartet auf {name}',
		sources: 'Quellen',
		activity: 'Aktivität',
		close: 'Aktivität schließen',
		open_chat: 'Chat öffnen',
		show_all: '{count} frühere Schritte zeigen',
	},
};

export type ActivityTextKey = keyof (typeof TEXT)['en'];

export function useActivityText() {
	const store = useMainStore();
	return (key: ActivityTextKey, args: Record<string, string | number> = {}): string => {
		const text = TEXT[store.base?.language === 'de' ? 'de' : 'en'][key];
		return text.replace(/{(\w+)}/g, (match, name) => String(args[name] ?? match));
	};
}

export function useChatDesign() {
	const design = useState<ChatDesign>('chat-design', () => 'current');
	const picking = useState('chat-design-picking', () => false);
	/** The run of work the inspector panel shows. */
	const inspected = useState<string | null>('chat-design-inspected', () => null);

	function setDesign(next: ChatDesign) {
		design.value = next;
		inspected.value = null;
		localStorage.setItem(STORAGE_KEY, next);
	}

	/** `?design=<name>` picks a design and shows the switcher; the choice stays in this browser. */
	function loadDesign(query: unknown) {
		const wanted = query ?? localStorage.getItem(STORAGE_KEY);
		if (!CHAT_DESIGNS.includes(wanted as ChatDesign)) return;
		picking.value = true;
		if (wanted !== design.value) setDesign(wanted as ChatDesign);
	}

	return {design, picking, inspected, setDesign, loadDesign};
}
