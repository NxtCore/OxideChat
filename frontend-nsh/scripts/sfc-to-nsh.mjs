// Drafts the NSH port from the Vue frontend: every SFC becomes a TSX component, stores and composables keep their logic.
// The drafts were finished by hand, so running it again overwrites those edits: pass --force, and only single files.
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FE = resolve(OUT, '../frontend');
const require = createRequire(join(FE, 'package.json'));
const {parse, compileScript, babelParse, walkIdentifiers, MagicString, extractIdentifiers} = require('@vue/compiler-sfc');

const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.filter(a => !a.startsWith('--'));

const walkDir = dir => readdirSync(dir).flatMap(n => (statSync(join(dir, n)).isDirectory() ? walkDir(join(dir, n)) : [join(dir, n)]));
const camel = s => s.replace(/[-:]+(\w)/g, (_, c) => c.toUpperCase());
const pascal = s => camel(s).replace(/^\w/, c => c.toUpperCase());

// ---------------------------------------------------------------- module resolution
const LIB = {
	vue: 'lib/vue',
	pinia: 'lib/pinia',
	'vue-router': 'lib/nuxt',
	'nuxt/app': 'lib/nuxt',
	'#imports': 'lib/nuxt',
	'#app': 'lib/nuxt',
	'@vueuse/core': 'lib/vueuse',
	'@vueuse/integrations/useSortable': 'lib/vueuse',
	'vue-sonner': 'lib/toast',
	'lucide-vue-next': 'lib/icons',
	'reka-ui': 'lib/reka',
	'@vue-flow/core': 'lib/flow',
	'@vue-flow/background': 'lib/flow',
	'virtual:lobehub-icon-names': 'lib/lobehub',
};
const rel = (from, to) => {
	const r = relative(dirname(from), to);
	return r.startsWith('.') ? r : `./${r}`;
};
const copiedUtils = new Set();
function resolveSpec(spec, feFile, outFile) {
	if (spec.endsWith('.css')) return null;
	if (LIB[spec]) return rel(outFile, join(OUT, LIB[spec]));
	if (spec.startsWith('#app')) return rel(outFile, join(OUT, 'lib/nuxt'));
	let abs = /^[~@]\//.test(spec) ? join(FE, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(feFile), spec) : null;
	if (!abs) return spec;
	const file = [abs, `${abs}.ts`, `${abs}.vue`, join(abs, 'index.ts')].find(p => existsSync(p) && statSync(p).isFile());
	const inFe = relative(FE, file ?? abs);
	if (inFe.startsWith('components/ui/')) return rel(outFile, join(OUT, 'ui'));
	const stays = /^types\//.test(inFe) || (/^utils\//.test(inFe) && !copiedUtils.has(inFe));
	return rel(outFile, join(stays ? FE : OUT, inFe.replace(/\.(ts|vue)$/, '').replace(/\/index$/, '')));
}

const autoImports = new Map();
for (const m of readFileSync(join(FE, '.nuxt/imports.d.ts'), 'utf8').matchAll(/^export \{ (.+) \} from '(.+)';$/gm)) {
	const from = m[2].startsWith('../node_modules/@pinia') ? 'pinia' : m[2].startsWith('../') ? `~/${m[2].slice(3)}` : m[2];
	for (const n of m[1].split(', ')) autoImports.set(n.split(' as ').pop().trim(), from);
}
for (const n of ['setInterval', 'requestIdleCallback', 'cancelIdleCallback', 'Component', 'VNode']) autoImports.delete(n);
const autoComponents = new Map();
for (const m of readFileSync(join(FE, '.nuxt/components.d.ts'), 'utf8').matchAll(/^export const (\w+): typeof import\("\.\.\/(components\/[^"]+)"\)/gm)) {
	if (!autoComponents.has(m[1])) autoComponents.set(m[1], m[2]);
}

// ---------------------------------------------------------------- script analysis
const parseTs = code => babelParse(code, {sourceType: 'module', plugins: ['typescript', 'explicitResourceManagement']}).program;
function visit(node, fn) {
	if (!node || typeof node !== 'object') return;
	if (Array.isArray(node)) return node.forEach(n => visit(n, fn));
	if (typeof node.type === 'string') fn(node);
	for (const k in node) if (k !== 'loc' && k !== 'leadingComments' && k !== 'trailingComments' && k !== 'extra') visit(node[k], fn);
}
function declared(program) {
	const names = new Set();
	for (let s of program.body) {
		if (s.type === 'ImportDeclaration') s.specifiers.forEach(i => names.add(i.local.name));
		if (s.type.startsWith('Export') && s.declaration) s = s.declaration;
		if (s.type === 'VariableDeclaration') s.declarations.forEach(d => extractIdentifiers(d.id).forEach(i => names.add(i.name)));
		else if (s.id?.name) names.add(s.id.name);
	}
	return names;
}
function autoUses(program, known) {
	const values = new Set(),
		types = new Set();
	if (!program.body.length) return {values, types};
	walkIdentifiers(
		program,
		(id, parent, _s, isRef, isLocal) => {
			if (isRef && !isLocal && !known.has(id.name) && autoImports.has(id.name)) values.add(id.name);
		},
		true
	);
	visit(program.body, n => {
		const name = n.type === 'TSTypeReference' && n.typeName.type === 'Identifier' ? n.typeName.name : null;
		if (name && !known.has(name) && autoImports.has(name) && !values.has(name)) types.add(name);
	});
	return {values, types};
}
const importLines = (names, feFile, outFile, type = false) => {
	const by = new Map();
	for (const n of names) {
		const spec = resolveSpec(autoImports.get(n), feFile, outFile);
		by.set(spec, [...(by.get(spec) ?? []), n]);
	}
	return [...by].map(([s, n]) => `import ${type ? 'type ' : ''}{${n.join(', ')}} from '${s}';`);
};

function transformTs(feFile) {
	const outFile = join(OUT, relative(FE, feFile));
	const code = readFileSync(feFile, 'utf8');
	const program = parseTs(code);
	const s = new MagicString(code);
	visit(program.body, n => {
		if ((n.type === 'ImportDeclaration' || n.type === 'ExportNamedDeclaration' || n.type === 'ExportAllDeclaration') && n.source) {
			const spec = resolveSpec(n.source.value, feFile, outFile);
			if (spec) s.overwrite(n.source.start, n.source.end, `'${spec}'`);
			else s.remove(n.start, n.end);
		}
		if (n.type === 'ImportExpression' || (n.type === 'CallExpression' && n.callee.type === 'Import')) {
			const a = n.source ?? n.arguments[0];
			if (a?.type === 'StringLiteral') s.overwrite(a.start, a.end, `'${resolveSpec(a.value, feFile, outFile)}'`);
		}
	});
	const {values, types} = autoUses(program, declared(program));
	const head = [...importLines(values, feFile, outFile), ...importLines(types, feFile, outFile, true)];
	if (head.length) s.prepend(head.join('\n') + '\n');
	write(outFile, s.toString().replaceAll('import.meta.client', 'true').replaceAll('import.meta.server', 'false'));
}

