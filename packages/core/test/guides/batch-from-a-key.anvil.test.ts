import { assert, it } from "@effect/vitest";
import { Context, Effect, Layer, Logger, Option, Schema } from "effect";
import { createElement, type FunctionComponent } from "react";
import { vi } from "vite-plus/test";
import { mainnet } from "../../src/chains.ts";
import {
  Address,
  Call,
  Delegation,
  Ev,
  Erc20,
  Erc4626,
  type Hash,
  RpcError,
  Signer,
  SignOnly,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Authorization, Eth } from "../../src/rpc.ts";
import { AnvilNode, TestWallet } from "../../src/testing.ts";
import { accounts } from "../crypto/keys.ts";
import { deposit } from "../delegation/kit.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import * as Leased from "../harness/leased.ts";
import { environment, programs } from "../harness/page.ts";
import { Alice, bob, carol, keyOf } from "../signer/local/kit.ts";
import { CAP, quickly, setup } from "../tx/kit.ts";
import { browser } from "./browser.ts";

// The programs of `guides/batch-from-a-key`, taken from the page and run as scripts: on an anvil that
// says it is Ethereum, with a token and a vault at the addresses the page names. Then those that the
// reference has: a batch that is signed now and sent later, a server that pays for a delegation, and
// the price on the page of `Tx.estimate`.

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const VAULT = Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB");
const GUIDE = "guides/batch-from-a-key";

type Calls = ReadonlyArray<Call.Call<unknown, unknown>>;
type Local = Signer.Signer | Signer.Sender | Signer.Authorizer | Transport.Transport;

const priceOfBatch = (calls: Calls, me: Address.Address) =>
  Effect.gen(function* () {
    const data = yield* Delegation.simple7702.encode(yield* Effect.forEach(calls, Call.encode));
    return yield* Tx.estimate({ to: me, data }, { from: me }).pipe(
      Tx.delegate(Delegation.simple7702.address),
    );
  });

const payroll = programs<{
  readonly sign: (calls: Calls) => Effect.Effect<Signer.Signed, Tx.Failure<unknown>, Local>;
  readonly settle: (
    signed: Signer.Signed,
    calls: Calls,
  ) => Effect.Effect<Tx.Receipt | undefined, Tx.Failure<unknown>, Local>;
}>("reference/signer/sign-transaction", ["payroll.ts"]);

const server = programs<{
  readonly sponsor: (
    body: string,
  ) => Effect.Effect<Option.Option<Address.Address>, { readonly _tag: string }, Local>;
}>("reference/delegation/check", ["server.ts"]);

/** What an account sends the server. */
const body = Effect.gen(function* () {
  const authorization = yield* Signer.signAuthorization(Delegation.simple7702.address);
  return yield* Schema.encodeEffect(Schema.fromJsonString(Authorization.schema))(authorization);
});

// --- its surroundings ---------------------------------------------------------------------------

const ready = Effect.tap(setup, () => AnvilNode.placeDelegate(Delegation.simple7702));

/** What a file or a row gives back. */
const kept = (signed: Signer.Signed) => JSON.parse(JSON.stringify(signed)) as Signer.Signed;

const transfersIn = (receipt: Tx.Receipt | undefined) => Ev.decode(Erc20.Transfer, receipt!.logs);

/** Ethereum with what the page names, and nothing that anybody put there before. */
const Ethereum = AnvilNode.http(mainnet).pipe(
  Layer.provideMerge(Leased.layer({ args: ["--chain-id", "1"] })),
);

/** A token and a vault, with 100 of the token for a new key. */
const markets = Effect.gen(function* () {
  yield* Anvil.setCode(USDC, yield* Eth.getCode(yield* deploy(TokenCode)));
  yield* Anvil.setCode(VAULT, yield* Eth.getCode(yield* deploy(VaultCode, USDC, 10n ** 30n)));
  yield* AnvilNode.placeDelegate(Delegation.simple7702);
  return 100n * 10n ** BigInt(yield* Erc20(USDC).decimals());
});

/** Runs a file of the page as `node` does, and gives what it printed. */
const script = (name: string) =>
  Effect.gen(function* () {
    const printed: Array<unknown> = [];
    const log = vi.spyOn(console, "log").mockImplementation((line) => void printed.push(line));
    const files = [...new Set(["contracts.ts", "script.ts", "deposit.ts", name])];
    yield* programs(GUIDE, files).pipe(Effect.ensuring(Effect.sync(() => log.mockRestore())));
    return printed.join("\n");
  });

