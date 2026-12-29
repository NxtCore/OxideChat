// Sanitized HTML (markdown, icons) drawn with NSH views: @tailwindcss/typography's measures and the
// .chat-prose overrides of legacy/assets/css/tailwind.css.
import {cleanup, Scroll, signal, Text, untracked, View} from 'nsh';
import type {JSX} from 'nsh';
import {window} from '../lib/browser';
import {cx, raw} from '../lib/utils';
import {css} from '../lib/vue';
import {domEvent, HtmlImg, HtmlTable, HtmlTbody, HtmlTd, HtmlTh, HtmlThead, HtmlTr, Svg, WideScroll} from './html';

type El = any;
/** Measures of one prose size, in em of the element they belong to: font size, line height, top and bottom margin. */
type Block = [size: number, line: number, top: number, bottom: number];
interface Scale {
	size: number;
	line: number;
	blocks: Record<string, Block>;
	list: number;
	item: number;
	quote: number;
	code: number;
	cell: [x: number, head: number, y: number];
}

const SM: Scale = {
	size: 14,
	line: 24 / 14,
	blocks: {
		P: [1, 24 / 14, 16 / 14, 16 / 14],
		H1: [30 / 14, 1.2, 0, 24 / 30],
		H2: [20 / 14, 1.4, 1.6, 0.8],
		H3: [18 / 14, 28 / 18, 28 / 18, 8 / 18],
		H4: [1, 20 / 14, 20 / 14, 8 / 14],
		UL: [1, 24 / 14, 16 / 14, 16 / 14],
		OL: [1, 24 / 14, 16 / 14, 16 / 14],
		LI: [1, 24 / 14, 4 / 14, 4 / 14],
		BLOCKQUOTE: [1, 24 / 14, 24 / 18, 24 / 18],
		PRE: [12 / 14, 20 / 12, 20 / 12, 20 / 12],
		TABLE: [12 / 14, 1.5, 24 / 14, 24 / 14],
		HR: [1, 1, 40 / 14, 40 / 14],
		IMG: [1, 1, 24 / 14, 24 / 14],
	},
	list: 22 / 14,
	item: 6 / 14,
	quote: 20 / 18,
	code: 12 / 14,
	cell: [1, 8 / 12, 8 / 12],
};
const BASE: Scale = {
	size: 16,
	line: 1.75,
	blocks: {
		P: [1, 1.75, 1.25, 1.25],
		H1: [36 / 16, 40 / 36, 0, 32 / 36],
		H2: [1.5, 32 / 24, 2, 1],
		H3: [1.25, 1.6, 1.6, 0.6],
		H4: [1, 1.5, 1.5, 0.5],
		UL: [1, 1.75, 1.25, 1.25],
		OL: [1, 1.75, 1.25, 1.25],
		LI: [1, 1.75, 0.5, 0.5],
		BLOCKQUOTE: [1, 1.75, 1.6, 1.6],
		PRE: [14 / 16, 24 / 14, 24 / 14, 24 / 14],
		TABLE: [14 / 16, 24 / 14, 2, 2],
		HR: [1, 1, 3, 3],
		IMG: [1, 1, 2, 2],
	},
	list: 26 / 16,
	item: 6 / 16,
	quote: 1,
	code: 14 / 16,
	cell: [8 / 14, 8 / 14, 8 / 14],
};

function chat(scale: Scale): Scale {
	const blocks = {...scale.blocks};
	for (const tag of Object.keys(blocks)) {
		const [size, line] = blocks[tag];
		const [top, bottom] = tag === 'LI' ? [0.15, 0.15] : /^H\d$/.test(tag) ? [1.1, 0.4] : tag === 'IMG' ? blocks[tag].slice(2) : [0.6, 0.6];
		blocks[tag] = [size, /^(H\d|PRE|TABLE)$/.test(tag) ? line : 1.6, top, bottom];
	}
	return {...scale, line: 1.6, blocks};
}

/** `text-xs` on prose: its font size and line height, which the blocks without their own inherit. */
function plain(scale: Scale): Scale {
	const blocks = {...scale.blocks};
	for (const tag of ['P', 'UL', 'OL', 'LI', 'BLOCKQUOTE']) blocks[tag] = [1, 16 / 12, blocks[tag][2], blocks[tag][3]];
	return {...scale, size: 12, line: 16 / 12, blocks};
}

