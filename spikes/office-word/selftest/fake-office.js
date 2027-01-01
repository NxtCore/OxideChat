(() => {
	history.pushState = null;
	history.replaceState = null;

	const MARK = '\r';
	const text = runs => runs.map(run => run.text).join('');
	const visible = (paragraph, version) => text(paragraph.runs.filter(run => run.change !== (version === 'Original' ? 'Added' : 'Deleted')));
	const doc = {mode: 'Off', nextId: 1, paragraphs: []};
	const create = value => ({id: `id-${doc.nextId++}`, runs: value ? [{text: value, bold: false}] : []});
	doc.paragraphs.push(create(''));

	function split(paragraph, offset) {
		let position = 0;
		for (let index = 0; index < paragraph.runs.length; index++) {
			const run = paragraph.runs[index];
			if (offset === position) return index;
			if (offset < position + run.text.length) {
				paragraph.runs.splice(index, 1, {...run, text: run.text.slice(0, offset - position)}, {...run, text: run.text.slice(offset - position)});
				return index + 1;
			}
			position += run.text.length;
		}
		return paragraph.runs.length;
	}

	const collection = items => ({items, load() {}});
	const result = value => ({value});

	function range(paragraph, start, end) {
		return {
			start,
			end,
			text: (text(paragraph.runs) + MARK).slice(start, end),
			font: {
				get bold() {
					const from = split(paragraph, start);
					return paragraph.runs.slice(from, split(paragraph, end)).every(run => run.bold);
				},
				set bold(value) {
					const from = split(paragraph, start);
					for (const run of paragraph.runs.slice(from, split(paragraph, end))) run.bold = value;
				},
			},
			getRange: location => (location === 'Start' ? range(paragraph, start, start) : range(paragraph, start, end)),
			expandTo: other => range(paragraph, Math.min(start, other.start), Math.max(end, other.end)),
			insertText(value, where) {
				if (where !== 'Replace') throw new Error(`The stand-in does not support ${where}`);
				if (end > text(paragraph.runs).length || value.includes(MARK)) throw new Error('This would replace the paragraph mark');
				const from = split(paragraph, start);
				const removed = paragraph.runs.slice(from, split(paragraph, end));
				const added = {text: value, bold: removed[0]?.bold ?? false, change: doc.mode === 'TrackAll' ? 'Added' : undefined};
				const kept = doc.mode === 'TrackAll' ? removed.map(run => ({...run, change: 'Deleted'})) : [];
				paragraph.runs.splice(from, removed.length, ...kept, added);
			},
			getTrackedChanges: () => changes([paragraph]),
			getTextRanges: () => words(paragraph),
		};
	}

	function words(paragraph) {
		let offset = 0;
		return collection((text(paragraph.runs) + MARK).split(/(?<= )/).map(word => range(paragraph, offset, (offset += word.length))));
	}

	function changes(paragraphs) {
		const items = paragraphs.flatMap(paragraph => paragraph.runs.filter(run => run.change).map(run => ({type: run.change, text: run.text, author: 'Self test'})));
		return {
			...collection(items),
			rejectAll() {
				for (const paragraph of paragraphs) paragraph.runs = paragraph.runs.filter(run => run.change !== 'Added').map(run => ({...run, change: undefined}));
			},
		};
	}

	function proxy(paragraph, isCurrent = () => true) {
		return {
			load() {},
			get text() {
				return visible(paragraph, 'Current');
			},
			get uniqueLocalId() {
				return paragraph.id;
			},
			getText: () => result(visible(paragraph, 'Current')),
			getReviewedText: version => result(visible(paragraph, version) + MARK),
			getRange(location) {
				const length = text(paragraph.runs).length;
				return range(paragraph, location === 'End' ? length : 0, location === 'Start' ? 0 : length + (location === 'Content' || location === 'End' ? 0 : 1));
			},
			get font() {
				return range(paragraph, 0, text(paragraph.runs).length).font;
			},
			getTextRanges: () => words(paragraph),
			search(query) {
				if (!isCurrent()) throw Object.assign(new Error('GeneralException'), {code: 'GeneralException', debugInfo: {errorLocation: 'Document._GetObjectByReferenceId'}});
				if (query.length > 256) throw Object.assign(new Error('The search string is too long.'), {code: 'SearchStringInvalidOrTooLong'});
				const at = text(paragraph.runs).indexOf(query);
				return collection(at < 0 ? [] : [range(paragraph, at, at + query.length)]);
			},
			insertText(value) {
				const start = text(paragraph.runs).length;
				paragraph.runs.push({text: value, bold: false});
				return range(paragraph, start, start + value.length);
			},
			insertParagraph(value) {
				const added = create(value);
				doc.paragraphs.splice(doc.paragraphs.indexOf(paragraph), 0, added);
				return proxy(added);
			},
		};
	}

	let loads = 0;
	const body = {
		load() {},
		get text() {
			return doc.paragraphs.map(paragraph => visible(paragraph, 'Current')).join('\n');
		},
		get paragraphs() {
			const load = ++loads;
			return {...collection(doc.paragraphs.map(paragraph => proxy(paragraph, () => load === loads))), getFirst: () => proxy(doc.paragraphs[0])};
		},
		insertParagraph(value) {
			const added = create(value);
			doc.paragraphs.push(added);
			return proxy(added);
		},
		getTrackedChanges: () => changes(doc.paragraphs),
	};

	window.Word = {
		run: async work =>
			work({
				sync: async () => {},
				document: {
					body,
					load() {},
					get changeTrackingMode() {
						return doc.mode;
					},
					set changeTrackingMode(mode) {
						doc.mode = mode;
					},
					getParagraphByUniqueLocalId: id => proxy(doc.paragraphs.find(paragraph => paragraph.id === id)),
				},
			}),
	};

	window.Office = {
		HostType: {Word: 'Word'},
		AsyncResultStatus: {Succeeded: 'succeeded'},
		EventType: {DialogMessageReceived: 'message', DialogEventReceived: 'event'},
		onReady: async () => ({host: 'Word'}),
		context: {
			host: 'Word',
			platform: 'SelfTest',
			partitionKey: 'self-test-',
			diagnostics: {version: '0'},
			requirements: {isSetSupported: (set, version) => set === 'WordApi' && Number(version) <= 1.8},
			ui: {
				displayDialogAsync(url, _options, callback) {
					const popup = window.open(url, '_blank', 'width=700,height=800');
					const handlers = {};
					window.addEventListener('message', event => {
						if (event.source === popup) handlers.message?.({message: event.data, origin: event.origin});
					});
					callback({status: 'succeeded', value: {addEventHandler: (type, handler) => (handlers[type] = handler), close: () => popup.close()}});
				},
				messageParent: (message, options) => window.opener.postMessage(message, options.targetOrigin),
			},
		},
	};
})();
