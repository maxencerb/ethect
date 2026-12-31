import type * as Chain from "../chain/Chain.ts";
import { TransportError } from "../errors/TransportError.ts";
import { called } from "./connector.ts";
import type { Error } from "./service.ts";
import type { Stay } from "./staying.ts";

/**
 * Whether a failure says that a transport is on another chain. Nothing was sent, or what was
 * answered is not given. Of a node, that is a mistake in what the program was given: a request
 * never moves on from it, and is never sent again.
 */
export const isMismatch = (error: Error): boolean => error.reason._tag === "WrongChain";

const wrong = (expected: number, actual: number, message: string): TransportError =>
  new TransportError({ reason: { _tag: "WrongChain", expected, actual }, message });

/** The failure of a request over the transport `name`, given for `chain` and on another one. */
export const mismatch = (
  chain: Pick<Chain.Chain, "id" | "name">,
  name: string,
  actual: number,
): TransportError =>
  wrong(chain.id, actual, `The transport ${name} given for ${called(chain)} is on chain ${actual}`);

const moved = new WeakSet<Error>();

/** The same failure, of a wallet, which its user moved to another chain. */
export const away = ({ id, name }: Stay, wallet: string, actual: number): TransportError => {
  const error =
    name === undefined
      ? wrong(id, actual, `What is asked is on chain ${id}, and the wallet is on chain ${actual}`)
      : mismatch({ id, name }, wallet, actual);
  moved.add(error);
  return error;
};

/**
 * Whether a wallet is on another chain. That is no mistake of the program: its user moved it, and
 * may move it back. Another member of the list is asked meanwhile.
 */
export const isAway = (error: Error): boolean => moved.has(error);
