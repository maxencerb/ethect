/**
 * Events: past, as they happen, and by pages. This file imports `Ev` and the events of another
 * file. The filter, a page, the logs and the transport are of modules it does not import.
 */
import { Ev } from "@ethect/core";
import { Stream } from "effect";
import { Named, Transfer } from "./definitions.js";
import { user, VAULT } from "./given.js";

export const past = Ev.logs(Transfer, { address: VAULT, args: { from: user }, fromBlock: 0n });
export const pastOfSeveral = Ev.logs([Transfer, Named], { toBlock: "finalized" });
export const live = Ev.watch(Transfer, { args: { to: [user, VAULT] }, confirmations: 2 });
export const liveOfSeveral = Ev.watch([Transfer, Named]);
export const paged = Ev.pages(Transfer, { fromBlock: 0n, toBlock: 100n });
export const pagedOfSeveral = Ev.pages([Transfer, Named]);

// a page, as a program keeps the last one it handled
export const lastPage = Stream.runLast(paged);

// how logs arrive: the reference, and the three sources
export const source = Ev.Source;
export const pushed = Ev.subscription;
export const filtered = Ev.filter;
export const polled = Ev.polling;

// a function of one's own over any events: its type is said with the events it is given
export const pastOf = <const E extends Ev.Events>(events: E) => Ev.logs(events);
export const liveOf = <const E extends Ev.Events>(events: E) => Ev.watch(events);
export const pagesOf = <const E extends Ev.Events>(events: E) => Ev.pages(events);

// the log of an event, from its fields
export const emitted = Ev.encode(Transfer, { from: user, to: VAULT, value: 1n });
export const emittedOf = <E extends Ev.Any>(event: E, fields: Parameters<typeof Ev.encode<E>>[1]) =>
  Ev.encode(event, fields);

export const resumed = (after: ReadonlyArray<Ev.Cursor>) =>
  Ev.pages(Transfer, { fromBlock: 0n, after, maxRange: 10_000 });