it.live("the scripts: a new key deposits in one transaction, again, and stops", () =>
  Effect.gen(function* () {
    const amount = yield* markets;
    const { httpUrl } = yield* AnvilNode.AnvilNode;
    const { address } = accounts[7]!;
    yield* environment({ PRIVATE_KEY: accounts[7]!.hex, RPC_URL: httpUrl });
    yield* script("fund.ts");
    assert.strictEqual(yield* Erc20(USDC).balanceOf(address), 100_000_000n);
    yield* Anvil.dealERC20(address, USDC, 2n * amount);

    const types: Array<string | undefined> = [];
    for (const deposits of [1n, 2n]) {
      const said = yield* script("main.ts");
      assert.match(said, /^Deposited: 0x[0-9a-f]{64}$/);
      const hash = said.slice("Deposited: ".length) as Hash.Hash;
      types.push((yield* Eth.getTransactionReceipt(hash))!.type);
      assert.strictEqual(yield* Erc4626(VAULT).balanceOf(address), deposits * amount);
      assert.deepStrictEqual(
        yield* Delegation.get(address),
        Option.some(Delegation.simple7702.address),
      );
    }
    assert.deepStrictEqual(types, ["eip7702", "eip1559"]);
    assert.strictEqual(yield* script("stop.ts"), "The account runs no contract");
    assert.deepStrictEqual(yield* Delegation.get(address), Option.none());
  }).pipe(Effect.scoped, Effect.provide(Ethereum)),
);

it.live("the button: one question to a wallet that batches, and none to one that cannot", () =>
  Effect.gen(function* () {
    const amount = yield* markets;
    const me = accounts[6]!.address;
    yield* Anvil.dealERC20(me, USDC, amount);
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
    const node = yield* Effect.context<Transport.Transport>();
    const { DepositButton } = yield* programs<{ readonly DepositButton: FunctionComponent }>(
      GUIDE,
      ["contracts.ts", "deposit.ts", "DepositButton.tsx"],
      undefined,
      {},
      (code) => code.replace(/import \{ run \} from ".\/ethect";.*/, ""),
    );
    const seen = yield* browser({});
    for (const atomic of ["none", "supported"] as const) {
      const prompts: Array<string> = [];
      const { provider } = yield* TestWallet.make({
        accounts: [me],
        permitted: true,
        atomic,
        approve: ({ method }) => {
          prompts.push(method);
          return true;
        },
      });
      const context = Context.merge(node, yield* Layer.build(Signer.wallet(provider)));
      vi.stubGlobal("run", (effect: Effect.Effect<void, never, Local>) =>
        Effect.runPromiseExit(Effect.provideContext(effect, context as Context.Context<Local>)),
      );
      yield* seen.render(createElement(DepositButton));
      yield* seen.click("Deposit 100 USDC");
      if (atomic === "none") {
        yield* seen.shows("The signer cannot run several calls as one");
        assert.deepStrictEqual(prompts, []);
        assert.strictEqual(yield* Erc4626(VAULT).balanceOf(me), 0n);
      } else {
        yield* seen.shows("Deposited: 0x");
        assert.deepStrictEqual(prompts, ["wallet_sendCalls"]);
        assert.strictEqual(yield* Erc4626(VAULT).balanceOf(me), amount);
      }
    }
  }).pipe(Effect.scoped, Effect.provide(Ethereum)),
);

