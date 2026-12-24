import { assert } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  Abi,
  Address,
  Call,
  type Eip1193,
  Erc20,
  Erc2612,
  Hex,
  Permit,
  Signer,
  Tx,
} from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import * as PermitTokenCode from "../fixtures/contracts/PermitToken.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice, alice, bob, keyOf } from "../signer/local/kit.ts";
import { quickly, sendNow } from "../tx/kit.ts";

// The programs of `guides/no-eth`, run as the page has them. The token and the shop are arguments
// here, and constants there. `cost` is the one of `guides/send-errors`.

// --- `payment.ts` -------------------------------------------------------------------------------

const Payment = Schema.fromJsonString(
  Schema.Struct({
    order: Schema.String,
    owner: Address.schema,
    deadline: Schema.BigIntFromString,
    v: Schema.Number,
    r: Hex.schema,
    s: Hex.schema,
  }),
);

const SHOP = bob.address;

const signPayment = (USDC: Address.Address, order: string, price: bigint) =>
  Effect.gen(function* () {
    const owner = yield* Signer.address;
    const permit = yield* Permit.prepare({
      token: USDC,
      owner,
      spender: SHOP,
      value: price,
      expiresIn: "10 minutes",
    });
    const { deadline, v, r, s } = yield* Permit.sign(permit);
    const payment = { order, owner, deadline, v, r, s };
    return yield* Schema.encodeEffect(Payment)(payment);
  });

// --- `server.ts` --------------------------------------------------------------------------------

const collect = (USDC: Address.Address, price: bigint, body: string) =>
  Effect.gen(function* () {
    const payment = yield* Schema.decodeEffect(Payment)(body);
    const { owner, deadline, v, r, s } = payment;
    return yield* Tx.send([
      Erc2612(USDC).permit(owner, SHOP, price, deadline, v, r, s),
      Erc20(USDC).transferFrom(owner, SHOP, price),
    ]);
  });

// --- `way.ts` -----------------------------------------------------------------------------------

const cost = (call: Call.Call<unknown, unknown>, me: Address.Address) =>
  Effect.gen(function* () {
    const { fee, maxFee } = yield* Tx.estimate(call, { from: me });
    const balance = yield* Call.balance(me);
    return { fee, enough: balance >= maxFee + (call.value ?? 0n) };
  });

const isSupported = Schema.is(Schema.Struct({ supported: Schema.Literal(true) }));

const way = (call: Call.Call<unknown, unknown>, me: Address.Address) =>
  Effect.gen(function* () {
    const { all } = yield* Signer.capabilities();
    if (isSupported(all.paymasterService)) return "paymaster";
    const { enough } = yield* cost(call, me);
    return enough ? "themselves" : "permit";
  });

// --- what surrounds them ------------------------------------------------------------------------

const Mint = Abi.parse(["function mint(address to, uint256 value)"]);
const Shop = Signer.privateKey(keyOf(bob));

/** Alice holds a hundred of a token with a permit, and no ether. */
const broke = Effect.gen(function* () {
  const usdc = yield* deploy(PermitTokenCode, 15n, 15n, 2n);
  yield* sendNow(alice.address, Mint(usdc).mint(alice.address, 100n));
  yield* Anvil.setBalance(alice.address, 0n);
  return usdc;
});

anvil("guides/no-eth", (it) => {
  it.effect("the person signs, and the shop pays the gas and gets the price", () =>
    Effect.gen(function* () {
      const usdc = yield* broke;
      const body = yield* signPayment(usdc, "1042", 40n).pipe(Effect.provide(Alice));
      const receipts = yield* collect(usdc, 40n, body).pipe(Effect.provide(Shop));
      assert.lengthOf(receipts, 2);
      const { paid, ether, left } = yield* Call.all({
        paid: Erc20(usdc).balanceOf(SHOP),
        ether: Call.balance(alice.address),
        left: Erc20(usdc).allowance(alice.address, SHOP),
      });
      assert.deepStrictEqual({ paid, ether, left }, { paid: 40n, ether: 0n, left: 0n });
    }).pipe(quickly),
  );

  it.effect("a signature for another price, or one already used: nothing is sent", () =>
    Effect.gen(function* () {
      const usdc = yield* broke;
      const body = yield* signPayment(usdc, "1042", 1n).pipe(Effect.provide(Alice));
      const counting = Counting.make();
      const refused = yield* collect(usdc, 40n, body).pipe(
        Effect.provide(Shop),
        counting.provide,
        Effect.flip,
      );
      assert.strictEqual(refused._tag, "TxReverted");
      assert.strictEqual(counting.count("eth_sendRawTransaction"), 0);

      yield* collect(usdc, 1n, body).pipe(Effect.provide(Shop));
      const again = yield* collect(usdc, 1n, body).pipe(
        Effect.provide(Shop),
        counting.provide,
        Effect.flip,
      );
      assert.strictEqual(again._tag, "TxReverted");
      assert.strictEqual(counting.count("eth_sendRawTransaction"), 0);
      assert.strictEqual(yield* Erc20(usdc).balanceOf(SHOP), 1n);
    }).pipe(quickly),
  );

  it.effect("who pays: the paymaster of the wallet, the person, or the shop", () =>
    Effect.gen(function* () {
      const usdc = yield* deploy(PermitTokenCode, 15n, 15n, 2n);
      yield* sendNow(alice.address, Mint(usdc).mint(alice.address, 100n));
      const transfer = Erc20(usdc).transfer(SHOP, 40n);
      const wallet = yield* TestWallet.make({ accounts: [alice.address] });
      const Wallet = Signer.wallet(wallet.provider);
      assert.strictEqual(
        yield* way(transfer, alice.address).pipe(Effect.provide(Wallet)),
        "themselves",
      );
      yield* Anvil.setBalance(alice.address, 0n);
      assert.strictEqual(
        yield* way(transfer, alice.address).pipe(Effect.provide(Wallet)),
        "permit",
      );
      const sponsored: Eip1193.Provider = {
        on: (event, listener) => wallet.provider.on(event, listener),
        removeListener: (event, listener) => wallet.provider.removeListener(event, listener),
        request: (args) =>
          args.method === "wallet_getCapabilities"
            ? Promise.resolve({ "0x7a69": { paymasterService: { supported: true } } })
            : wallet.provider.request(args),
      };
      assert.strictEqual(
        yield* way(transfer, alice.address).pipe(Effect.provide(Signer.wallet(sponsored))),
        "paymaster",
      );
    }).pipe(quickly),
  );
});
