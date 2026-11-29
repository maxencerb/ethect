import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Hex } from "../../src/index.ts";
import { Wallet } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";

anvil("wallet", (it) => {
  it.effect("connects and signs with the node's accounts", () =>
    Effect.gen(function* () {
      const accounts = yield* Wallet.requestAccounts();
      assert.strictEqual(accounts.length, 10);
      assert.deepStrictEqual(accounts, yield* Wallet.accounts());

      const message = Hex.fromUtf8("hello");
      const signature = yield* Wallet.personalSign(message, accounts[0]!);
      assert.match(signature, /^0x[0-9a-f]{130}$/);
      // `eth_sign` signs the same message, with its params the other way round
      assert.strictEqual(yield* Wallet.sign(accounts[0]!, message), signature);
      assert.notStrictEqual(yield* Wallet.personalSign(message, accounts[1]!), signature);

      const typedData = JSON.stringify({
        types: {
          EIP712Domain: [{ name: "name", type: "string" }],
          Mail: [{ name: "contents", type: "string" }],
        },
        primaryType: "Mail",
        domain: { name: "ethect" },
        message: { contents: "hello" },
      });
      assert.match(yield* Wallet.signTypedDataV4(accounts[0]!, typedData), /^0x[0-9a-f]{130}$/);
    }),
  );

  it.effect("is told that a node is not a wallet", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Wallet.switchEthereumChain({ chainId: 10 }));
      assert.strictEqual(error._tag === "RpcError" && error.reason._tag, "MethodNotFound");
    }),
  );
});