anvil("what the reference has of a batch from a key", (it) => {
  it.effect("signs the batch, sends it later, and pays once however often it is run", () =>
    Effect.gen(function* () {
      const { token, alice } = yield* ready;
      const calls: Calls = [
        Erc20(token).transfer(bob.address, 5n),
        { to: carol.address, value: 7n },
        Erc20(token).transfer(carol.address, 6n),
      ];
      const { sign, settle } = yield* payroll;
      const before = yield* Eth.getBalance(carol.address, "latest");
      const price = yield* priceOfBatch(calls, alice);
      const signed = kept(yield* sign(calls));
      assert.strictEqual(yield* Erc20(token).balanceOf(bob.address), 0n);

      const receipt = yield* settle(signed, calls);
      const logs: Array<string> = [];
      const again = yield* settle(signed, calls).pipe(
        Effect.provide(
          Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
        ),
      );
      assert.isTrue(
        logs.some((line) => /level=WARN.*(nonce too low|already)/i.test(line)),
        logs[0],
      );
      assert.deepStrictEqual([receipt!.status, receipt!.type], ["success", "eip7702"]);
      assert.strictEqual(again!.transactionHash, receipt!.transactionHash);
      assert.strictEqual(yield* Erc20(token).balanceOf(bob.address), 5n);
      assert.strictEqual(yield* Eth.getBalance(carol.address, "latest"), before + 7n);
      // one transaction, for no more than what was said
      assert.lengthOf(price.fields, 1);
      assert.isTrue(receipt!.gasUsed * receipt!.effectiveGasPrice! <= price.maxFee);
      assert.lengthOf(transfersIn(receipt), 2);
    }).pipe(Effect.scoped, Effect.provide(Alice), quickly),
  );

  it.effect("signs nothing that would revert", () =>
    Effect.gen(function* () {
      const { sign } = yield* payroll;
      const calls = deposit(yield* ready, CAP + 1n);
      const error = yield* Effect.flip(sign(calls));
      assert.strictEqual(error._tag, "TxReverted");
    }).pipe(Effect.scoped, Effect.provide(Alice), quickly),
  );

  it.effect(
    "pays once for a signature that comes three times at once, and again after a failure",
    () =>
      Effect.gen(function* () {
        const { alice } = yield* ready;
        const { sponsor } = yield* server;
        const sent = Eth.getTransactionCount(alice, "latest");
        const nonce = yield* sent;
        const signed = yield* body.pipe(Effect.provide(SignOnly.privateKey(keyOf(bob))));

        // the node is down: nothing is sent, and the signature is not used up
        const down = Effect.updateService(Transport.Transport, (inner) =>
          Transport.Transport.of({
            request: (method, params) =>
              method === "eth_sendRawTransaction"
                ? Effect.fail(RpcError.fromWire({ code: -32000, message: "txpool is full" }))
                : inner.request(method, params),
          }),
        );
        const failed = yield* Effect.flip(sponsor(signed).pipe(down));
        assert.strictEqual(failed._tag, "RpcError");
        assert.strictEqual(yield* sent, nonce);

        const outcomes = yield* Effect.all(
          [1, 2, 3].map(() => Effect.result(sponsor(signed))),
          {
            concurrency: "unbounded",
          },
        );
        const tags = outcomes.map((each) =>
          each._tag === "Success" ? Option.getOrUndefined(each.success) : each.failure._tag,
        );
        // one that is read once the first is in a block finds its nonce used
        const refused = tags.filter((tag) => tag === "AlreadyPaid" || tag === "DelegationSkipped");
        assert.lengthOf(refused, 2);
        assert.include(tags, Delegation.simple7702.address);
        const late = yield* Effect.flip(sponsor(signed));
        assert.strictEqual(late._tag, "DelegationSkipped");
        assert.strictEqual(yield* sent, nonce + 1);
      }).pipe(Effect.scoped, Effect.provide(Alice), quickly),
  );

  it.effect("a batch behind a revoke of the same key fails, and none of its calls ran", () =>
    Effect.gen(function* () {
      const { token, alice } = yield* ready;
      const { settle } = yield* payroll;
      yield* Delegation.set(Delegation.simple7702.address);
      const nonce = yield* Eth.getTransactionCount(alice, "latest");
      const pay = yield* Call.encode(Erc20(token).transfer(bob.address, 5n));
      const batch = { to: alice, data: yield* Delegation.simple7702.encode([pay]) };
      // the revoke takes two nonces, and the batch is signed for the one after
      const signed = yield* Signer.signTransaction(batch, { fields: { nonce: nonce + 2 } });
      yield* Delegation.revoke;
      const failed = yield* Effect.flip(settle(signed, [batch]));
      assert(failed._tag === "TxReverted");
      assert.include(failed.undone, "None of the calls ran");
      const [receipt] = failed.receipts;
      assert.strictEqual(receipt!.status, "success");
      assert.lengthOf(transfersIn(receipt), 0);
      const ran = yield* Delegation.get(alice).pipe(Call.block(receipt!.blockNumber));
      assert.isTrue(Option.isNone(ran));
    }).pipe(Effect.scoped, Effect.provide(Alice), quickly),
  );
});