// ---------------------------------------------------------------- classes
const DISPLAY = /^(flex|inline-flex|grid|inline-grid|table|contents)$/;
const BORDER_WIDTH = /^(?:[a-z-]+:)*border(-[xytrblse])?(-\d+)?$/;
const BORDER_COLOR = /^(?:[a-z-]+:)*border(-[xytrblse])?-(?!(\d|solid|dashed|dotted|none|\[\d|[xytrblse](-\d+)?$))/;
const SCROLL = /^((?:[a-z]+:)*)overflow(-[xy])?-(auto|scroll)$/;
const CONTENT = /^(?:[a-z0-9]+:)*(p[xytrbl]?-|gap-|space-[xy]-|items-|justify-|grid-cols-|flex$|flex-(col|row|wrap)|grid$|inline-flex$|divide-)/;
const tokens = c => (c ?? '').split(/\s+/).filter(Boolean);
function fixClass(list, {host, parent, root, tag}) {
	let out = list.map(t => t.replace('flex-shrink-', 'shrink-').replace('flex-grow', 'grow')).filter(t => !/^(group|peer)$/.test(t) || t === 'group');
	const has = re => out.some(t => re.test(t));
	const pre = [];
	if (has(BORDER_WIDTH) && !has(BORDER_COLOR)) pre.push('border-border');
	if (parent && !has(/^(shrink|flex-(1|auto|none|initial|\[))/)) pre.push('shrink');
	if (parent && !has(/^(min-w-|overflow|truncate|size-|w-)/) && parent === 'row') pre.push('min-w-auto');
	if (root) pre.push('shrink', 'min-w-auto');
	if (host === 'View' && !has(DISPLAY) && !has(/^(block|hidden)$/)) pre.push('block');
	if (['strong', 'b'].includes(tag)) pre.push('font-bold');
	if (['em', 'i'].includes(tag)) pre.push('italic');
	if (['code', 'pre', 'kbd'].includes(tag)) pre.push('font-mono');
	if (tag === 'th') pre.push('font-bold');
	return [...new Set([...pre, ...out])];
}

// ---------------------------------------------------------------- templates
const INLINE_TAGS = new Set(['span', 'b', 'strong', 'em', 'i', 'code', 'small', 'kbd', 'sup', 'sub', 'mark', 'br', 'time', 'abbr', 'q', 's', 'u', 'a']);
const INLINE_COMPONENTS = new Set(['ShadButton', 'ShadBadge', 'ShadSwitch', 'ShadCheckbox', 'NuxtLink']);
const ATOM_TAGS = new Set(['button', 'input', 'img', 'svg', 'select', 'label']);
// How a kit component lays out its children: `row` a flex row, `items` another flex or grid box, else as text flows.
const KIT_FLOW = Object.fromEntries([
	...[
		'Button',
		'Badge',
		'TabsTrigger',
		'Label',
		'DropdownMenuItem',
		'DropdownMenuCheckboxItem',
		'DropdownMenuSubTrigger',
		'SelectTrigger',
		'SidebarMenuButton',
		'BreadcrumbItem',
		'BreadcrumbList',
		'Pagination',
		'PaginationContent',
	].map(name => [`Shad${name}`, 'row']),
	...[
		'Card',
		'CardHeader',
		'CardFooter',
		'DialogContent',
		'DialogHeader',
		'DialogFooter',
		'Dialog',
		'DialogTrigger',
		'DialogClose',
		'Popover',
		'PopoverTrigger',
		'Tooltip',
		'TooltipTrigger',
		'TooltipProvider',
		'DropdownMenu',
		'DropdownMenuTrigger',
		'DropdownMenuContent',
		'DropdownMenuSub',
		'DropdownMenuSubContent',
		'Select',
		'SelectContent',
		'SelectGroup',
		'Tabs',
		'TabsList',
		'Table',
		'TableHeader',
		'TableBody',
		'TableFooter',
		'TableRow',
		'Collapsible',
		'CollapsibleTrigger',
		'Sidebar',
		'SidebarProvider',
		'SidebarInset',
		'SidebarHeader',
		'SidebarContent',
		'SidebarFooter',
		'Breadcrumb',
		'Avatar',
	].map(name => [`Shad${name}`, 'items']),
]);
const TABLE = {table: 'HtmlTable', thead: 'HtmlThead', tbody: 'HtmlTbody', tfoot: 'HtmlTfoot', tr: 'HtmlTr', th: 'HtmlTh', td: 'HtmlTd', caption: 'HtmlCaption'};
const HTML = {
	input: 'HtmlInput',
	textarea: 'HtmlTextarea',
	select: 'HtmlSelect',
	option: 'HtmlOption',
	img: 'HtmlImg',
	form: 'HtmlForm',
	label: 'HtmlLabel',
	button: 'HtmlButton',
	a: 'HtmlA',
	iframe: 'HtmlIframe',
	details: 'HtmlDetails',
	summary: 'HtmlSummary',
	hr: 'HtmlHr',
	datalist: 'HtmlDatalist',
	...TABLE,
};
const HOST_EVENTS = {
	click: 'onPress',
	mousemove: 'onMouseMove',
	pointermove: 'onMouseMove',
	mouseenter: 'onMouseEnter',
	pointerenter: 'onMouseEnter',
	mouseleave: 'onMouseLeave',
	pointerleave: 'onMouseLeave',
	pointerdown: 'onPressDown',
	pointerup: 'onMouseUp',
	focus: 'onFocus',
	focusin: 'onFocus',
	blur: 'onBlur',
	scroll: 'onScroll',
	contextmenu: 'onContextMenu',
	wheel: 'onWheel',
	keydown: 'onKeyDown',
	keyup: 'onKeyUp',
	drop: 'onFileDrop',
	dragenter: 'onFileDragEnter',
	dragleave: 'onFileDragLeave',
};
const ARIA = {
	'aria-label': 'accessibilityLabel',
	'aria-hidden': 'accessibilityElementsHidden',
	'aria-description': 'accessibilityDescription',
	'aria-live': 'accessibilityLiveRegion',
	'data-testid': 'testID',
	title: 'accessibilityHint',
};
const titled = new Map();
/** Whether a component has a `title` prop of its own; elsewhere `title` is the attribute. */
function declaresTitle(file) {
	if (!titled.has(file)) titled.set(file, /(^|[\s{;(])title\??:/m.test(readFileSync(join(FE, file), 'utf8').match(/defineProps<([\s\S]*?)>\(/)?.[1] ?? ''));
	return titled.get(file);
}
const ARIA_STATE = {
	'aria-expanded': 'expanded',
	'aria-selected': 'selected',
	'aria-checked': 'checked',
	'aria-pressed': 'pressed',
	'aria-busy': 'busy',
	'aria-disabled': 'disabled',
	'aria-invalid': 'invalid',
};
const GLOBALS = new Set(
	'Infinity,undefined,NaN,isFinite,isNaN,parseFloat,parseInt,decodeURI,decodeURIComponent,encodeURI,encodeURIComponent,Math,Number,Date,Array,Object,Boolean,String,RegExp,Map,Set,JSON,Intl,BigInt,console,Error,Symbol,window,document,navigator,location,Promise,URL'.split(
		','
	)
);

const usage = new Map(); // component file -> attributes passed that it may not declare

class Template {
	constructor(bindings, imported, propsVar, componentOf, names) {
		Object.assign(this, {
			bindings,
			imported,
			propsVar,
			componentOf,
			names,
			used: new Set(),
			lib: new Set(),
			html: new Set(),
			nsh: new Set(),
			components: new Map(),
			todo: 0,
		});
	}
	id(name, scope, assigned, callee) {
		if (scope.has(name)) return scope.get(name);
		if (name === '$emit') return this.names.emit ?? (this.lib.add('useEmit'), `useEmit(${this.propsVar})`);
		if (name === '$attrs' || name === '$props') return this.propsVar;
		if (name === '$route') return (this.used.add('useRoute'), 'useRoute()');
		if (name === '$router') return (this.used.add('useRouter'), 'useRouter()');
		if (this.imported.has(name)) return name;
		const b = this.bindings[name];
		if (b === 'setup-ref') return `${name}.value`;
		if (b === 'setup-maybe-ref' || b === 'setup-let') {
			if (assigned) return `${name}.value`;
			if (callee || this.names.plain.has(name)) return name;
			return (this.lib.add('unref'), `unref(${name})`);
		}
		if ((b && b !== 'props') || name === this.propsVar || (!b && this.names.plain.has(name))) return name;
		if (!b && GLOBALS.has(name)) return name;
		if (!b && autoImports.has(name)) return (this.used.add(name), name);
		return `${this.propsVar}.${name}`;
	}
	exp(code, scope, statements = false) {
		const wrapped = statements ? code : `(${code})`;
		const off = statements ? 0 : 1;
		let program;
		try {
			program = parseTs(wrapped);
		} catch {
			return statements ? code : this.exp(code, scope, true);
		}
		const s = new MagicString(wrapped);
		const slots = [];
		visit(program.body, n => {
			if (n.type === 'MemberExpression' && n.object.type === 'Identifier' && n.object.name === '$slots') slots.push(n);
		});
		for (const n of slots) s.overwrite(n.start, n.end, this.slotProp(n.property.name ?? n.property.value));
		walkIdentifiers(
			program,
			(id, parent, _st, isRef, isLocal) => {
				if (!isRef || isLocal || id.name === '$event' || id.name === '$slots') return;
				const assigned = (parent?.type === 'AssignmentExpression' && parent.left === id) || parent?.type === 'UpdateExpression';
				const r = this.id(id.name, scope, assigned, parent?.type === 'CallExpression' && parent.callee === id);
				if (r === id.name) return;
				if (parent?.type === 'ObjectProperty' && parent.shorthand) s.overwrite(id.start, id.end, `${id.name}: ${r}`);
				else s.overwrite(id.start, id.end, r);
			},
			true
		);
		const out = s.toString();
		return (statements ? out : out.slice(off, -1)).trim().replace(/\s*\n\s*/g, ' ');
	}
	slotProp(name) {
		return name === 'default' ? `${this.propsVar}.children` : `${this.propsVar}.${camel(name)}Slot`;
	}
	handler(exp, scope) {
		if (!exp) return '() => {}';
		const code = exp.trim().replace(/;$/, '');
		if (/^[\w$.]+$/.test(code) && !/^\d/.test(code)) return this.exp(code, scope);
		if (/^(async\s*)?(\([^)]*\)|\w+)\s*(:\s*\w+)?\s*=>/.test(code) || /^(async\s+)?function/.test(code)) return this.exp(code, scope);
		const body = this.exp(code, scope, true);
		const arg = /\$event\b/.test(code) ? '($event: any)' : '()';
		return /;|^if\b|\bawait\b|^return\b/.test(code)
			? `${/\bawait\b/.test(code) ? 'async ' : ''}${arg} => { ${body} }`
			: `${arg} => ${body.startsWith('{') ? `(${body})` : `{ ${body}; }`}`;
	}
	pattern(code, access, scope) {
		// maps the names a v-for or slot pattern binds onto reads of its accessor
		const node = parseTs(`((${code}) => {})`).body[0].expression.params[0];
		const bind = (n, path) => {
			if (!n) return;
			if (n.type === 'Identifier') scope.set(n.name, path);
			else if (n.type === 'AssignmentPattern') {
				if (n.left.type === 'Identifier') scope.set(n.left.name, `(${path} ?? ${code.slice(n.right.start - 2, n.right.end - 2)})`);
				else bind(n.left, path);
			} else if (n.type === 'ObjectPattern') for (const p of n.properties) bind(p.value ?? p.argument, p.type === 'RestElement' ? path : `${path}.${p.key.name}`);
			else if (n.type === 'ArrayPattern') n.elements.forEach((e, i) => bind(e, `${path}[${i}]`));
		};
		bind(node, access);
	}

	// ------------------------------------------------------------ nodes
	dir(node, name, arg) {
		return node.props.find(p => p.type === 7 && p.name === name && (arg === undefined || p.arg?.content === arg));
	}
	staticClass(node) {
		return tokens(node.props?.find(p => p.type === 6 && p.name === 'class')?.value?.content);
	}
	isInline(n) {
		if (n.type === 2 || n.type === 5) return true;
		if (n.type !== 1) return false;
		if (n.tag === 'template' && !this.dir(n, 'slot')) return n.children.every(c => this.isInline(c));
		if (!INLINE_TAGS.has(n.tag)) return false;
		if (this.staticClass(n).some(t => DISPLAY.test(t) || /^(block|absolute|sr-only|truncate|flex-1|border$|(h|w|size)-)/.test(t))) return false;
		return n.children.every(c => this.isInline(c));
	}
	/** The classes that say how an element lays out, also those inside `:class="cn('flex …', …)"`. */
	layoutClass(n) {
		const bound = this.dir(n, 'bind', 'class')?.exp?.content.match(/^\s*\[?\s*(?:cn\()?\s*(['"`])([^'"`]*)\1/)?.[2];
		return [...this.staticClass(n), ...tokens(bound)];
	}
	/** Laid out in a line as one box: a button, an icon, an `inline-flex` element. */
	isAtom(n) {
		if (n.type !== 1 || this.dir(n, 'slot') || this.isInline(n)) return false;
		const cls = this.layoutClass(n);
		if (cls.some(t => /^(block|flex|grid|sr-only|absolute|fixed|contents|flex-1|w-full|hidden)$/.test(t))) return false;
		if (n.tag === 'template') return n.children.length > 0 && n.children.every(c => this.isInlineLevel(c)) && n.children.some(c => this.isAtom(c));
		const component = this.componentOf(n.tag);
		if (component) return INLINE_COMPONENTS.has(n.tag) || !!component.icon;
		if (ATOM_TAGS.has(n.tag)) return true;
		return (
			cls.some(t => /^inline-(flex|block|grid)$/.test(t)) ||
			(INLINE_TAGS.has(n.tag) && !cls.some(t => /^truncate$/.test(t)) && n.children.every(c => this.isInlineLevel(c)))
		);
	}
	isInlineLevel(n) {
		return this.isInline(n) || this.isAtom(n);
	}
	hasText(n) {
		return (
			n.type === 5 ||
			(n.type === 2 && !!n.content.trim()) ||
			(n.type === 1 && (INLINE_TAGS.has(n.tag) || n.tag === 'template') && n.children.some(c => this.hasText(c)) && this.isInline(n))
		);
	}
	children(list, scope, ctx) {
		const nodes = list.filter(n => n.type !== 3);
		const out = [];
		let run = [];
		const items = ctx.parent || ctx.items;
		const flush = () => {
			while (run.length && run[0].type === 2 && !run[0].content.trim()) run.shift();
			while (run.length && run.at(-1).type === 2 && !run.at(-1).content.trim()) run.pop();
			if (!run.length) return;
			// One element of its own, whichever branch it is: the parent's layout sees it, not a paragraph around it.
			const branches = run.filter(n => n.type !== 2 || n.content.trim());
			if (
				ctx.root &&
				branches.every(
					(n, i) => n.type === 1 && (i ? this.dir(n, 'else-if') || this.dir(n, 'else') : this.dir(n, 'if') || (branches.length === 1 && this.isAtom(n)))
				)
			) {
				out.push(this.sequence(run, scope, ctx));
				run = [];
				return;
			}
			const sized = n => n.type === 1 && this.staticClass(n).some(t => /^(text-(xs|sm|lg|xl|\[\d)|leading-)/.test(t));
			if (run.some(n => this.isAtom(n)) || (run.some(n => this.hasText(n)) && (run.length > 1 || run[0].type !== 1 || (!items && sized(run[0]))))) {
				this.nsh.add('Text');
				const strut = !items && !this.sized && run.length === 1 && sized(run[0]) && !this.isAtom(run[0]) ? ['min-h-6 pt-0.5'] : [];
				const own = [...(ctx.parent ? ['shrink'] : []), ...(ctx.parent === 'row' ? ['min-w-auto'] : []), ...strut].join(' ');
				const cls = own ? ` class="${own}"` : '';
				run[0].type === 2 && (run[0].content = run[0].content.trimStart());
				run.at(-1).type === 2 && (run.at(-1).content = run.at(-1).content.trimEnd());
				out.push(`<${this.nshName('Text')}${cls}>${this.sequence(run, scope, {inText: true})}</${this.nshName('Text')}>`);
			} else out.push(this.sequence(run, scope, ctx));
			run = [];
		};
		if (ctx.inText) return this.sequence(nodes, scope, ctx);
		const inline = n => (items ? n.type !== 1 : this.isInlineLevel(n));
		for (const n of nodes) {
			if (inline(n) && !(n.type === 1 && this.dir(n, 'else-if')) && !(n.type === 1 && this.dir(n, 'else'))) run.push(n);
			else if (n.type === 1 && (this.dir(n, 'else') || this.dir(n, 'else-if')) && run.length) run.push(n);
			else (flush(), out.push(null), (out[out.length - 1] = {node: n}));
		}
		flush();
		const res = [];
		for (let i = 0; i < out.length; i++) {
			if (typeof out[i] === 'string') {
				res.push(out[i]);
				continue;
			}
			const group = [out[i].node];
			while (typeof out[i + 1] === 'object' && out[i + 1]) group.push(out[++i].node);
			res.push(this.sequence(group, scope, ctx));
		}
		return res.join('\n');
	}
	sequence(nodes, scope, ctx) {
		const out = [];
		for (let i = 0; i < nodes.length; i++) {
			const n = nodes[i];
			if (n.type === 2) {
				const t = n.content;
				if (!t) continue;
				out.push(ctx.inText ? (/^[\w ,.!?%$+/()-]*\w$/.test(t) && t === t.trim() ? t : `{${JSON.stringify(t)}}`) : t.trim() ? `{${JSON.stringify(t)}}` : '');
			} else if (n.type === 5) out.push(`{${this.exp(n.content.content, scope)}}`);
			else if (n.type === 1) {
				const vif = this.dir(n, 'if');
				if (vif) {
					const chain = [[vif.exp.content, n]];
					let j = i + 1;
					for (; j < nodes.length; j++) {
						if (nodes[j].type === 2 && !nodes[j].content.trim()) continue;
						const ei = nodes[j].type === 1 && this.dir(nodes[j], 'else-if');
						const el = nodes[j].type === 1 && this.dir(nodes[j], 'else');
						if (ei) chain.push([ei.exp.content, nodes[j]]);
						else if (el) chain.push([null, nodes[j]]);
						else break;
						i = j;
						if (el) break;
					}
					const build = k => {
						const [cond, node] = chain[k];
						const body = this.single(node, scope, ctx);
						if (cond === null) return body;
						const next = chain[k + 1] ? ` else={${chain[k + 1][0] === null ? this.wrap(build(k + 1)) : build(k + 1)}}` : '';
						return `<If when={${this.exp(cond, scope)}}${next}>${body}</If>`;
					};
					out.push(build(0));
				} else out.push(this.single(n, scope, ctx));
			}
		}
		return out.join(ctx.inText ? '' : '\n');
	}
	wrap(body) {
		const one = /^<(\w+)[\s\S]*>$/.test(body.trim()) && !/^<>/.test(body.trim());
		return one && this.countRoots(body) === 1 ? body : `<>${body}</>`;
	}
	countRoots(body) {
		try {
			const f = babelParse(`(<>${body}</>)`, {sourceType: 'module', plugins: ['typescript', 'jsx']}).program.body[0].expression;
			return f.children.filter(c => c.type !== 'JSXText' || c.value.trim()).length;
		} catch {
			return 2;
		}
	}
	single(n, scope, ctx) {
		const vfor = this.dir(n, 'for');
		if (!vfor) return this.element(n, scope, ctx);
		const {source, value, key, index} = vfor.forParseResult;
		const inner = new Map(scope),
			raw = new Map(scope);
		const accessor = /^\w+$/.test(value?.content ?? '') ? value.content : 'entry';
		if (value) (this.pattern(value.content, `${accessor}()`, inner), this.pattern(value.content, accessor, raw));
		const idx = (index ?? key)?.content;
		if (idx) (inner.set(idx, `${idx}()`), raw.set(idx, idx));
		const keyNode =
			this.dir(n, 'bind', 'key') ??
			n.children
				?.filter(c => c.type === 1)
				.map(c => this.dir(c, 'bind', 'key'))
				.find(Boolean);
		const params = `(${accessor}${idx ? `, ${idx}` : ''})`;
		const k = keyNode ? ` key={${params} => ${this.exp(keyNode.exp?.content ?? 'key', raw)}}` : ' key="index"';
		this.lib.add('each');
		const body = this.element(n, inner, ctx);
		return `<Each of={each(${this.exp(source.content, scope)})}${k}>{${params} => ${this.wrapFn(body)}}</Each>`;
	}
	wrapFn(body) {
		const w = body.trim().startsWith('{') || this.countRoots(body) !== 1 ? `<>${body}</>` : body;
		return `(${w})`;
	}
	nshName(n) {
		return this.names.conflicts.has(n) ? `Nsh${n}` : n;
	}
	element(n, scope, ctx) {
		if (n.tag === 'template' || n.tag === 'ClientOnly' || n.tag === 'Transition' || n.tag === 'TransitionGroup' || n.tag === 'KeepAlive') {
			return this.children(n.children, scope, ctx);
		}
		if (n.tag === 'Teleport') {
			this.teleport = true;
			return `<Teleport to="${n.props.find(p => p.name === 'to').value.content.slice(1)}">${this.children(n.children, scope, ctx)}</Teleport>`;
		}
		if (n.tag === 'slot') return this.slotOutlet(n, scope, ctx);
		if (n.tag === 'svg') return this.svg(n, scope, ctx);
		if (n.tag === 'br') return '{"\\n"}';
		const component = this.componentOf(n.tag);
		if (component || n.tag === 'component') return this.component(n, scope, ctx, component);
		return this.host(n, scope, ctx);
	}
	slotOutlet(n, scope, ctx) {
		const name = n.props.find(p => p.type === 6 && p.name === 'name')?.value.content ?? 'default';
		const dyn = this.dir(n, 'bind', 'name');
		const binds = n.props.filter(p => (p.type === 7 && p.name === 'bind' && p.arg?.content !== 'name') || (p.type === 6 && p.name !== 'name'));
		const prop = dyn ? `${this.propsVar}[slotName(${this.exp(dyn.exp.content, scope)})]` : this.slotProp(name);
		if (dyn) this.lib.add('slotName');
		const arg = binds
			.map(b => {
				if (b.type === 6) return `${camel(b.name)}: ${JSON.stringify(b.value?.content ?? '')}`;
				if (!b.arg) return `...${this.exp(b.exp.content, scope)}`;
				return `get ${camel(b.arg.content)}() { return ${this.exp(b.exp?.content ?? camel(b.arg.content), scope)}; }`;
			})
			.join(', ');
		this.lib.add('renderSlot');
		const call = `renderSlot(${prop}${arg ? `, {${arg}}` : ''})`;
		if (!n.children.length) return `{${call}}`;
		return `<If when={${prop}} else={${this.wrap(this.children(n.children, scope, ctx))}}>{${call}}</If>`;
	}
	attrs(n, scope, isComponent, dom = !!HTML[n.tag], file = undefined) {
		const aria = file && declaresTitle(file) ? {...ARIA, title: 'title'} : ARIA;
		const out = [];
		const state = [];
		let dynClass = null,
			dynStyle = null,
			show = null;
		for (const p of n.props) {
			if (p.type === 6) {
				const v = p.value?.content;
				if (p.name === 'class') continue;
				if (p.name === 'style') {
					this.lib.add('css');
					out.push(['style', `css(${JSON.stringify(v)})`]);
					continue;
				}
				if (p.name === 'ref') {
					out.push(['ref', this.refSetter(v)]);
					continue;
				}
				if (ARIA_STATE[p.name]) {
					state.push(`${ARIA_STATE[p.name]}: ${v === 'true' || v === undefined}`);
					continue;
				}
				const name = aria[p.name] ?? (p.name.startsWith('data-') || p.name.startsWith('aria-') ? p.name : camel(p.name));
				if (!isComponent && /^aria-|^data-|^(tabindex|id|for|type)$/.test(p.name) && !aria[p.name] && !HTML[n.tag]) continue;
				out.push([name, v === undefined || (p.name === 'aria-hidden' && v === 'true') ? null : JSON.stringify(v), true]);
				continue;
			}
			const arg = p.arg?.content,
				exp = p.exp?.content,
				mods = (p.modifiers ?? []).map(m => m.content ?? m);
			if (p.name === 'bind') {
				if (!arg) {
					out.push(['...', this.exp(exp, scope)]);
					continue;
				}
				if (arg === 'key') continue;
				const e = this.exp(exp ?? camel(arg), scope);
				if (arg === 'class') dynClass = e;
				else if (arg === 'style') dynStyle = e;
				else if (arg === 'ref') out.push(['ref', e]);
				else if (ARIA_STATE[arg]) state.push(`${ARIA_STATE[arg]}: ${e}`);
				else if (!isComponent && /^aria-|^data-|^(tabindex|id|for|type)$/.test(arg) && !aria[arg] && !HTML[n.tag]) continue;
				else out.push([aria[arg] ?? (arg.startsWith('data-') || arg.startsWith('aria-') ? arg : camel(arg)), e]);
			} else if (p.name === 'on') {
				if (!arg) {
					out.push(['...', `/* v-on */ ${this.exp(exp, scope)}`]);
					continue;
				}
				let h = this.handler(exp, scope);
				if (/^key(down|up|press)$/.test(arg) && mods.length) {
					this.lib.add('onKeys');
					h = `onKeys(${JSON.stringify(mods.join('.'))}, ${h})`;
				}
				const name = isComponent || dom ? `on${pascal(arg)}` : HOST_EVENTS[arg];
				if (name) out.push([name, h]);
				else {
					this.todo++;
					out.push([`/* TODO(nsh) @${arg} */`, null]);
				}
			} else if (p.name === 'model') {
				const prop = arg ? camel(arg) : 'modelValue';
				const target = this.exp(exp, scope);
				const set = this.exp(`${exp} = $value`, new Map([...scope, ['$value', '$value']]), true);
				out.push(
					[prop, target],
					[
						`onUpdate${pascal(prop)}`,
						`($value: any) => { ${mods.includes('number') ? set.replace(/\$value$/, "($value === '' ? '' : Number($value))") : mods.includes('trim') ? set.replace(/\$value$/, '$value.trim()') : set}; }`,
					]
				);
			} else if (p.name === 'show') show = this.exp(exp, scope);
			else if (p.name === 'html') out.push(['html', this.exp(exp, scope)]);
			else if (p.name === 'focus') out.push(['autofocus', null]);
			else if (p.name === 'text') out.push(['text', this.exp(exp, scope)]);
			else if (!['if', 'else', 'else-if', 'for', 'slot', 'once', 'memo', 'cloak'].includes(p.name)) {
				this.todo++;
				out.push([`/* TODO(nsh) v-${p.name}${exp ? `=${exp.replaceAll('*/', '')}` : ''} */`, null]);
			}
		}
		if (state.length) out.push(['accessibilityState', `{${state.join(', ')}}`]);
		if (dynStyle) {
			this.lib.add('css');
			const s = out.find(o => o[0] === 'style');
			if (s) s[1] = `[${s[1]}, css(${dynStyle})]`;
			else out.push(['style', `css(${dynStyle})`]);
		}
		if (show) out.push(['classList', `{hidden: !(${show})}`]);
		return {out, dynClass};
	}
	cutOff(n) {
		return n.type === 1 && (this.staticClass(n).some(t => /^(truncate|whitespace-nowrap)$/.test(t)) || n.children.some(c => this.cutOff(c)));
	}
	wide(scroll) {
		return scroll && SCROLL.exec(scroll)[2] === '-x';
	}
	refSetter(name) {
		return `(el: any) => { ${this.bindings[name] ? ((this.dom = true), `${name}.value = dom(el)`) : `/* ref ${name} */`}; }`;
	}
	classAttr(list, dyn, extra) {
		const s = list.join(' ');
		if (!dyn && !extra) return s ? ` class="${s}"` : '';
		this.names.cx = true;
		return ` class={cx(${[s && JSON.stringify(s), dyn, extra].filter(Boolean).join(', ')})}`;
	}
	printAttrs(all) {
		const out = [];
		for (const attr of all) {
			const same = /^on[A-Z]/.test(attr[0]) && out.find(o => o[0] === attr[0]);
			if (!same) out.push([...attr]);
			else {
				this.lib.add('allKeys');
				same[1] = `allKeys(${same[1]}, ${attr[1]})`;
			}
		}
		return out.map(([k, v, lit]) => (k === '...' ? ` {...${v}}` : v === null ? ` ${k}` : lit && !/[\\{}]|&/.test(v) ? ` ${k}=${v}` : ` ${k}={${v}}`)).join('');
	}
	component(n, scope, ctx, comp) {
		const {out, dynClass} = this.attrs(n, scope, true, undefined, comp?.file);
		let tag = n.tag;
		if (n.tag === 'component') {
			tag = 'Dynamic';
			this.lib.add('Dynamic');
		} else tag = this.use(comp, pascal(n.tag));
		const cls = this.staticClass(n);
		if (comp?.file) {
			const set = usage.get(comp.file) ?? usage.set(comp.file, new Set()).get(comp.file);
			if (cls.length || dynClass || ctx.parent) set.add('class');
			for (const [k] of out) if (['testID', 'style', 'onClick', 'accessibilityLabel', 'classList'].includes(k)) set.add(k);
		}
		const list = comp?.file || comp?.kit ? [...(ctx.parent && !cls.some(t => /^(shrink|flex-(1|none|auto|initial))/.test(t)) && !comp.icon ? [] : []), ...cls] : cls;
		let attrs = this.classAttr(this.borderFix(list), dynClass) + this.printAttrs(out);
		const slots = n.children.filter(c => c.type === 1 && c.tag === 'template' && this.dir(c, 'slot'));
		const rest = n.children.filter(c => !slots.includes(c) && c.type !== 3);
		const flow = this.layoutClass(n).some(t => /^(inline-)?(flex|grid)$/.test(t)) ? 'items' : (KIT_FLOW[tag] ?? (tag.startsWith('Shad') ? 'block' : 'items'));
		const slot = flow === 'row' ? {parent: 'row'} : flow === 'items' ? {parent: null, items: true} : {parent: null};
		if (ctx.inText && INLINE_COMPONENTS.has(n.tag) && n.tag === 'NuxtLink' && n.children.every(c => this.isInline(c)) && !cls.some(t => DISPLAY.test(t)))
			attrs += ' inline';
		const fn = (dir, kids, conditional) => {
			const inner = new Map(scope);
			let param = '()';
			if (dir?.exp) (this.pattern(dir.exp.content, 'slot', inner), (param = '(slot: any)'));
			const body = this.children(kids, inner, slot);
			const f = `${param} => (${this.wrap(body || '<></>')})`;
			return conditional ? `${this.exp(conditional.exp.content, scope)} ? ${f} : undefined` : f;
		};
		let def = '';
		for (const s of slots) {
			const d = this.dir(s, 'slot');
			const name = d.arg?.content ?? 'default';
			if (d.arg && !d.arg.isStatic) {
				this.todo++;
				this.lib.add('slotName');
				attrs += ` {...{[slotName(${this.exp(name, scope)})]: ${fn(d, s.children)}}}`;
				continue;
			}
			if (name === 'default') def = d.exp ? `{${fn(d, s.children, this.dir(s, 'if'))}}` : this.children(s.children, scope, slot);
			else attrs += ` ${camel(name)}Slot={${fn(d, s.children, this.dir(s, 'if'))}}`;
		}
		const own = this.dir(n, 'slot');
		if (rest.length) def = own?.exp ? `{${fn(own, rest)}}` : this.children(rest, scope, {...slot, asChild: n.props.some(p => /^as-?child$/i.test(p.name)) && n.tag});
		return def ? `<${tag}${attrs}>${def}</${tag}>` : `<${tag}${attrs} />`;
	}
	borderFix(list) {
		return list.some(t => BORDER_WIDTH.test(t)) && !list.some(t => BORDER_COLOR.test(t)) ? ['border-border', ...list] : list;
	}
	use(comp, tag) {
		const existing = [...this.components].find(([, c]) => c.key === comp.key);
		if (existing) return existing[0];
		this.components.set(tag, comp);
		return tag;
	}
	host(n, scope, ctx) {
		const cls = this.staticClass(n);
		const kids = n.children.filter(c => c.type !== 3);
		// CSS paints a positioned box over the static ones after it, NSH the later over the earlier.
		kids.forEach((kid, i) => {
			const placed = node => this.layoutClass(node).some(t => /^(absolute|relative|sticky|fixed|-?z-)/.test(t));
			const after = kids.slice(i + 1).filter(c => c.type === 1);
			if (
				kid.type === 1 &&
				!this.componentOf(kid.tag) &&
				this.staticClass(kid).includes('absolute') &&
				!this.staticClass(kid).some(t => /^z-/.test(t)) &&
				after.length &&
				!after.some(placed)
			) {
				kid.props.find(p => p.type === 6 && p.name === 'class').value.content += ' z-[1]';
			}
		});
		const layout = this.layoutClass(n);
		const flex = layout.some(t => /^(?:[a-z]+:)*(flex|inline-flex)$/.test(t));
		const grid = layout.some(t => /^(?:[a-z]+:)*(grid|inline-grid)$/.test(t));
		// A menu item or button hands its row layout to the element it is drawn as.
		const row = /Button$|MenuItem$/.test(ctx.asChild || '') && !flex && !grid;
		const col = layout.some(t => /^(?:[a-z]+:)*flex-col(-reverse)?$/.test(t));
		const inText = !!ctx.inText;
		const scroll = cls.find(t => SCROLL.test(t));
		const isText = !flex && !grid && !(scroll && !inText) && kids.some(c => this.hasText(c)) && kids.every(c => this.isInline(c));
		if (n.tag === 'pre' && scroll && !inText && !cls.some(t => /^whitespace-/.test(t))) cls.push('whitespace-nowrap');
		const markup = this.dir(n, 'html');
		const plain = !isText && !scroll && !(inText && this.isInline(n));
		const html = markup ? 'Markup' : (HTML[n.tag] ?? (plain && (ctx.asChild || this.dir(n, 'on')) ? 'HtmlDiv' : undefined));
		const {out, dynClass} = this.attrs(n, scope, false, !!html);
		const atom = inText && !this.isInline(n);
		let tag = html ?? (atom ? 'View' : isText || (inText && this.isInline(n)) ? 'Text' : scroll ? 'Scroll' : 'View');
		if (html) this.html.add(html);
		else this.nsh.add(tag);
		if (inText && n.tag === 'a' && !atom && !flex) out.push(['inline', null]);
		let list = fixClass(row && /MenuItem$/.test(ctx.asChild) ? [...cls, 'flex', 'items-center', 'gap-2'] : cls, {
			host: tag,
			parent: inText ? null : ctx.parent,
			root: ctx.root && !inText,
			tag: n.tag,
		});
		if (atom && tag === 'View' && !list.some(t => /^w-/.test(t))) list.unshift('w-fit');
		// An amount is one word, which a browser lets stick out of a narrow box and NSH breaks.
		if (tag === 'Text' && kids.length === 1 && kids[0].type === 5 && /^format(Money|Cost|Tokens|Compact|Number)\w*\(/.test(kids[0].content.loc.source.trim()))
			list.push('whitespace-nowrap');
		const gap = side =>
			tag === 'Text' && inText
				? list
						.filter(t => new RegExp(`^m[${side}x]-[\\d[]`).test(t))
						.map(t => `<${this.nshName('View')} class="h-0 ${t.replace(/^m\w/, 'w')}" />`)
						.join('')
				: '';
		const [before, after] = [gap('ls'), gap('re')];
		if (before || after) (this.nsh.add('View'), (list = list.filter(t => !/^m[lrxse]-[\d[]/.test(t))));
		let extra = null;
		if (ctx.root) {
			const u = usage.get(this.names.file) ?? new Set();
			if (u.has('class')) extra = `${this.propsVar}.class`;
			for (const [k, target] of [
				['testID', 'testID'],
				['style', 'style'],
				['onClick', html ? 'onClick' : 'onPress'],
				['accessibilityLabel', 'accessibilityLabel'],
				['classList', 'classList'],
			]) {
				if (!u.has(k) || out.some(o => o[0] === target) || (k === 'onClick' && this.names.emits.has('click')) || this.names.declared.has(k)) continue;
				out.push([target, `${this.propsVar}.${k}`]);
			}
		}
		if (n.tag === 'td' && this.cutOff(n)) out.push(['nowrap', null]);
		if (/^h[1-6]$/.test(n.tag)) out.push(['role', '"header"', true], ['accessibilityLevel', n.tag[1]]);
		if (['section', 'nav', 'main', 'article', 'aside', 'header', 'footer', 'p', 'ul', 'ol', 'li'].includes(n.tag) && !html)
			out.push(['web', `{element: "${n.tag}"}`]);
		let attrs;
		const isScroll = tag === 'Scroll';
		if (scroll && !html && tag !== 'Text') {
			const content = list.filter(t => CONTENT.test(t));
			list = list.filter(t => !CONTENT.test(t) && !SCROLL.test(t) && !/^overflow/.test(t) && t !== 'block');
			if (this.wide(scroll)) this.html.add('WideScroll');
			if (!flex && !grid) content.unshift('block');
			attrs = this.classAttr(list, dynClass, extra) + (content.length ? ` contentClass="${content.join(' ')}"` : '');
		} else
			attrs = this.classAttr(
				list.filter(t => !SCROLL.test(t)),
				dynClass,
				extra
			);
		attrs += this.printAttrs(out);
		const tagOut = isScroll && this.wide(scroll) ? 'WideScroll' : tag === 'Text' || tag === 'View' || isScroll ? this.nshName(tag) : tag;
		const childCtx = row
			? {parent: 'row'}
			: tag === 'Text' || (inText && !flex && !grid && !atom)
				? {inText: true}
				: {parent: flex ? (col ? 'col' : 'row') : grid ? 'grid' : null};
		const sizes = list.some(t => /^(text-(xs|sm|base|lg|xl|\[\d)|leading-)/.test(t));
		if (sizes) this.sized = (this.sized ?? 0) + 1;
		const body = kids.length ? this.children(kids, scope, childCtx) : '';
		if (sizes) this.sized--;
		const element = body.trim() ? `<${tagOut}${attrs}>${body}</${tagOut}>` : `<${tagOut}${attrs} />`;
		return before || after ? `<>${before}${element}${after}</>` : element;
	}

	// ------------------------------------------------------------ svg: drawn as a string, NSH has no vector element
	svg(n, scope) {
		this.html.add('Svg');
		const attr = (p, sc) => {
			if (p.type === 6)
				return p.name === 'class' ? ((this.svgClass = true), `\${svgClass(${JSON.stringify(p.value.content)})}`) : ` ${p.name}="${p.value?.content ?? ''}"`;
			if (p.name === 'bind' && p.arg && p.arg.content !== 'key') {
				const e = this.exp(p.exp?.content ?? camel(p.arg.content), sc);
				if (p.arg.content === 'class') return ((this.svgClass = true), `\${svgClass(${e})}`);
				return ` ${p.arg.content}="\${${e}}"`;
			}
			return '';
		};
		const listeners = (c, sc) => {
			const on = c.props.filter(p => p.type === 7 && p.name === 'on' && /^(click|mousemove)$/.test(p.arg.content));
			if (!on.length) return '';
			this.html.add('svgOn');
			return `\${svgOn({${on.map(p => `${p.arg.content}: ${this.handler(p.exp.content, sc)}`).join(', ')}})}`;
		};
		// v-else and v-else-if hold what the branches before them exclude.
		const drawAll = (children, sc) => {
			let before = [];
			return children
				.map(c => {
					if (c.type !== 1) return draw(c, sc);
					const test = this.dir(c, 'if') ?? this.dir(c, 'else-if');
					const other = this.dir(c, 'else-if') ?? this.dir(c, 'else');
					if (!other) before = [];
					const conds = [...before.map(e => `!(${e})`), ...(test ? [`(${this.exp(test.exp.content, sc)})`] : [])];
					if (test) before = [...before, this.exp(test.exp.content, sc)];
					return draw(c, sc, conds.join(' && '));
				})
				.join('');
		};
		const draw = (c, sc, cond = '') => {
			if (c.type === 2) return c.content.replaceAll('`', '\\`');
			if (c.type === 5) return `\${svgText(${this.exp(c.content.content, sc)})}`;
			if (c.type !== 1) return '';
			const vfor = this.dir(c, 'for');
			let inner = sc;
			let open = '',
				close = '';
			if (vfor) {
				inner = new Map(sc);
				const {source, value, key, index} = vfor.forParseResult;
				const names = extractIdentifiers(parseTs(`((${value.content}) => {})`).body[0].expression.params[0]).map(i => i.name);
				names.forEach(x => inner.set(x, x));
				const idx = (index ?? key)?.content;
				if (idx) inner.set(idx, idx);
				open = `\${each(${this.exp(source.content, sc)}).map((${value.content}: any${idx ? `, ${idx}: number` : ''}) => \``;
				close = `\`).join('')}`;
				this.lib.add('each');
			}
			const kids = drawAll(c.children, inner);
			let body = c.tag === 'template' ? kids : `<${c.tag}${c.props.map(p => attr(p, inner)).join('')}${listeners(c, inner)}>${kids}</${c.tag}>`;
			if (cond) body = `\${${cond} ? \`${body}\` : ''}`;
			return open + body + close;
		};
		const props = n.props.filter(p => !(p.type === 6 && p.name === 'class') && !(p.type === 7 && (p.name !== 'bind' || p.arg?.content === 'class')));
		const isRootAttr = p =>
			/^(viewBox|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|width|height|xmlns|preserveAspectRatio)$/i.test(
				p.type === 6 ? p.name : (p.arg?.content ?? '')
			);
		const root = props
			.filter(isRootAttr)
			.map(p => attr(p, scope))
			.join('');
		const {out, dynClass} = this.attrs({...n, props: n.props.filter(p => !isRootAttr(p))}, scope, false);
		const markup = `<svg xmlns="http://www.w3.org/2000/svg"${root.replace(/ xmlns="[^"]*"/, '')}>${drawAll(n.children, scope)}</svg>`;
		if (/svgText\(/.test(markup)) this.svgText = true;
		return `<Svg${this.classAttr(this.staticClass(n), dynClass)}${this.printAttrs(out)} markup={\`${markup}\`} />`;
	}
}

// ---------------------------------------------------------------- SFC
const VUE_API = ['ref', 'shallowRef', 'computed', 'reactive', 'toRef', 'customRef'];
const NSH_NAMES = ['View', 'Text', 'Scroll'];
function transformSfc(feFile) {
	const inFe = relative(FE, feFile);
	const outFile = join(OUT, inFe.replace(/\.vue$/, '.tsx'));
	const source = readFileSync(feFile, 'utf8');
	const {descriptor} = parse(source, {filename: feFile});
	const script = descriptor.scriptSetup?.content ?? '';
	const plainScript = descriptor.script?.content ?? '';
	const program = parseTs(script);
	const s = new MagicString(script);
	const copy = new MagicString(script);
	const hoisted = [],
		imports = [];
	const names = {emit: null, plain: new Set(), conflicts: new Set(), file: inFe, emits: new Set(), declared: new Set(), cx: false};
	const libs = new Set();
	const known = declared(program);
	if (plainScript) declared(parseTs(plainScript)).forEach(n => (known.add(n), names.plain.add(n)));
	const text = n => script.slice(n.start, n.end);
	let propsType = '',
		propsVar = 'props',
		defaults = null,
		meta = '',
		renamed = false;
	const nameOf = autoName(inFe);
	const macro = (call, decl, stmt) => {
		const callee = call?.type === 'CallExpression' && call.callee.name;
		if (callee === 'withDefaults') {
			propsType = call.arguments[0].typeParameters ? text(call.arguments[0].typeParameters.params[0]) : '';
			defaults = text(call.arguments[1]);
			if (decl) propsVar = decl.id.name;
			const code = `const ${propsVar} = withDefaults(__props, ${defaults});`;
			s.overwrite(stmt.start, stmt.end, code);
			copy.overwrite(stmt.start, stmt.end, `const ${propsVar} = {}`);
			renamed = true;
			libs.add('withDefaults');
			return true;
		}
		if (callee === 'defineProps') {
			propsType = call.typeParameters ? text(call.typeParameters.params[0]) : '';
			if (decl?.id.type === 'Identifier') propsVar = decl.id.name;
			s.remove(stmt.start, stmt.end);
			copy.remove(stmt.start, stmt.end);
			return true;
		}
		if (callee === 'defineEmits') {
			visit(call.typeParameters, n => {
				if (n.type === 'TSPropertySignature') names.emits.add(n.key.name ?? n.key.value);
				if (n.type === 'TSLiteralType' && n.literal.type === 'StringLiteral') names.emits.add(n.literal.value);
			});
			libs.add('useEmit');
			names.emit = decl?.id.name ?? 'emit';
			s.overwrite(stmt.start, stmt.end, `const ${names.emit} = useEmit(PROPS);`);
			copy.overwrite(stmt.start, stmt.end, `const ${names.emit} = () => {}`);
			return true;
		}
		if (callee === 'defineModel') {
			libs.add('useModel');
			const a = call.arguments;
			const named = a[0]?.type === 'StringLiteral';
			const opts = named ? a[1] : a[0];
			const type = call.typeParameters ? `<${text(call.typeParameters.params[0])}>` : '<any>';
			s.overwrite(call.start, call.end, `useModel${type}(PROPS, ${named ? text(a[0]) : "'modelValue'"}${opts ? `, ${text(opts)}` : ''})`);
			copy.overwrite(call.start, call.end, 'ref()');
			return true;
		}
		if (callee === 'defineExpose') {
			libs.add('expose');
			s.overwrite(call.start, call.end, `expose(PROPS, ${call.arguments[0] ? text(call.arguments[0]) : '{}'})`);
			copy.remove(stmt.start, stmt.end);
			return true;
		}
		if (callee === 'definePageMeta') {
			meta = `export const meta: any = ${text(call.arguments[0])};`;
			s.remove(stmt.start, stmt.end);
			copy.remove(stmt.start, stmt.end);
			return true;
		}
		if (callee === 'defineOptions' || callee === 'defineSlots') {
			s.remove(stmt.start, stmt.end);
			copy.remove(stmt.start, stmt.end);
			return true;
		}
		return false;
	};
	const importStmts = p => p.body.filter(n => n.type === 'ImportDeclaration');
	const kitNames = new Set();
	const localComponents = new Map(),
		iconNames = new Set(),
		importedNames = new Set();
	const takeImport = (n, src) => {
		const spec = n.source.value;
		const to = resolveSpec(spec, feFile, outFile);
		for (const i of n.specifiers) {
			importedNames.add(i.local.name);
			if (NSH_NAMES.includes(i.local.name)) names.conflicts.add(i.local.name);
			if (spec === 'lucide-vue-next' && n.importKind !== 'type') iconNames.add(i.imported?.name ?? i.local.name);
			if (spec === 'reka-ui' || /components\/ui\//.test(spec)) kitNames.add(i.local.name);
			else if (spec.endsWith('.vue')) {
				const abs = /^[~@]\//.test(spec) ? join(FE, spec.slice(2)) : resolve(dirname(feFile), spec);
				localComponents.set(i.local.name, {key: i.local.name, file: relative(FE, abs), local: true});
			} else localComponents.set(i.local.name, {key: i.local.name, local: true, kit: true, icon: spec === 'lucide-vue-next'});
		}
		if (to === null) return;
		imports.push(src.slice(n.start, n.source.start) + `'${to}';`);
	};
	for (const n of importStmts(program)) {
		takeImport(n, script);
		s.remove(n.start, n.end);
	}
	if (plainScript) {
		const p = parseTs(plainScript);
		const ps = new MagicString(plainScript);
		for (const n of importStmts(p)) (takeImport(n, plainScript), ps.remove(n.start, n.end));
		hoisted.push(ps.toString().trim());
	}
	for (const n of program.body) {
		if (/^TS(Interface|TypeAlias)/.test(n.type) || (n.type === 'ExportNamedDeclaration' && /^TS/.test(n.declaration?.type ?? ''))) {
			hoisted.push(text(n));
			s.remove(n.start, n.end);
		} else if (n.type === 'VariableDeclaration') {
			for (const d of n.declarations) {
				if (macro(d.init, d, n)) continue;
				if (
					d.init?.type === 'CallExpression' &&
					/^(use\w*Store|useRoute|useRouter|useNuxtApp|useRuntimeConfig)$/.test(d.init.callee.name ?? '') &&
					d.id.type === 'Identifier'
				)
					names.plain.add(d.id.name);
			}
		} else if (n.type === 'ExpressionStatement') macro(n.expression, null, n);
	}
	if (/^\{/.test(propsType)) visit(parseTs(`type X = ${propsType}`).body, n => n.type === 'TSPropertySignature' && names.declared.add(n.key.name ?? n.key.value));
	let bindings = {};
	if (script) {
		const usedApi = VUE_API.filter(a => !importedNames.has(a));
		const src = `<script setup lang="ts">import {${usedApi.join(',')}} from 'vue';\n${copy.toString()}</script><template><div/></template>`;
		bindings = {...compileScript(parse(src, {filename: feFile}).descriptor, {id: 'x'}).bindings};
		for (const a of usedApi) delete bindings[a];
	}
	const root = renamed ? '__props' : propsVar;
	const componentOf = tag => {
		const p = pascal(tag);
		const local = localComponents.get(tag) ?? localComponents.get(p);
		if (local) return local;
		if (kitNames.has(tag)) return {key: tag, local: true, kit: true};
		if (autoComponents.has(p)) {
			const f = autoComponents.get(p);
			return f.startsWith('components/ui/') ? {key: p, kit: true} : {key: p, file: f};
		}
		if (/^(NuxtLink|NuxtPage|NuxtLayout|RouterLink|VueFlow|Background|Handle)$/.test(p)) return {key: p, nuxt: true};
		if (/^[A-Z]/.test(tag)) return {key: p, unknown: true};
		return null;
	};
	const t = new Template(bindings, importedNames, propsVar, componentOf, names);
	const rootNodes = (descriptor.template?.ast.children ?? []).filter(n => n.type !== 3 && !(n.type === 2 && !n.content.trim()));
	const elRoots = rootNodes.filter(n => n.type === 1 && !t.dir(n, 'else') && !t.dir(n, 'else-if'));
	let jsx = t.children(rootNodes, new Map(), {parent: null, root: elRoots.length === 1});
	jsx = t.wrap(jsx || '<></>');

	const {values, types} = autoUses(program, known);
	t.used.forEach(n => values.add(n));
	['definePageMeta', 'defineProps', 'withDefaults', 'defineEmits', 'defineModel', 'defineExpose'].forEach(n => values.delete(n));
	const head = [];
	const nsh = NSH_NAMES.filter(n => t.nsh.has(n)).map(n => (names.conflicts.has(n) ? `${n} as Nsh${n}` : n));
	if (nsh.length) head.push(`import {${nsh.join(', ')}} from 'nsh';`);
	t.lib.forEach(l => libs.add(l));
	const toLib = f => rel(outFile, join(OUT, f));
	const libNames = [...libs].filter(l => !importedNames.has(l) && !values.has(l));
	if (libNames.length) head.push(`import {${libNames.join(', ')}} from '${toLib('lib/vue')}';`);
	if (t.dom) head.push(`import {dom} from '${toLib('lib/dom')}';`);
	if (t.teleport) head.push(`import {Teleport} from '${toLib('lib/teleport')}';`);
	if (names.cx) head.push(`import {cx} from '${toLib('lib/utils')}';`);
	const html = [...t.html, ...(t.svgClass ? ['svgClass'] : []), ...(t.svgText ? ['svgText'] : [])];
	if (html.length) head.push(`import {${html.join(', ')}} from '${toLib('ui/html')}';`);
	const kit = [],
		nuxt = [];
	for (const [tag, c] of t.components) {
		if (c.local) continue;
		if (c.kit) kit.push(tag);
		else if (tag === inFe.match(/([^/]+)\.vue$/)[1]) hoisted.push(`const ${tag} = ${nameOf};`);
		else if (c.nuxt || c.unknown) nuxt.push(tag);
		else head.push(`import ${tag} from '${rel(outFile, join(OUT, c.file.replace(/\.vue$/, '')))}';`);
	}
	if (kit.length) head.push(`import {${kit.join(', ')}} from '${toLib('ui')}';`);
	if (nuxt.length) head.push(`import {${nuxt.join(', ')}} from '${toLib('lib/nuxt')}';`);
	iconNames.forEach(i => iconsUsed.add(i));
	head.push(...imports, ...importLines(values, feFile, outFile), ...importLines(types, feFile, outFile, true));
	const body = s.toString().replaceAll('PROPS', root).replaceAll('import.meta.client', 'true').replaceAll('import.meta.server', 'false').trim();
	const paramType = propsType ? `(${propsType}) & ComponentProps` : 'ComponentProps';
	head.push(`import type {ComponentProps} from '${toLib('lib/vue')}';`);
	const code =
		[head.join('\n'), hoisted.join('\n\n'), meta, `export default function ${nameOf}(${root}: ${paramType}) {\n${body}\n\nreturn (\n${jsx}\n);\n}`]
			.filter(Boolean)
			.join('\n\n') + '\n';
	write(outFile, code);
	return t.todo;
}
function autoName(inFe) {
	const n = [...autoComponents].find(([, f]) => f === inFe)?.[0];
	return (
		n ??
		pascal(
			inFe
				.replace(/\.vue$/, '')
				.replace(/[[\]]/g, '')
				.replace(/[/.]+/g, '-')
		).replace(/^Components/, '')
	);
}

// Written by hand: a drag and drop list, which has no counterpart to port.
const HAND = new Set(['components/settings/SortableList.tsx']);
const iconsUsed = new Set(['OctagonX', 'PanelLeft']);
let dry = false;
const written = [];
function write(file, code) {
	if (dry) return;
	if (HAND.has(relative(OUT, file))) return;
	if (existsSync(file) && !force) return console.warn(`kept ${relative(OUT, file)} (edited by hand; --force overwrites)`);
	mkdirSync(dirname(file), {recursive: true});
	writeFileSync(file, code);
	written.push(file);
}

// ---------------------------------------------------------------- run
const tsFiles = ['stores', 'composables', 'lib', 'plugins']
	.flatMap(d => walkDir(join(FE, d)))
	.filter(f => f.endsWith('.ts') && !/\.test\.ts$|lib\/utils\.ts$|csp\.server/.test(f));
for (const f of walkDir(join(FE, 'utils')).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
	const p = parseTs(readFileSync(f, 'utf8'));
	const imports = p.body.filter(n => n.type === 'ImportDeclaration' && n.importKind !== 'type').map(n => n.source.value);
	if (/\bwindow\.location\b/.test(readFileSync(f, 'utf8')) || autoUses(p, declared(p)).values.size || imports.some(i => /^[~@]\/|^vue$|^\.\//.test(i)))
		(copiedUtils.add(relative(FE, f)), tsFiles.push(f));
}
const sfcs = ['app.vue', ...['layouts', 'pages', 'components'].flatMap(d => walkDir(join(FE, d)).map(f => relative(FE, f)))]
	.filter(f => f.endsWith('.vue') && !f.startsWith('components/ui/'))
	.map(f => join(FE, f));
dry = true;
for (const f of sfcs) transformSfc(f); // first pass: which attributes each component is given
dry = false;
const wanted = f => !only.length || only.some(o => relative(FE, f).includes(o));
let todos = 0;
for (const f of tsFiles.filter(wanted)) {
	transformTs(f);
	for (const m of readFileSync(f, 'utf8').matchAll(/import \{([^}]+)\} from 'lucide-vue-next'/g))
		m[1].split(',').forEach(n => iconsUsed.add(n.trim().split(' as ')[0]));
}
for (const f of sfcs.filter(wanted)) {
	const n = transformSfc(f);
	todos += n;
	if (n) console.log(`${String(n).padStart(3)} to do  ${relative(FE, f)}`);
}
if (!only.length) {
	const dir = join(FE, 'node_modules/lucide-vue-next/dist/esm');
	const index = readFileSync(join(dir, 'lucide-vue-next.js'), 'utf8');
	const lines = [...iconsUsed]
		.filter(n => /^[A-Z]/.test(n))
		.sort()
		.map(n => {
			const file = index.match(new RegExp(`(?:default as |, |\\{ )${n}\\b[^\\n]*from '\\./(icons/[^']+)'`))?.[1];
			if (!file) return `// missing icon ${n}`;
			const nodes = eval(readFileSync(join(dir, file), 'utf8').match(/createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/)[1]);
			const svg = nodes
				.map(
					([tag, a]) =>
						`<${tag}${Object.entries(a)
							.filter(([k]) => k !== 'key')
							.map(([k, v]) => ` ${k}="${v}"`)
							.join('')}/>`
				)
				.join('');
			return `export const ${n} = icon('${svg}');`;
		});
	write(
		join(OUT, 'lib/icons.ts'),
		`// Lucide's outlines, copied by scripts/sfc-to-nsh.mjs from lucide-vue-next (ISC license)\nimport {icon} from './icon';\n\n${lines.join('\n')}\n`
	);
	const pages = walkDir(join(FE, 'pages'))
		.map(f => relative(join(FE, 'pages'), f).replace(/\.vue$/, ''))
		.sort();
	const route = p => '/' + p.replace(/(^|\/)index$/, '').replace(/\[(\w+)\]/g, ':$1');
	write(
		join(OUT, 'routes.ts'),
		`// One entry per file of pages/, as Nuxt derives them; a page whose path is another's directory wraps it.\nexport const routes = [\n${pages.map(p => `\t{path: '${route(p)}', file: '${p}', load: () => import('./pages/${p}')},`).join('\n')}\n];\n`
	);
}
console.log(`${written.length} files, ${todos} TODO(nsh) marks`);
