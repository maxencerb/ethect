/** Typed data beside a contract that hashes and checks it itself. */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { createPublicClient, http } from "viem";
import { getEip712Domain } from "viem/actions";
import {
  Abi,
  type Address,
  Call,
  Contract,
  type Hex,
  Signature,
  Signer,
  TypedData,
  Tx,
} from "../../src/index.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as OrdersCode from "../fixtures/contracts/Orders.ts";
import * as Silent from "../fixtures/contracts/Silent.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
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

/** What a contract answers of its domain. */
const answer = (address: Address.Address) => ({
  fields: "0x0f" as Hex.Hex,
  name: "Orders",
  version: "2",
  chainId: BigInt(ANVIL),
  verifyingContract: address,
  salt: `0x${"ab".repeat(32)}` as Hex.Hex,
  extensions: [] as ReadonlyArray<bigint>,
});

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

  it.effect("is signed for the domain the contract publishes, before and after an upgrade", () =>
    Effect.gen(function* () {
      const address = yield* deploy(OrdersCode);
      const orders = Orders(address);
      const before = yield* TypedData.domainOf(address);
      // the version and the salt are in the answer, and the contract says that it has none
      assert.deepStrictEqual(before, {
        name: "Orders",
        chainId: ANVIL,
        verifyingContract: address,
      });
      assert.strictEqual(yield* TypedData.separator(before), yield* orders.DOMAIN_SEPARATOR());

      yield* Tx.send(orders.upgrade());
      const after = yield* TypedData.domainOf(address);
      assert.deepStrictEqual(after, { ...before, version: "2" });
      assert.strictEqual(yield* TypedData.separator(after), yield* orders.DOMAIN_SEPARATOR());
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("has the fields whose bit is set, for each of the 32", () =>
    Effect.gen(function* () {
      const address = yield* deploy(OrdersCode);
      const orders = Orders(address);
      const node = yield* AnvilNode.AnvilNode;
      const viem = createPublicClient({ transport: http(node.httpUrl) });
      const names = ["name", "version", "chainId", "verifyingContract", "salt"] as const;
      const { fields: _, extensions: __, ...values } = answer(address);
      const all = { ...values, chainId: ANVIL };
      for (let bits = 0; bits < 32; bits++) {
        const fields = `0x${bits.toString(16).padStart(2, "0")}` as const;
        yield* Tx.send(orders.lie({ ...answer(address), fields }));
        const expected = names.filter((_, bit) => (bits >> bit) % 2 === 1);
        const domain = yield* TypedData.domainOf(address);
        assert.deepStrictEqual(
          domain,
          Object.fromEntries(expected.map((name) => [name, all[name]])),
        );
        // viem gives every field, and which are there beside them
        const theirs = yield* Effect.promise(() => getEip712Domain(viem, { address }));
        assert.strictEqual(theirs.fields, fields);
        for (const name of expected) {
          assert.strictEqual(
            `${domain[name]}`.toLowerCase(),
            `${theirs.domain[name]}`.toLowerCase(),
          );
        }
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("is refused with the domain of another contract, another chain or unknown fields", () =>
    Effect.gen(function* () {
      const address = yield* deploy(OrdersCode);
      const orders = Orders(address);
      const said = (changed: Partial<ReturnType<typeof answer>>) =>
        Effect.gen(function* () {
          yield* Tx.send(orders.lie({ ...answer(address), ...changed }));
          return yield* TypedData.domainOf(address);
        });
      const why = (changed: Partial<ReturnType<typeof answer>>) =>
        Effect.map(Effect.flip(said(changed)), (error) =>
          error._tag === "TypedDataDomainError" ? error.reason : error,
        );
      const own = { name: "Orders", version: "2", chainId: ANVIL, verifyingContract: address };

      assert.deepStrictEqual(yield* why({ verifyingContract: bob.address }), {
        _tag: "OtherContract",
        domain: { ...own, verifyingContract: bob.address },
      });
      assert.deepStrictEqual(yield* why({ chainId: 1n }), {
        _tag: "OtherChain",
        domain: { ...own, chainId: 1 },
      });
      // a number that would round to another chain stays whole
      assert.deepStrictEqual(yield* why({ chainId: 2n ** 53n + 1n }), {
        _tag: "OtherChain",
        domain: { ...own, chainId: 2n ** 53n + 1n },
      });
      assert.deepStrictEqual(yield* why({ extensions: [7777n] }), {
        _tag: "UnknownFields",
        extensions: [7777n],
      });
      assert.deepStrictEqual(yield* why({ fields: "0x2f" }), {
        _tag: "UnknownFields",
        extensions: [],
      });

      // a field that is not there says nothing, whatever it holds
      assert.deepStrictEqual(
        yield* said({ fields: "0x03", chainId: 1n, verifyingContract: bob.address }),
        { name: "Orders", version: "2" },
      );
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("is one read, and a contract that publishes none is the failure of a read", () =>
    Effect.gen(function* () {
      const address = yield* deploy(OrdersCode);
      const counting = Counting.make();
      yield* TypedData.domainOf(address).pipe(counting.provide);
      assert.deepStrictEqual(
        counting.requests.map(({ method }) => method),
        ["eth_call", "eth_chainId"],
      );
      // no code at all, and a contract without the function
      const none = yield* Effect.flip(TypedData.domainOf(bob.address));
      assert.strictEqual(none._tag, "AbiError");
      const token = yield* deploy(Silent);
      const without = yield* Effect.flip(TypedData.domainOf(token));
      assert.include(["AbiError", "RevertUnknown"], without._tag);
      // read where the program says: in the first block there was no contract
      const early = yield* Effect.flip(TypedData.domainOf(address).pipe(Call.block(0n)));
      assert.strictEqual(early._tag, "AbiError");
    }),
  );
});
