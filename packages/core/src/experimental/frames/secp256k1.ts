import { Effect } from "effect";
import { toHex } from "../../crypto/signature/hex.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type { Messages } from "../../signer/local/signs.ts";
import type { Secp256k1 } from "../Prover.ts";
import { SECP256K1_VERIFIER } from "./protocol.ts";

/** 3,000 for the check, and 100 for the call of a verifier of the protocol. It is paid whole. */
const GAS = 3_100n;

/** The prover of an account that signs here: its signature of a hash, as the verifier reads it. */
export const prover = ({ address, message }: Messages): Secp256k1 => ({
  address,
  verifier: SECP256K1_VERIFIER,
  key: `0x${address.slice(2).padStart(64, "0")}`,
  length: 65,
  gas: GAS,
  hash: 32,
  // the parity comes first here, and last in every other signature: `r ‖ s ‖ v`
  prove: (hash) =>
    Effect.map(
      message(hash, hash),
      (signature): Hex.Hex => `0x0${signature.yParity}${toHex(signature).slice(2, -2)}`,
    ),
});
