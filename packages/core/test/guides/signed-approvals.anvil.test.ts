import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  Address,
  Call,
  Erc20,
  Erc2612,
  Fn,
  type Hex,
  Permit,
  Signer,
  Tx,
  TypedData,
} from "../../src/index.ts";
import { TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as LenderCode from "../fixtures/contracts/Lender.ts";
import * as Permit2Code from "../fixtures/contracts/Permit2.ts";
import * as PermitTokenCode from "../fixtures/contracts/PermitToken.ts";
import * as RouterCode from "../fixtures/contracts/Router.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice, alice, ANVIL } from "../signer/local/kit.ts";
import { quickly, sendNow } from "../tx/kit.ts";

// The programs of `guides/signed-approvals`, run as the page has them. Only the addresses differ,
// `PERMIT2` among them, which the page writes as a constant: here they are those of the fixtures,
// whose functions, errors and typed data are those of the pool of Aave, of Permit2 and of the
// Universal Router.

// --- `pool.ts` ----------------------------------------------------------------------------------

const Pool = Abi.parse([
  "function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)",
  "function supplyWithPermit(address asset, uint256 amount, address onBehalfOf, uint16 referralCode, uint256 deadline, uint8 permitV, bytes32 permitR, bytes32 permitS)",
]);

// --- `supply.ts` --------------------------------------------------------------------------------

const supply = (token: Address.Address, pool: Address.Address, amount: bigint) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    // Reads what the token wants signed. The user sees nothing yet.
    const permit = yield* Permit.prepare({
      token,
      owner: me,
      spender: pool, // who may take the token
      value: amount, // this deposit, and no more
      deadline: (yield* Call.timestamp) + 1800n, // half an hour to send it
    });
    // The user signs. Nothing is sent.
    const { deadline, v, r, s } = yield* Permit.sign(permit);
    // One transaction: the pool gives the signature to the token, then takes the amount.
    return yield* Tx.send(Pool(pool).supplyWithPermit(token, amount, me, 0, deadline, v, r, s));
  });

// --- `fallback.ts` ------------------------------------------------------------------------------

const supplyAny = (token: Address.Address, pool: Address.Address, amount: bigint) =>
  Effect.gen(function* () {
    const approved = Tx.send([
      Erc20(token).approve(pool, amount),
      Pool(pool).supply(token, amount, yield* Signer.address, 0),
    ]).pipe(Effect.map(([, supplied]) => supplied));

    const { atomic } = yield* Signer.capabilities();
    if (atomic === "supported") return yield* approved; // one prompt, one transaction
    return yield* supply(token, pool, amount).pipe(
      Effect.catchTag("PermitUnsupported", () => approved),
    );
  });

// --- `revoke.ts` --------------------------------------------------------------------------------

const revoke = (token: Address.Address, spender: Address.Address) =>
  Tx.send(Erc20(token).approve(spender, 0n));

// --- `permit2.ts` -------------------------------------------------------------------------------

const PermitDetails = TypedData.make("PermitDetails", {
  token: Abi.address,
  amount: Abi.uint160,
  expiration: Abi.uint48,
  nonce: Abi.uint48,
});

const PermitSingle = TypedData.make("PermitSingle", {
  details: PermitDetails,
  spender: Abi.address,
  sigDeadline: Abi.uint256,
});

const Permit2 = Abi.parse([
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
]);

const Router = Abi.parse([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
]);

// function permit(address owner, PermitSingle permitSingle, bytes signature)
const permit = Fn.nonpayable()("permit", { inputs: [Abi.address, PermitSingle, Abi.bytes] });

// --- `swap.ts` ----------------------------------------------------------------------------------

/** The router reads this address as "who sent the transaction". */
const SENDER = Address.makeUnsafe("0x0000000000000000000000000000000000000001");

interface Order {
  readonly token: Address.Address;
  readonly amount: bigint;
  /** The least the swap may give. */
  readonly least: bigint;
  /** The pools to go through, as Uniswap writes them: token, fee, token. */
  readonly path: Hex.Hex;
  readonly router: Address.Address;
}

const swap = (PERMIT2: Address.Address, { token, amount, least, path, router }: Order) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    const { held, allowed, now, chainId } = yield* Call.all({
      held: Erc20(token).allowance(me, PERMIT2),
      allowed: Permit2(PERMIT2).allowance(me, token, router),
      now: Call.timestamp,
      chainId: Call.chainId,
    });

    // The first time a token is used: every app that uses Permit2 shares this approval.
    if (held < amount) yield* Tx.send(Erc20(token).approve(PERMIT2, 2n ** 256n - 1n));

    const deadline = now + 1800n;
    const permit = {
      details: { token, amount, expiration: Number(deadline), nonce: allowed.nonce },
      spender: router,
      sigDeadline: deadline,
    };
    const signature = yield* Signer.signTypedData(
      PermitSingle({
        domain: { name: "Permit2", chainId, verifyingContract: PERMIT2 },
        message: permit,
      }),
    );

    // Two commands, 0x0a and 0x00: hand the permit to Permit2, then swap.
    const inputs = [
      yield* Abi.encode([PermitSingle, Abi.bytes], [permit, signature]),
      yield* Abi.encode(
        [Abi.address, Abi.uint256, Abi.uint256, Abi.bytes, Abi.bool],
        [SENDER, amount, least, path, true],
      ),
    ];
    return yield* Tx.send(Router(router).execute("0x0a00", inputs, deadline));
  });