const INLINE = /^(#text|A|B|STRONG|I|EM|S|DEL|CODE|SPAN|BR|SUB|SUP|SMALL|KBD|MARK|U|INPUT|CITE|Q|TIME|LABEL)$/;
const inline = (node: El) => INLINE.test(node.nodeName) || (node.nodeName === 'BUTTON' && node.parentNode?.nodeName !== 'DIV');
const kids = (node: El): El[] => Array.from(node.childNodes as El[]).filter(child => child.nodeType === 1 || child.nodeType === 3);

interface Draw {
	margins: WeakMap<El, [number, number]>;
	scale: Scale | null;
	press: (element: El) => boolean;
	color: string;
}

// Tailwind Typography's own greys, which the web app's Markdown keeps.
const STRONG = 'text-gray-900 dark:text-white';

function follow(element: El, draw: Draw) {
	if (draw.press(element)) return;
	const href = element.getAttribute('href');
	if (href) window.open(href, element.getAttribute('target') ?? '_blank', 'noopener');
}

/** The text of an inline node and what is in it. `space` collapses white space as a browser does. */
function spans(nodes: El[], draw: Draw, keep = false): JSX.Element[] {
	return nodes.map(node => {
		if (node.nodeType === 3) return keep ? node.data.replace(/\t/g, '    ') : node.data.replace(/[ \t\n\r]+/g, ' ');
		const own = cx(node.getAttribute('class') ?? '').replace(/(^|\s)(inline|stream-\S+|not-prose)(?=\s|$)/g, ' ');
		const style = css(node.getAttribute('style') ?? '');
		const inner = () => spans(kids(node), draw, keep);
		switch (node.nodeName) {
			case 'BR':
				return '\n';
			case 'INPUT':
				return (
					<View
						class={cx(
							'size-[13px] rounded-[2.5px] border border-input mr-1 items-center justify-center',
							node.hasAttribute('checked') ? 'bg-primary border-primary' : ''
						)}
						role='checkbox'
						accessibilityState={{checked: node.hasAttribute('checked'), disabled: true}}
					/>
				);
			case 'IMG':
				return <HtmlImg src={node.getAttribute('src')} alt={node.getAttribute('alt') ?? ''} class={cx('max-w-full', own)} />;
			case 'SVG':
			case 'svg':
				return <Svg markup={node.outerHTML} class={own} />;
			case 'BUTTON':
				return <MarkupButton node={node} draw={draw} />;
			case 'A':
				return (
					<Text
						role='link'
						class={cx(draw.scale ? `font-medium underline ${STRONG}` : '', own)}
						style={style}
						accessibilityLabel={node.getAttribute('aria-label') ?? undefined}
						onPress={() => follow(node, draw)}
					>
						{inner()}
					</Text>
				);
			case 'B':
			case 'STRONG':
				return (
					<Text class={cx('font-semibold', draw.scale ? STRONG : '', own)} style={style}>
						{inner()}
					</Text>
				);
			case 'I':
			case 'EM':
			case 'CITE':
				return (
					<Text class={cx('italic', own)} style={style}>
						{inner()}
					</Text>
				);
			case 'S':
			case 'DEL':
				return (
					<Text class={cx('line-through', own)} style={style}>
						{inner()}
					</Text>
				);
			case 'U':
				return (
					<Text class={cx('underline', own)} style={style}>
						{inner()}
					</Text>
				);
			case 'CODE':
				if (keep || !draw.scale)
					return (
						<Text class={cx('font-mono', own)} style={style}>
							{inner()}
						</Text>
					);
				return (
					<Text class={cx('font-mono font-semibold', STRONG, own)} style={[{fontSize: Math.round(draw.scale.size * draw.scale.code * 100) / 100}, style]}>
						{inner()}
					</Text>
				);
			case 'SUP':
			case 'SUB':
			case 'SMALL':
				return (
					<Text class={own} style={[{fontSize: (draw.scale?.size ?? 14) * 0.75}, style]}>
						{inner()}
					</Text>
				);
			default:
				return (
					<Text class={own} style={style}>
						{inner()}
					</Text>
				);
		}
	});
}

function MarkupButton(props: {node: El; draw: Draw}): JSX.Element {
	const {node, draw} = props;
	return (
		<View
			role='button'
			focusable
			class={cx('border-border', node.getAttribute('class'))}
			accessibilityLabel={node.getAttribute('aria-label') ?? undefined}
			accessibilityHint={node.getAttribute('title') ?? undefined}
			onPress={() => draw.press(node)}
		>
			{spans(
				kids(node).filter(child => child.nodeType === 1 || child.data.trim()),
				draw
			)}
		</View>
	);
}

const px = (value: number) => Math.round(value * 1000) / 1000;

/** Margins as they are after CSS collapses a block's with its first and last child's. */
function margins(node: El, draw: Draw, size: number): [top: number, bottom: number] {
	if (node.nodeType === 3 || !draw.scale) return node.getAttribute?.('class')?.includes('my-4') ? [16, 16] : [0, 0];
	if (/\[&>pre\]:m-0/.test(node.getAttribute('class') ?? '')) return [0, 0];
	const cached = draw.margins.get(node);
	if (cached) return cached;
	const block = draw.scale.blocks[node.nodeName];
	if (/(^|\s)my-4(\s|$)/.test(node.getAttribute('class') ?? '')) return [16, 16];
	const em = size * (block?.[0] ?? 1);
	let [top, bottom] = [(block?.[2] ?? 0) * em, (block?.[3] ?? 0) * em];
	if (/^(UL|OL|LI|DIV|SECTION)$/.test(node.nodeName)) {
		const inside = kids(node).filter(child => child.nodeType === 1 || child.data.trim());
		const [first, last] = [inside[0], inside[inside.length - 1]];
		if (first && !inline(first)) top = Math.max(top, margins(first, draw, em)[0]);
		if (last && !inline(last)) bottom = Math.max(bottom, margins(last, draw, em)[1]);
	}
	const result: [number, number] = [top, bottom];
	draw.margins.set(node, result);
	return result;
}

/** The blocks of an element: runs of inline nodes become one paragraph of text each. */
function blocks(parent: El, draw: Draw, size: number, text: any, textClass = ''): JSX.Element[] {
	const out: JSX.Element[] = [];
	let run: El[] = [];
	let above: number | null = null;
	const gap = (top: number) => (above === null ? 0 : px(Math.max(above, top)));
	const flush = () => {
		const nodes = run;
		run = [];
		if (!nodes.some(node => node.nodeType === 1 || node.data.trim())) return;
		const trimmed = nodes.slice();
		out.push(
			<Text class={cx('select-text shrink', draw.color, textClass)} style={[text, {marginTop: gap(0)}]}>
				{spans(trim(trimmed), draw)}
			</Text>
		);
		above = 0;
	};
	for (const node of kids(parent)) {
		if (inline(node)) {
			run.push(node);
			continue;
		}
		flush();
		const [top, bottom] = margins(node, draw, size);
		out.push(block(node, draw, size, gap(top)));
		above = bottom;
	}
	flush();
	return out;
}

/** Drops the white space at the two ends of a paragraph. */
function trim(nodes: El[]): El[] {
	const list = nodes.filter((node, index) => node.nodeType === 1 || node.data.trim() || (index > 0 && index < nodes.length - 1));
	const end = (node: El, pattern: RegExp) => (node?.nodeType === 3 ? {nodeType: 3, nodeName: '#text', data: node.data.replace(pattern, '')} : node);
	if (list.length) list[0] = end(list[0], /^\s+/);
	if (list.length) list[list.length - 1] = end(list[list.length - 1], /\s+$/);
	return list;
}

function block(node: El, draw: Draw, parentSize: number, marginTop: number): JSX.Element {
	const {scale} = draw;
	const own = node.getAttribute('class') ?? '';
	const measure = scale?.blocks[node.nodeName];
	const size = parentSize * (measure?.[0] ?? 1);
	const text = scale ? {fontSize: px(size), lineHeight: px(size * (measure?.[1] ?? scale.line))} : undefined;
	const space = {marginTop};
	const element = node.nodeName;
	if (element === 'svg') return <Svg markup={node.outerHTML} class={own} style={space} />;
	if (element === 'IMG') return <HtmlImg src={node.getAttribute('src')} alt={node.getAttribute('alt') ?? ''} class={cx('max-w-full', own)} style={space} />;
	if (element === 'BUTTON') return <MarkupButton node={node} draw={draw} />;
	if (element === 'HR') return <View class='h-px bg-border' style={space} />;
	if (element === 'PRE') {
		const inWrapper = !!node.closest('.code-block-wrapper');
		return (
			<Scroll horizontal class={inWrapper ? '' : 'rounded-md bg-popover'} contentClass={inWrapper ? 'p-4' : 'px-4 py-3'} style={space}>
				<Text
					class={cx(
						'select-text font-mono whitespace-pre',
						inWrapper ? cx('text-sm text-popover-foreground', scale === null || size < 14 ? 'leading-[22.75px]' : 'leading-6') : 'text-popover-foreground'
					)}
					style={inWrapper ? undefined : text}
				>
					{spans(kids(node), draw, true)}
				</Text>
			</Scroll>
		);
	}
	if (/^H[1-6]$/.test(element)) {
		return (
			<View role='header' accessibilityLevel={Number(element[1])} style={space}>
				{blocks(node, draw, size, text, element === 'H1' ? `font-extrabold ${STRONG}` : element === 'H2' ? `font-bold ${STRONG}` : `font-semibold ${STRONG}`)}
			</View>
		);
	}
	if (element === 'UL' || element === 'OL') {
		const start = Number(node.getAttribute('start') ?? 1);
		const items = kids(node).filter(child => child.nodeName === 'LI');
		let below = 0;
		return (
			<View role='list' style={[space, {paddingLeft: px(size * (scale?.list ?? 1.5))}]}>
				{items.map((item, index) => {
					const [top, bottom] = margins(item, draw, size);
					const marginTop = index ? px(Math.max(below, top)) : 0;
					below = bottom;
					const task = item.querySelector(':scope > input, :scope > p > input');
					const line = size * (scale?.blocks.LI[1] ?? 1.5);
					return (
						<View role='group' class='relative' style={{marginTop, paddingLeft: px(size * (scale?.item ?? 0.4))}}>
							<If when={element === 'OL' || !task}>
								<Text
									class='absolute text-right text-muted-foreground'
									style={{fontSize: size, lineHeight: px(line), top: 0, right: '100%', marginRight: element === 'OL' ? 4 : 8}}
								>
									{element === 'OL' ? `${start + index}.` : '•'}
								</Text>
							</If>
							{blocks(item, draw, size, {fontSize: px(size), lineHeight: px(line)})}
						</View>
					);
				})}
			</View>
		);
	}
	if (element === 'BLOCKQUOTE') {
		return (
			<View class='border-l-4 border-border' style={[space, {paddingLeft: px(size * (scale?.quote ?? 1))}]}>
				{blocks(node, {...draw, color: 'text-gray-900 dark:text-gray-100 font-medium italic'}, size, text)}
			</View>
		);
	}
	if (element === 'TABLE' && scale) {
		const [x, head, y] = scale.cell;
		const rows: El[] = Array.from(node.querySelectorAll('tr'));
		const row = (tr: El, header: boolean, last: boolean) => (
			<HtmlTr class={header ? 'border-b border-gray-300 dark:border-gray-600' : last ? '' : 'border-b border-gray-200 dark:border-gray-700'}>
				{Array.from(tr.children as El[]).map((cell, index, cells) => {
					const Cell = cell.nodeName === 'TH' ? HtmlTh : HtmlTd;
					const pad = {
						paddingLeft: index ? px(size * x) : 0,
						paddingRight: index < cells.length - 1 ? px(size * x) : 0,
						paddingTop: header ? 0 : px(size * y),
						paddingBottom: px(size * (header ? head : y)),
					};
					return (
						<Cell class={header ? 'align-bottom text-left' : 'align-baseline'} style={pad}>
							<Text class={cx('select-text shrink', header ? `font-semibold ${STRONG}` : draw.color)} style={text}>
								{spans(trim(kids(cell)), draw)}
							</Text>
						</Cell>
					);
				})}
			</HtmlTr>
		);
		return (
			<View style={space}>
				<WideScroll>
					<HtmlTable class='w-full'>
						<HtmlThead>{rows.filter(tr => tr.closest('thead')).map(tr => row(tr, true, false))}</HtmlThead>
						<HtmlTbody>{rows.filter(tr => !tr.closest('thead')).map((tr, index, all) => row(tr, false, index === all.length - 1))}</HtmlTbody>
					</HtmlTable>
				</WideScroll>
			</View>
		);
	}
	if (/(^|\s)overflow-x-auto/.test(own)) {
		return (
			<Scroll horizontal class='w-full' contentClass='min-w-full' style={space}>
				{blocks(node, draw, size, text)}
			</Scroll>
		);
	}
	const classes = own
		.split(/\s+/)
		.filter((name: string) => name && !/[[&]|^(code-block|prose|my-4$)/.test(name))
		.join(' ');
	const flex = /(^|\s)(inline-)?flex(\s|$)/.test(classes);
	return (
		<View class={cx('border-border', classes)} style={space}>
			{flex
				? kids(node)
						.filter(child => child.nodeType === 1)
						.map(child => (inline(child) && child.nodeName !== 'BUTTON' ? <>{spans([child], draw)}</> : block(child, draw, size, 0)))
				: blocks(node, draw, size, text)}
		</View>
	);
}

function limitNesting(parent: El, remaining = 64) {
	for (let child = parent.firstElementChild; child; child = child.nextElementSibling) {
		if (!child.firstElementChild) continue;
		if (remaining === 1) child.replaceChildren(child.textContent ?? '');
		else limitNesting(child, remaining - 1);
	}
}

/** An element's `v-html`. A press reports the element under it, as a delegated click handler reads it. */
export function Markup(props: any): JSX.Element {
	const classes = raw(untracked(() => raw(props.class)));
	const icon = () => /^\s*<svg/i.test(props.html ?? '') && !/<\/svg>\s*\S/i.test(props.html);
	const version = signal(0);
	const scale = () => {
		if (!/(^|\s)prose(\s|$)/.test(classes)) return null;
		const wide = /md:prose-base/.test(classes) && window.matchMedia('(min-width: 768px)').matches;
		const measures = /prose-sm/.test(classes) && !wide ? SM : BASE;
		const small = /(^|\s)text-xs(\s|$)/.test(classes) ? plain(measures) : measures;
		return /chat-prose/.test(classes) ? chat(small) : small;
	};
	const content = () => {
		version();
		return parsed();
	};
	let root: El = null;
	let source = '';
	let observer: any = null;
	const parsed = () => {
		if (root && source === props.html) return root;
		observer?.disconnect();
		source = props.html ?? '';
		root = new window.DOMParser().parseFromString(source, 'text/html').body;
		limitNesting(root);
		observer = new window.MutationObserver(() => version.set(untracked(version) + 1));
		observer.observe(root, {subtree: true, childList: true});
		return root;
	};
	cleanup(() => observer?.disconnect());
	const press = (element: El) => {
		let handled = false;
		props.onClick?.({...domEvent(), target: element, currentTarget: root, preventDefault: () => (handled = true)});
		return handled;
	};
	const color = /activity-thought/.test(classes)
		? 'text-muted-foreground'
		: /text-inherit/.test(classes)
			? ''
			: /(^|\s)prose(\s|$)/.test(classes)
				? /(^|\s)text-foreground/.test(classes)
					? 'text-foreground'
					: 'text-gray-700 dark:text-gray-300'
				: '';
	const outer = () =>
		raw(props.class)
			.split(/\s+/)
			.filter(name => name && !/^(\S+:)?prose|^chat-prose|^activity-|\[&|^text-(inherit|xs)$/.test(name))
			.join(' ');
	return (
		<If
			when={icon()}
			else={
				<View class={cx('border-border', outer())} style={props.style} testID={props.testID} classList={props.classList}>
					{draw(content(), {scale: scale(), press, color, margins: new WeakMap()})}
				</View>
			}
		>
			<View
				class={cx('border-border', outer())}
				style={props.style}
				testID={props.testID}
				classList={props.classList}
				accessibilityElementsHidden={props.accessibilityElementsHidden}
			>
				<Svg markup={props.html} class={/\[&>svg\]:h-full/.test(classes) ? 'size-full' : 'size-6'} />
			</View>
		</If>
	);
}
const draw = (root: El, options: Draw) =>
	blocks(root, options, options.scale?.size ?? 16, options.scale ? {fontSize: options.scale.size, lineHeight: px(options.scale.size * options.scale.line)} : undefined);
