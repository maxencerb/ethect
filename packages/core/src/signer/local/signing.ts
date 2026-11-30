import type { Effect } from "effect";
import type * as Call from "../../call/Call.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { todo } from "../../internal/todo.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/service.ts";
import type { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Rejected, SignerError } from "../errors.ts";
import type { Signed, Signer, TypedData } from "../service.ts";

/** Signs a message under EIP-191: text as its UTF-8 bytes, `raw` as those bytes. */
export const signMessage: (
  message: string | { readonly raw: Hex.Hex },
  options?: { readonly from?: Address.Address },
) => Effect.Effect<Hex.Hex, Rejected | SignerError, Signer> = () => todo("Signer.signMessage");

/** Signs EIP-712 typed data. */
export const signTypedData: (
  data: TypedData,
  options?: { readonly from?: Address.Address },
) => Effect.Effect<Hex.Hex, Rejected | SignerError, Signer> = () => todo("Signer.signTypedData");

/** Signs a call as a transaction, and sends nothing. Most browser wallets cannot. */
export const signTransaction: (
  call: Call.Call<any, any>,
  options?: { readonly from?: Address.Address; readonly transaction?: Tx.Fields },
) => Effect.Effect<
  Signed,
  Rejected | TxUnsupported | AbiError | SignerError | Transport.Error,
  Signer | Transport.Transport
> = () => todo("Signer.signTransaction");
