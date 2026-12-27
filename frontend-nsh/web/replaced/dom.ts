// Replaces `lib/dom.ts`: here a ref is the element itself.
export const dom = (node: any): any => node;
export const elementOf = (node: any): any => node;
export const ResizeObserver: any = globalThis.ResizeObserver;
export const IntersectionObserver: any = globalThis.IntersectionObserver;
