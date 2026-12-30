import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Predicate } from "effect";
import { anvil } from "../../src/chains.ts";
import { recover } from "../../src/crypto/authorization.ts";
import { Bundler, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { type Address, type Eip1193, Signature, Signer, Transport } from "../../src/index.ts";
import { accounts, ok } from "../crypto/keys.ts";
import { key } from "./kit.ts";
import { operation } from "./operations.ts";

const CHAIN = 31337;
const mine = accounts[0]!.address;
const other = operation.sender;

/** A bundler that says its chain and nothing else: signing asks it for no more. */
const provider: Eip1193.Provider = {
  request: async ({ method }) => {
    if (method !== "eth_chainId") throw { code: -32601, message: `No method ${method}` };
    return "0x7a69";
  },
  on: () => {},
  removeListener: () => {},
};
const Mine = Layer.merge(
  Signer.privateKey(key(0)),
  Bundler.layer(anvil.pipe(Transport.eip1193(provider)), {
    fees: Effect.succeed({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }),
  }),
);

/** The first operation of the account of a key: it delegates it to a contract. */
const first = (contract: Address.Address) => {
  const { factoryData: _, signature: __, ...rest } = operation;
  return {
    ...rest,
    sender: mine,
    factory: "0x7702",
    eip7702Auth: {
      chainId: BigInt(CHAIN),
      address: contract,
      nonce: 2n,
      r: `0x${"11".repeat(32)}`,
      s: `0x${"22".repeat(32)}`,
      yParity: 1,
    },
  } as const;
};

describe("UserOperation.sign", () => {
  it.effect("signs the operation, and the authorization of the account's own contract", () =>
    Effect.gen(function* () {
      const account = yield* SmartAccount.simple7702();
      const contract = account.delegation!.address;
      const signed = yield* UserOperation.sign(account, first(contract));
      const hash = yield* UserOperation.hash(signed, {
        entryPoint: account.entryPoint,
        chainId: CHAIN,
      });
      assert.strictEqual(yield* Signature.recover(hash, signed.signature), mine);
      assert.strictEqual(signed.eip7702Auth!.address, contract);
      assert.strictEqual(ok(recover(signed.eip7702Auth!)), mine);
    }).pipe(Effect.provide(Mine)),
  );

  it.effect("signs for no other contract than the one of the account", () =>
    Effect.gen(function* () {
      const account = yield* SmartAccount.simple7702();
      const { factory: _, ...unsaid } = first(other);
      for (const operation of [first(other), unsaid]) {
        const error = yield* Effect.flip(UserOperation.sign(account, operation));
        assert(Predicate.isTagged(error, "SignerError"));
        assert.strictEqual(error.reason._tag, "Unauthorized");
        assert.include(error.message, `delegates to ${other}`);
      }
    }).pipe(Effect.provide(Mine)),
  );

  it.effect("an account with no delegation signs no operation that carries one", () =>
    Effect.gen(function* () {
      const { delegation: _, ...account } = yield* SmartAccount.simple7702();
      const error = yield* Effect.flip(
        UserOperation.sign(
          {
            ...account,
            signUserOperation: () => Effect.die("asked to sign"),
          },
          first(other),
        ),
      );
      assert(Predicate.isTagged(error, "SignerError"));
      assert.strictEqual(error.reason._tag, "Unauthorized");
    }).pipe(Effect.provide(Mine)),
  );

  it.effect("signs for no other account", () =>
    Effect.gen(function* () {
      const account = yield* SmartAccount.simple7702();
      const { factory: _, factoryData: __, ...theirs } = operation;
      const error = yield* Effect.flip(UserOperation.sign(account, theirs));
      assert(Predicate.isTagged(error, "SignerError"));
      assert.strictEqual(error.reason._tag, "Unauthorized");
      assert.include(error.message, `is of ${other}`);
    }).pipe(Effect.provide(Mine)),
  );
});
