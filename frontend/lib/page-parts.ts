// What only a page of real elements has. NSH draws its own, so these do nothing there; `web/replaced/page-parts.ts` takes their place.

export const realPage = false;

/** The attributes of an element that NSH has no prop for, such as `data-*` and an input's `name`. */
export const attributes = (_props: any): any => ({});

/** A file field of the page, or null where the system's file dialog is opened instead. */
export const fileInput = (_props: any): any => null;

export const messageListRole = 'list';
