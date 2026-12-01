/** The ways logs arrive: each is a `Source`, and each falls back on the next when it cannot work. */
export { filter } from "./sources/filter.ts";
export { polling } from "./sources/polling.ts";
export { subscription } from "./sources/subscription.ts";
