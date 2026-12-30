/** Typed data beside a contract that hashes and checks it itself. */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Abi, Contract, Signature, Signer, TypedData } from "../../src/index.ts";
import * as OrdersCode from "../fixtures/contracts/Orders.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice, alice, ANVIL, bob } from "./local/kit.ts";

const Item = TypedData.make("Item", { token: Abi.address, amount: Abi.uint256 });
const Order = TypedData.make("Order", { maker: Abi.address, items: Abi.array(Item) });

const Orders = Contract.make(Abi.fromJson(OrdersCode.abi));

const order = {
  maker: alice.address,
  items: [
    { token: bob.address, amount: 5n },
    { token: alice.address, amount: 2n ** 255n },
  ],
};

anvil("typed data, beside a contract", (it) => {
  it.effect("has the hashes of the contract: the type, the order and the domain", () =>
    Effect.gen(function* () {
      const address = yield* deploy(OrdersCode);
      const orders = Orders(address);
      assert.strictEqual(yield* Order.typeHash, yield* orders.ORDER_TYPEHASH());
      assert.strictEqual(yield* Item.typeHash, yield* orders.ITEM_TYPEHASH());
      assert.strictEqual(yield* Order.hash(order), yield* orders.idOf(order));
      const domain = { name: "Orders", chainId: ANVIL, verifyingContract: address };
      assert.strictEqual(yield* TypedData.separator(domain), yield* orders.DOMAIN_SEPARATOR());

      const signature = yield* Signer.signTypedData(Order({ domain, message: order })).pipe(
        Effect.provide(Alice),
      );
      const { r, s, yParity } = yield* Signature.fromHex(signature);
      const word = (value: bigint) => `0x${value.toString(16).padStart(64, "0")}` as const;
      assert.isTrue(yield* orders.isSigned(order, word(r), word(s), yParity + 27));
    }),
  );
});
