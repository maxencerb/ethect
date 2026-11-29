/** `anvil_` methods that send from accounts the node has no key for. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as TransactionRequest from "../../shapes/execution/TransactionRequest.ts";

const Null = Schema.Null;

/** Lets transactions be sent from an account the node has no key for. */
export const impersonateAccount = Method.make<[address: _]>()(
  "anvil_impersonateAccount",
  [Address.wireSchema],
  Null,
);

/** Stops impersonating an account. */
export const stopImpersonatingAccount = Method.make<[address: _]>()(
  "anvil_stopImpersonatingAccount",
  [Address.wireSchema],
  Null,
);

/** Impersonates every account (`true`), or only those asked for one by one (`false`). */
export const autoImpersonateAccount = Method.make<[enabled: _]>()(
  "anvil_autoImpersonateAccount",
  [Schema.Boolean],
  Null,
);

/**
 * Makes `ecrecover` answer an address for a signature, whatever was signed.
 * anvil takes the signature and the address as one param, a pair.
 */
export const impersonateSignature = Method.make<[pair: _]>()(
  "anvil_impersonateSignature",
  [Schema.Tuple([Hex.schema, Address.wireSchema])],
  Null,
);

/** Sends a transaction from any account, without a signature; returns its hash. */
export const sendUnsignedTransaction = Method.make<[request: _]>()(
  "eth_sendUnsignedTransaction",
  [TransactionRequest.schema],
  Hash.schema,
);
