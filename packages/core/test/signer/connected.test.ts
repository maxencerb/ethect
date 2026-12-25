import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { type Address, Connection, Signer, Wallets } from "../../src/index.ts";
import { listed, turn } from "../wallets/app.ts";
import {
  alice,
  asked,
  bob,
  gives,
  HASH,
  node,
  on,
  submission,
  tagged,
  transfer,
} from "./wallet/scripted.ts";

describe("Signer.connected, after its user changed account", () => {
  it.effect("asks the wallet nothing for the account the app no longer has", () =>
    Effect.gen(function* () {
      // It is on the account its user picked, and does not read the `from` it is given.
      const { provider } = on(1, {
        eth_accounts: gives([bob]),
        eth_requestAccounts: gives([alice]),
        personal_sign: gives("0x01"),
        eth_signTypedData_v4: gives("0x01"),
        eth_signTransaction: gives("0x02"),
        eth_sendTransaction: gives(HASH),
      });
      yield* Effect.gen(function* () {
        yield* Connection.connect(listed("some.wallet", provider));
        const from = yield* Signer.address;
        assert.strictEqual(from, alice);
        provider.emit("accountsChanged", [bob]);
        yield* turn;
        assert.deepStrictEqual(yield* Signer.accounts, [bob]);

        const before = asked(provider).length;
        const signer = yield* Signer.Signer;
        const sender = yield* Signer.Sender;
        const typed = { domain: {}, types: {}, primaryType: "EIP712Domain", message: {} };
        const as = (account: Address.Address) => [
          signer.signMessage(account, "0x01"),
          signer.signTypedData(account, typed),
          Effect.asVoid(sender.signTransaction(account, transfer, {})),
          Effect.asVoid(sender.submit({ ...submission, atomic: false, from: account })),
        ];
        for (const asking of as(from)) {
          const error = yield* Effect.flip(asking);
          assert.strictEqual(tagged(error), "SignerError Unauthorized");
          assert.include(error.message, alice);
          assert.include(error.message, bob);
        }
        assert.strictEqual(asked(provider).length, before);

        yield* sender.submit({ ...submission, atomic: false, from: bob });
        assert.include(asked(provider), "eth_sendTransaction");
      }).pipe(
        Effect.provide(
          Signer.connected().pipe(
            Layer.provideMerge(Connection.layer()),
            Layer.provideMerge(Wallets.of([])),
          ),
        ),
        node(),
      );
    }),
  );
});
