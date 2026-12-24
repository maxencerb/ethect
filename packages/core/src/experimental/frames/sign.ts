import { Effect } from "effect";
import * as Hex from "../../primitives/Hex.ts";
import type { SignerError, SignerRejected } from "../../signer/errors.ts";
import type { Proof, Signed, Unsigned } from "../FrameTx.ts";
import type { Prover } from "../Prover.ts";
import { FrameTxInvalid } from "./errors.ts";
import { hashes } from "./hash.ts";

/** One proof. How long it is was signed with the rest: another length is another transaction. */
const proven = (
  { verifier, key, length, gas, hash, prove }: Prover,
  signed: Hex.Hex,
): Effect.Effect<Proof, FrameTxInvalid | SignerRejected | SignerError> =>
  Effect.flatMap(prove(signed), (proof) =>
    Hex.isHex(proof) && proof.length === 2 + 2 * length
      ? Effect.succeed({ verifier, key, message: hash, proof, gas })
      : Effect.fail(
          new FrameTxInvalid({
            message: `The prover of ${key} said its proof takes ${length} bytes, and gave another length`,
          }),
        ),
  );

/**
 * The transaction with the proof of each prover, asked in turn: a device shows one thing at a time.
 */
export const signed: (
  transaction: Unsigned,
) => Effect.Effect<Signed, FrameTxInvalid | SignerRejected | SignerError> = Effect.fnUntraced(
  function* ({ proofs, ...fields }) {
    const hash = yield* Effect.fromResult(hashes({ proofs, ...fields }));
    return {
      ...fields,
      proofs: yield* Effect.forEach(proofs, (prover) => proven(prover, hash[prover.hash])),
    };
  },
);
