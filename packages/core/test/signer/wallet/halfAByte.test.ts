/**
 * Hex with half a byte is signed by nobody. A wallet reads `0x123` as `0x0123`, and its user would
 * sign bytes that the program did not write: it is refused before the wallet is asked anything.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { type Hex, Signer, SignOnly, Transport, Tx } from "../../../src/index.ts";
import { accounts } from "../../crypto/keys.ts";
import { alice, asked, bob, gives, HASH, node, tagged, wallet } from "./scripted.ts";

const raw: Hex.Hex = "0x123";
const half = { to: bob, data: raw };
const from = alice;
const [{ hex: key }] = accounts as [(typeof accounts)[number]];

/** A wallet that would sign and send anything. */
const willing = () =>
  wallet({
    eth_accounts: gives([alice]),
    eth_chainId: gives("0x1"),
    personal_sign: gives(`0x${"5e".repeat(65)}`),
    eth_sendTransaction: gives(HASH),
    eth_signTransaction: gives("0x01"),
    wallet_getCapabilities: gives({ "0x1": { atomic: { status: "supported" } } }),
    wallet_sendCalls: gives({ id: "0x1" }),
  });

/** What a batch asks before anything: which calls go together. No user sees it. */
const batch = ["wallet_getCapabilities"];
const sent: ReadonlyArray<
  readonly [
    name: string,
    sending: Effect.Effect<
      unknown,
      Parameters<typeof tagged>[0] & { readonly message: string },
      Signer.Sender | Transport.Transport
    >,
    before: ReadonlyArray<string>,
  ]
> = [
  ["Tx.send", Tx.send(half, { from }), []],
  ["Tx.submit", Tx.submit(half, { from }), []],
  ["Tx.submit of a deployment", Tx.submit({ data: raw }, { from }), []],
  ["Tx.send of a batch", Tx.send([{ to: bob, value: 1n }, half], { from }), batch],
  ["Tx.submit of a batch", Tx.submit([{ to: bob, value: 1n }, half], { from }), batch],
  ["Signer.signTransaction", Signer.signTransaction(half, { from }), []],
];

describe("half a byte", () => {
  for (const [name, sending, before] of sent) {
    it.effect(`${name} fails, and the user is asked nothing`, () =>
      Effect.gen(function* () {
        const provider = willing();
        const error = yield* sending.pipe(
          Effect.provide(Signer.wallet(provider)),
          node(1, gives("0x60")),
          Effect.flip,
        );
        assert.strictEqual(tagged(error), "AbiError InvalidData");
        assert.include(error.message, "two hex digits for each byte, got 0x123");
        assert.deepStrictEqual(asked(provider), before);
      }),
    );
  }

  it.effect("Signer.signMessage fails for a wallet, which is asked nothing, as for a key", () =>
    Effect.gen(function* () {
      const provider = willing();
      const refused = Effect.flip(Signer.signMessage({ raw }));
      const ofKey = yield* refused.pipe(Effect.provide(SignOnly.privateKey(Redacted.make(key))));
      for (const signer of [Signer.wallet(provider), SignOnly.wallet(provider)]) {
        const ofWallet = yield* refused.pipe(Effect.provide(signer));
        assert.deepStrictEqual(ofWallet, ofKey);
        assert.strictEqual(tagged(ofWallet), "SignerError Unknown");
        assert.include(ofWallet.message, "two hex digits for each byte, got 0x123");
      }
      assert.deepStrictEqual(provider.requests, []);
    }),
  );
});
