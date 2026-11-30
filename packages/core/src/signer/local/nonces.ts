import type { Effect } from "effect";
import { todo } from "../../internal/todo.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Transport from "../../transport/service.ts";

/**
 * Hands out nonces, and decides how many transactions may be on their way at once.
 * `use` runs `send` with the next nonce of the account. If `send` fails, the nonce is given back.
 */
export interface Nonces {
  readonly use: <A, E, R>(
    account: Address.Address,
    chainId: number,
    send: (nonce: number) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Transport.Error, R | Transport.Transport>;
}

export const Nonces: {
  /** One transaction of an account at a time. The default. */
  readonly serial: Nonces;
  /**
   * Up to `inFlight` at a time. A refused one leaves a hole, which the next send takes first.
   * `gap` says what to do with a hole nothing came to take: `"fill"` (the default) sends an
   * empty transaction to self at that nonce, `"leave"` does nothing.
   */
  readonly pipelined: (options: {
    readonly inFlight: number;
    readonly gap?: "fill" | "leave";
  }) => Nonces;
} = {
  serial: { use: () => todo("Signer.Nonces.serial") },
  pipelined: () => ({ use: () => todo("Signer.Nonces.pipelined") }),
};

/** What a signer that signs here can be told. */
export interface LocalOptions {
  readonly nonces?: Nonces;
}
