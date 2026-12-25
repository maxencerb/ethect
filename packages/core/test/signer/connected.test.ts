import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { type Address, Connection, Signer, Tx, Wallets } from "../../src/index.ts";
import * as MockPool from "../harness/mockPool.ts";
import { announcing, listed, turn } from "../wallets/app.ts";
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

describe("Signer.connected, while it looks for its wallet", () => {
  it.effect("a time limit is over: nothing was asked of a wallet, and nothing was sent", () =>
    Effect.gen(function* () {
      const chain = MockPool.make();
      const { provider } = on(31337, {
        eth_accounts: gives([alice]),
        eth_sendTransaction: gives(HASH),
      });
      const source = yield* announcing;
      const stored: Connection.State = {
        status: "reconnecting",
        wallet: "late.wallet",
        accounts: [alice],
        chainId: 31337,
      };
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        const call = { to: bob, value: 1n } as const;
        const sending = yield* Effect.forkChild(
          Effect.flip(Tx.submit(call, { timeout: "1 minute" })),
        );
        yield* TestClock.adjust("59 seconds");
        assert.isUndefined(sending.pollUnsafe());
        yield* TestClock.adjust("1 second");
        assert.strictEqual(tagged(yield* Fiber.join(sending)), "SignerError TimedOut");
        // the wallet comes at last: what was given up is not asked of it
        yield* source.announce(listed("late.wallet", provider));
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Connection.get).status, "connected");
        assert.notInclude(asked(provider), "eth_sendTransaction");
      }).pipe(
        Effect.provide(
          Signer.connected().pipe(
            Layer.provideMerge(Connection.layer({ initial: stored, reconnectTimeout: "1 hour" })),
            Layer.provideMerge(source.layer),
          ),
        ),
        chain.provide,
      );
    }),
  );
});
