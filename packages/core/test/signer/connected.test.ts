import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { type Address, Connection, Signer, SignOnly, Wallets } from "../../src/index.ts";
import { listed, turn } from "../wallets/app.ts";
import {
  alice,
  asked,
  bob,
  gives,
  HASH,
  node,
  on,
  settled,
  submission,
  tagged,
  transfer,
  until,
} from "./wallet/scripted.ts";

const typed = { domain: {}, types: {}, primaryType: "EIP712Domain", message: {} };

/** A page over the wallets a test connects. */
const page = Layer.provideMerge(Connection.layer(), Wallets.of([]));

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
      }).pipe(Effect.provide(Layer.provideMerge(Signer.connected(), page)), node());
    }),
  );

  it.effect("nor while the request waited its turn, or for the wallet to change chain", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const { provider, state } = on(1, {
        eth_requestAccounts: gives([alice]),
        eth_signTypedData_v4: () => Effect.as(Deferred.await(gate), "0x01"),
        eth_sendTransaction: gives(HASH),
        eth_signTransaction: gives("0x02"),
        wallet_sendCalls: ([{ id }]) => Effect.succeed({ id }),
        wallet_switchEthereumChain: () =>
          Effect.sync(() => {
            state.chainId = 1;
            provider.emit("accountsChanged", [bob]);
            return null;
          }),
      });
      yield* Effect.gen(function* () {
        const signer = yield* Signer.Signer;
        const sender = yield* Signer.Sender;
        const mainnet = { ...typed, domain: { chainId: 1 } };
        const asks = [
          Effect.asVoid(signer.signTypedData(alice, mainnet)),
          Effect.asVoid(sender.signTransaction(alice, transfer, {})),
          Effect.asVoid(sender.submit({ ...submission, atomic: false })),
          Effect.asVoid(sender.submit({ ...submission, calls: [transfer, transfer] })),
        ];

        // in line behind a signature that its user has not answered
        yield* Connection.connect(listed("some.wallet", provider));
        const first = yield* Effect.forkChild(signer.signTypedData(alice, mainnet));
        yield* until(() => asked(provider).includes("eth_signTypedData_v4"));
        const waiting = yield* Effect.forEach(asks, (ask) => Effect.forkChild(Effect.flip(ask)));
        yield* settled;
        const before = asked(provider).length;
        provider.emit("accountsChanged", [bob]);
        yield* turn;
        yield* Deferred.succeed(gate, undefined);
        yield* Fiber.join(first);
        for (const fiber of waiting) {
          assert.strictEqual(tagged(yield* Fiber.join(fiber)), "SignerError Unauthorized");
        }
        assert.deepStrictEqual(new Set(asked(provider).slice(before)), new Set(["eth_chainId"]));

        // while the wallet goes to the chain
        for (const ask of asks) {
          yield* Connection.connect(listed("some.wallet", provider));
          state.chainId = 10;
          assert.strictEqual(tagged(yield* Effect.flip(ask)), "SignerError Unauthorized");
          assert.strictEqual(asked(provider).at(-1), "eth_chainId");
        }
      }).pipe(Effect.provide(Layer.provideMerge(Signer.connected(), page)), node());
    }),
  );

  it.effect("SignOnly.connected asks nothing for it either", () =>
    Effect.gen(function* () {
      const { provider } = on(1, {
        eth_requestAccounts: gives([alice]),
        personal_sign: gives("0x01"),
        eth_signTypedData_v4: gives("0x01"),
      });
      yield* Effect.gen(function* () {
        yield* Connection.connect(listed("some.wallet", provider));
        provider.emit("accountsChanged", [bob]);
        yield* turn;
        const signer = yield* Signer.Signer;
        const before = asked(provider).length;
        for (const ask of [signer.signMessage(alice, "0x01"), signer.signTypedData(alice, typed)]) {
          assert.strictEqual(tagged(yield* Effect.flip(ask)), "SignerError Unauthorized");
        }
        assert.strictEqual(asked(provider).length, before);
        assert.strictEqual(yield* signer.signMessage(bob, "0x01"), "0x01");
      }).pipe(Effect.provide(Layer.provideMerge(SignOnly.connected(), page)));
    }),
  );
});