// --- what surrounds them ------------------------------------------------------------------------

const Mint = Abi.parse(["function mint(address to, uint256 value)"]);
const Lender = Abi.parse(["function supplied(address account) view returns (uint256)"]);

/** A token with a permit, or one without. Alice holds a hundred. */
const token = (has: bigint) =>
  Effect.gen(function* () {
    const address = yield* deploy(PermitTokenCode, has, 15n, 2n);
    yield* sendNow(alice.address, Mint(address).mint(alice.address, 100n));
    return address;
  });
const WITH_PERMIT = 15n;
const WITHOUT = 0n;

anvil("guides/signed-approvals", (it) => {
  it.effect("supplies a token with one signature and one transaction", () =>
    Effect.gen(function* () {
      const usdc = yield* token(WITH_PERMIT);
      const pool = yield* deploy(LenderCode);
      const counting = Counting.make();
      const receipt = yield* supply(usdc, pool, 40n).pipe(counting.provide);
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(counting.count("eth_sendRawTransaction"), 1);
      const { supplied, held, left, nonce } = yield* Call.all({
        supplied: Lender(pool).supplied(alice.address),
        held: Erc20(usdc).balanceOf(pool),
        left: Erc20(usdc).allowance(alice.address, pool),
        nonce: Erc2612(usdc).nonces(alice.address),
      });
      assert.deepStrictEqual(
        { supplied, held, left, nonce },
        { supplied: 40n, held: 40n, left: 0n, nonce: 1n },
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("approves a token that has no permit", () =>
    Effect.gen(function* () {
      const usdt = yield* token(WITHOUT);
      const pool = yield* deploy(LenderCode);
      const counting = Counting.make();
      yield* supplyAny(usdt, pool, 40n).pipe(counting.provide);
      assert.strictEqual(counting.count("eth_sendRawTransaction"), 2);
      assert.strictEqual(yield* Lender(pool).supplied(alice.address), 40n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("sends one batch on a wallet that takes one, and asks for no signature", () =>
    Effect.gen(function* () {
      const usdc = yield* token(WITH_PERMIT);
      const pool = yield* deploy(LenderCode);
      const wallet = yield* TestWallet.make({ accounts: [alice.address], atomic: "supported" });
      yield* supplyAny(usdc, pool, 40n).pipe(Effect.provide(Signer.wallet(wallet.provider)));
      assert.strictEqual(yield* Lender(pool).supplied(alice.address), 40n);
      const asked = (yield* wallet.requests).map(({ method }) => method);
      assert.include(asked, "wallet_sendCalls");
      assert.notInclude(asked, "eth_signTypedData_v4");
    }).pipe(quickly),
  );

  it.effect("takes an allowance back", () =>
    Effect.gen(function* () {
      const usdc = yield* token(WITH_PERMIT);
      yield* Tx.send(Erc20(usdc).approve(alice.address, 7n));
      yield* revoke(usdc, alice.address);
      assert.strictEqual(yield* Erc20(usdc).allowance(alice.address, alice.address), 0n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("swaps with Permit2: an approval the first time, then a signature", () =>
    Effect.gen(function* () {
      const usdt = yield* token(WITHOUT);
      const weth = yield* deploy(TokenCode);
      const permit2 = yield* deploy(Permit2Code);
      const router = yield* deploy(RouterCode, permit2);
      yield* sendNow(alice.address, Token(weth).mint(router, 100n));
      const order: Order = {
        token: usdt,
        amount: 30n,
        least: 30n,
        path: `0x${usdt.slice(2)}000bb8${weth.slice(2)}`,
        router,
      };
      const counting = Counting.make();
      yield* swap(permit2, order).pipe(counting.provide);
      assert.strictEqual(counting.count("eth_sendRawTransaction"), 2);
      yield* swap(permit2, order).pipe(counting.provide);
      assert.strictEqual(counting.count("eth_sendRawTransaction"), 3);
      const { got, left, allowed } = yield* Call.all({
        got: Erc20(weth).balanceOf(alice.address),
        left: Erc20(usdt).balanceOf(alice.address),
        allowed: Permit2(permit2).allowance(alice.address, usdt, router),
      });
      assert.deepStrictEqual({ got, left }, { got: 60n, left: 40n });
      // all of each permit was used, and the next one has the next nonce
      assert.deepInclude(allowed, { amount: 0n, nonce: 2 });
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("gives a permit to Permit2 itself, by the struct that was signed", () =>
    Effect.gen(function* () {
      const permit2 = yield* deploy(Permit2Code);
      const { address: owner } = alice;
      const now = yield* Call.timestamp;
      const message = {
        details: { token: permit2, amount: 5n, expiration: Number(now) + 60, nonce: 0 },
        spender: owner,
        sigDeadline: now + 60n,
      };
      const domain = { name: "Permit2", chainId: ANVIL, verifyingContract: permit2 };
      const signature = yield* Signer.signTypedData(PermitSingle({ domain, message }));
      yield* Tx.send(permit(owner, message, signature).at(permit2));
      const allowed = yield* Permit2(permit2).allowance(owner, permit2, owner);
      assert.deepInclude(allowed, { amount: 5n, nonce: 1 });
    }).pipe(Effect.provide(Alice), quickly),
  );
});
