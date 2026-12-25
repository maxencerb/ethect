/** The calls of a group, each asked once. */
import type { Request } from "../Reader.ts";

/**
 * What tells two calls apart in a group: where they go, with which bytes, and whether it is the
 * state of the chain that is read, which is not always what a call with these bytes returns.
 */
const keyOf = ({ to, data, state }: Request) => `${to}${data}${state?._tag ?? ""}`;

/** The requests, each once, and the place among them of each one given. */
export const onceOf = (requests: ReadonlyArray<Request>) => {
  const places = new Map<string, number>();
  const once: Array<Request> = [];
  const placeOf = requests.map((request) => {
    const key = keyOf(request);
    const place = places.get(key) ?? once.push(request) - 1;
    places.set(key, place);
    return place;
  });
  return { once, placeOf };
};
