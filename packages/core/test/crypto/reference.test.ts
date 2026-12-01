/** What the reference pages of `Signature` show: their signatures are real, and say what the pages say. */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Signature, type Signer, Transport } from "../../src/index.ts";
import { accounts } from "./keys.ts";

/** Anvil's first account, which signed every example. */
const signer = accounts[0]!;
const OWNER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const ofTheMessage =
  "0x8d532e72171f49ab25c4033b8b20a7b64566131ac0c7a534283dc786a4d8d99d3724bc048dc198c581f655d6bcb0922832a0666ae0321a1bdf82d6f75c66613f1b";
const ofTheDigest =
  "0x563bf02d856c1151500e047d2dd047a9b80a7f9d6a0337c82b641574145dc8514bc0bb75aabf368dbaeb97619c5888a069ad2d297f19c3ac7d75422fe1960d1b1b";
const ofThePermit =
  "0x6b13efcf3f9fdce3e36de59e0208e5b91d85f17bfd9d7e6be21a74324d9be56b1794577252bbc1ea3bdc4fe5d3f9b8a00931fd7a07e02e4892c6acab1284e6011b";

const digest = `0x${"5c".repeat(32)}` as const;

const permit: Signer.TypedData = {
  domain: {
    name: "USD Coin",
    version: "2",
    chainId: 1,
    verifyingContract: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  },
  types: {
    Permit: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  },
  primaryType: "Permit",
  message: {
    owner: OWNER,
    spender: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    value: 1_000_000n,
    nonce: 0n,
    deadline: 1_900_000_000n,
  },
};

/** No node: the examples that say `true` for a key say it without one. */
const withoutANode = Effect.provideService(
  Transport.Transport,
  Transport.Transport.of({ request: () => Effect.die("the pages say no request is made") }),
);

describe("the reference pages of Signature", () => {
  it.effect("recover the account they name from the signatures they show", () =>
    Effect.gen(function* () {
      assert.strictEqual(OWNER, signer.address);
      const message = "Sign in to Example";
      assert.strictEqual(yield* Signature.recoverMessage(message, ofTheMessage), OWNER);
      assert.strictEqual(yield* Signature.recover(digest, ofTheDigest), OWNER);
      assert.strictEqual(yield* Signature.recoverTypedData(permit, ofThePermit), OWNER);
      // what the signer itself gives for them
      assert.strictEqual(
        yield* Effect.promise(() => signer.viem.signMessage({ message })),
        ofTheMessage,
      );
    }),
  );

  it.effect("say true for the three claims they show, and ask no node", () =>
    Effect.gen(function* () {
      const address = OWNER;
      const claims = [
        Signature.verifyMessage({
          address,
          message: "Sign in to Example",
          signature: ofTheMessage,
        }),
        Signature.verify({ address, digest, signature: ofTheDigest }),
        Signature.verifyTypedData({ address, data: permit, signature: ofThePermit }),
      ];
      for (const claim of claims) assert.isTrue(yield* claim.pipe(withoutANode));
    }),
  );

  it.effect("read the parts fromHex shows", () =>
    Effect.gen(function* () {
      const { r, s, yParity } = yield* Signature.fromHex(ofTheMessage);
      assert.strictEqual(27 + yParity, 27);
      assert.match(String(r), /^6392308051\d+5258909$/);
      assert.match(String(s), /^2494211081\d+1934783$/);
      assert.strictEqual(Signature.toHex({ r, s, yParity }), ofTheMessage);
    }),
  );
});
