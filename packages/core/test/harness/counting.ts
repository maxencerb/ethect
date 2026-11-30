import { Effect } from "effect";
import { Transport } from "../../src/index.ts";

/** A request as a transport takes it. */
export interface Request {
  readonly method: string;
  readonly params: Transport.Params;
}

/**
 * Records every request a program sends, for assertions like "one `eth_call`".
 *
 * `provide` puts the record in front of the transport in context. Piped before
 * `Refusing.over`, it also counts what that one refuses.
 */
export const make = () => {
  const requests: Array<Request> = [];
  return {
    /** Every request sent, in order. */
    requests: requests as ReadonlyArray<Request>,
    /** How many of them called `method`. */
    count: (method: string) => requests.filter((request) => request.method === method).length,
    /** Runs an effect with its requests recorded. */
    provide: Effect.updateService(Transport.Transport, (inner) =>
      Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => {
            requests.push({ method, params });
            return inner.request(method, params);
          }),
      }),
    ),
  };
};
