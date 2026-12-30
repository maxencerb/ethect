import { Effect } from "effect";
import { describe } from "vite-plus/test";
import { Abi, Address, Call, Erc20, Hash, Hex, Transport, Tx } from "@ethect/core";
import { EntryPoint } from "@ethect/core/erc4337";
import { Deposit, Withdrawal } from "@ethect/core/op-stack";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { ethereum, l2 } from "../src/chains.ts";
import { expect, test } from "./app.ts";
import {
  act,
  as,
  card,
  carry,
  CBETH,
  connect,
  DAY,
  ETHER,
  fill,
  forward,
  HOUR,
  move,
  sent,
  start,
  step,
} from "./person.ts";

const MULTICALL3 = Address.makeUnsafe("0xcA11bde05977b3631167028862bE2a173976CA11");
const Multicall = Abi.parse([
  "struct Call3Value { address target; bool allowFailure; uint256 value; bytes callData; }",
  "function aggregate3Value(Call3Value[] calls) payable",
]);

/**
 * A stand-in for an entry point. It gives the L2 the call that follows an account in its data, then
 * logs `UserOperationEvent`, as when an operation of that account ran.
 */
const standIn = (passer: Address.Address) =>
  Hex.concat([
    "0x602036038060206000376000600091600034", // the data after the account, to memory
    "0x73",
    passer,
    "0x5af1602052600060005260006040526000606052", // call it: nonce 0, success, cost 0, gas 0
    "0x60006000356000357f",
    Hash.keccak256Utf8("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)"),
    "0x60806000a400",
  ]);

describe.concurrent("withdrawals", () => {
  test("takes ether back in three transactions, with a reload between each", async ({ app }) => {
    await start(app);
    await app.page.reload();
    await expect(card(app)).toContainText(/It can be done in \d+ minutes/);
    await expect(card(app)).toContainText(/It should cost about 0\.\d+ ETH, on Local Ethereum/);

    await forward(app, HOUR);
    await expect(step(app)).toContainText("Proved");
    await expect(card(app)).toContainText("Costs about");
    await act(app, "Prove");
    await app.approve(); // the wallet goes to Ethereum
    const count = await sent(app);
    await app.approve();
    await expect.poll(() => sent(app)).toBe(count + 1);
    await app.page.reload(); // the page may not have heard the answer of the wallet
    await expect(step(app)).toContainText("Time to object");
    await expect(card(app)).toContainText("It can be done in 5 days");

    await forward(app, 6 * DAY);
    await expect(step(app)).toContainText("Finished");
    await app.page.reload();
    await act(app, "Finish");
    await app.approve();
    await expect(card(app)).toContainText(`Done. It is out on ${ethereum.name}`);
    const { alice } = app.world.accounts;
    const ether = await app.run(Call.balance(alice).pipe(Transport.on(ethereum)));
    expect(ether).toBeGreaterThan(10_000n * ETHER + (ETHER * 9n) / 10n);
  });

  test("proves again when the claim was refused, and waits when the bridge is paused", async ({
    app,
  }) => {
    await start(app);
    await forward(app, HOUR);
    await act(app, "Prove");
    await app.approve();
    await app.approve();
    await expect(step(app)).toContainText("Time to object");

    await app.faster(5);
    await app.run(app.world.rollup.refuse);
    await expect(card(app)).toContainText("was refused. It has to be proved again");
    await app.run(app.world.rollup.pause(true));
    await expect(card(app)).toContainText("The bridge is paused");
    await app.run(app.world.rollup.pause(false));
    await app.run(app.world.rollup.propose);
    await act(app, "Prove");
    await app.approve();
    await expect(step(app)).toContainText("Time to object");
    await expect(card(app)).not.toContainText("was refused");
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("withdrawals, at night", () => {
  test("keeps ether for the fee", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await fill(app, ethereum.name, "ETH", "10000");
    await expect(app.page.getByRole("alert")).toHaveText(
      /^You need 10,000\.\d+ ETH on Local Base, and have 10,000 ETH$/,
    );
    await app.page.getByRole("button", { name: "Max" }).click();
    await expect(app.page.getByRole("button", { name: "Move to Local Ethereum" })).toBeEnabled();
    await expect(app.page.getByLabel("Amount")).toHaveValue(/^9999\.\d+$/);
  });

  test("offers the L2 to a wallet that does not know it", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await fill(app, ethereum.name, "ETH", "1");
    await move(app, ethereum.name);
    await app.reject();
    await expect(app.page.getByRole("alert")).toHaveText(
      "You refused in your wallet. Nothing was moved",
    );
    await expect(app.page.getByRole("article")).toHaveCount(0);
    await move(app, ethereum.name);
    await app.approve(); // go there: it cannot, and adds the chain
    await app.approve(); // go there
    await app.approve();
    await expect(step(app)).toContainText("hears of it");
  });

  test("says that somebody else has finished it", async ({ app }) => {
    await start(app);
    await forward(app, HOUR);
    await act(app, "Prove");
    await app.approve();
    await app.approve();
    await expect(step(app)).toContainText("Time to object");
    await forward(app, 6 * DAY);
    await expect(step(app)).toContainText("Finished");

    // The page asks nothing while the node is away: it still shows the button.
    const hash = await app.page.evaluate(
      () => JSON.parse(Object.entries(localStorage)[0]![1]).first.hashes[0],
    );
    await app.run(
      Effect.gen(function* () {
        const receipt = yield* Eth.getTransactionReceipt(hash).pipe(Transport.on(l2));
        const [withdrawal] = yield* Withdrawal.of(l2, receipt!).pipe(Transport.on(l2));
        const status = yield* Withdrawal.status(withdrawal!);
        if (status._tag !== "ReadyToFinalize") return yield* Effect.die(status._tag);
        yield* as("bob", app, Tx.send(Withdrawal.finalize(withdrawal!, status.proof)));
      }).pipe(Transport.on(ethereum)),
    );
    await expect(card(app)).toContainText(`Done. It is out on ${ethereum.name}`);
  });

  test("says what the wallet lacks for the last steps", async ({ app }) => {
    const { alice } = app.world.accounts;
    await app.run(Anvil.setBalance(alice, 1n).pipe(Transport.on(ethereum)));
    await start(app);
    await forward(app, HOUR);
    await expect(card(app).getByRole("alert")).toContainText(`on ${ethereum.name}, and have`);
    await expect(card(app).getByRole("button", { name: "Prove" })).toBeDisabled();
  });

  test("follows two withdrawals of one transaction, found by its hash", async ({ app }) => {
    const hash = await app.run(
      Effect.gen(function* () {
        const { bob } = app.world.accounts;
        const calls = yield* Effect.forEach([1n, 2n], (n) => {
          const call = Withdrawal.ether({ to: bob, value: n * ETHER });
          return Effect.map(Call.encode(call), ({ to, value, data }) => ({
            target: to!,
            allowFailure: false,
            value: value ?? 0n,
            callData: data,
          }));
        });
        const both = Multicall(MULTICALL3)
          .aggregate3Value(calls)
          .pipe(Tx.value(3n * ETHER));
        const receipt = yield* as("bob", app, Tx.send(both));
        return receipt.transactionHash;
      }).pipe(Transport.on(l2)),
    );
    const page = await app.device({ timezoneId: "Asia/Tokyo" });
    await page.goto(`/#${hash}`);
    const found = page.getByRole("article", { name: "1 ETH and 2 ETH" });
    await expect(found.getByRole("region")).toHaveCount(2);
    await expect(found).toContainText("GMT+9");
  });

  test("shows a smart account its own withdrawal, and none of those in its bundle", async ({
    app,
  }) => {
    const { alice, bob } = app.world.accounts;
    const { address } = EntryPoint.v08;
    const hash = await app.run(
      Effect.gen(function* () {
        const calls = yield* Effect.forEach([alice, bob], (account, index) => {
          const call = Withdrawal.ether({ to: account, value: BigInt(index + 1) * ETHER });
          return Effect.map(Call.encode(call), ({ to, value, data }) => ({
            passer: to!,
            target: address,
            allowFailure: false,
            value: value ?? 0n,
            callData: Hex.concat([Hex.padStart(account, 32), data]),
          }));
        });
        yield* Anvil.setCode(address, standIn(calls[0]!.passer));
        const bundle = Multicall(MULTICALL3)
          .aggregate3Value(calls)
          .pipe(Tx.value(3n * ETHER));
        const receipt = yield* as("carol", app, Tx.send(bundle));
        return receipt.transactionHash;
      }).pipe(Transport.on(l2)),
    );
    // What the page keeps when the wallet of alice answers with the transaction of its bundler.
    const first = { _tag: "Transactions", hashes: [hash], from: alice, chainId: l2.id };
    const kept = { id: "1", direction: "withdrawal", account: alice, what: "1 ETH", first };
    await app.page.evaluate((text) => localStorage.setItem("bridge:1", text), JSON.stringify(kept));
    for (const _ of ["the first time", "from what the page kept of it since"]) {
      await app.page.reload();
      await expect(card(app).getByRole("region")).toHaveCount(1);
      await expect(step(app)).toContainText("hears of it");
    }
  });

  test("takes no other transaction for a withdrawal that nobody is sure of", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await fill(app, ethereum.name, "ETH", "1");
    await move(app, ethereum.name);
    await app.approve(); // the wallet goes to the L2
    await expect(app.page.locator("dialog[data-wallet]")).toContainText("eth_sendTransaction");
    await app.page.reload();
    await app.reject(); // nobody hears it
    const { transactionHash } = await app.run(
      as("bob", app, Tx.send({ to: app.world.accounts.bob, value: 1n })).pipe(Transport.on(l2)),
    );
    await card(app).getByLabel("Hash").fill(transactionHash);
    await act(app, "Follow it");
    await expect(card(app).getByRole("alert")).toContainText("moves nothing over the bridge");
    await expect(card(app)).toContainText("1 ETH");
  });

  test("says that a withdrawal goes to somebody else before its fee is paid", async ({ app }) => {
    const { bob } = app.world.accounts;
    const { transactionHash } = await app.run(
      as("bob", app, Tx.send(Withdrawal.ether({ to: bob, value: ETHER }))).pipe(Transport.on(l2)),
    );
    await forward(app, HOUR);
    await app.page.goto(`/#${transactionHash}`);
    await app.page.reload();
    await connect(app, "Batching Wallet");
    await expect(card(app).getByRole("button", { name: "Prove" })).toBeEnabled();
    await expect(card(app)).toContainText(`It goes to ${Address.checksum(bob)}`);
  });

  test("asks again for a token that did not come out", async ({ app }) => {
    const { alice } = app.world.accounts;
    const { ethereum: token, l2: remoteToken } = CBETH!.at!;
    await app.run(
      Effect.gen(function* () {
        yield* Tx.send(Erc20(token).approve(l2.opStack.l1StandardBridge, ETHER));
        yield* Tx.send(Deposit.erc20(l2, { token, remoteToken, to: alice, amount: ETHER }));
      }).pipe((effect) => as("carol", app, effect), Transport.on(ethereum)),
    );
    await carry(app);
    const withdrawal = await app.run(
      Effect.gen(function* () {
        const call = Withdrawal.erc20({ token: remoteToken, to: alice, amount: ETHER });
        const receipt = yield* as("alice", app, Tx.send(call));
        return (yield* Withdrawal.of(l2, receipt))[0]!;
      }).pipe(Transport.on(l2)),
    );
    await forward(app, HOUR);
    /** The step that is due, sent by somebody else. */
    const next = Effect.gen(function* () {
      const status = yield* Withdrawal.status(withdrawal);
      const { on } = Transport;
      if (status._tag === "ReadyToProve") {
        const proof = yield* Withdrawal.prove(withdrawal, status.games).pipe(on(l2));
        yield* as("bob", app, Tx.send(proof));
      } else if (status._tag === "ReadyToFinalize") {
        yield* as("bob", app, Tx.send(Withdrawal.finalize(withdrawal, status.proof)));
      } else yield* Effect.die(status._tag);
    }).pipe(Transport.on(ethereum));
    await app.run(next);
    await forward(app, 6 * DAY);
    // The token takes all the gas there is, for a while.
    const code = await app.run(Eth.getCode(token).pipe(Transport.on(ethereum)));
    await app.run(Anvil.setCode(token, "0xfe").pipe(Transport.on(ethereum)));
    await app.run(next);
    await app.run(Anvil.setCode(token, code).pipe(Transport.on(ethereum)));

    await app.page.goto(`/#${withdrawal.transactionHash}`);
    await app.page.reload();
    await connect(app, "Batching Wallet");
    await expect(card(app)).toContainText("1 cbETH");
    await expect(card(app)).toContainText("was not handed over");
    await act(app, "Ask again");
    await app.approve();
    await expect(card(app)).toContainText(`It is on ${ethereum.name} now`);
    const units = await app.run(Erc20(token).balanceOf(alice).pipe(Transport.on(ethereum)));
    expect(units).toBe(1_001n * ETHER);
    await app.page.reload();
    await expect(card(app)).toContainText(`Done. It is out on ${ethereum.name}`);
  });

  test("goes on with one chain while the other is away", async ({ app }) => {
    await start(app);
    await app.faster(5);
    app.node("ethereum", "down");
    await expect(app.page.getByRole("alert").first()).toContainText(
      `${ethereum.name} does not answer`,
    );
    await app.page.reload();
    await expect(card(app)).toContainText(`Looking on ${ethereum.name}`);
    await expect(app.page.getByText(`You have on ${l2.name}`)).toBeVisible();
    app.node("ethereum", "up");
    await expect(step(app)).toContainText("hears of it");
    await expect(app.page.getByRole("alert")).toHaveCount(0);
  });

  test("does not prove a withdrawal that the L2 took back", async ({ app }) => {
    await start(app);
    await app.run(
      Effect.gen(function* () {
        yield* Anvil.mine();
        yield* AnvilNode.reorg(2);
      }).pipe(Transport.on(l2)),
    );
    await forward(app, HOUR);
    await expect(card(app).getByRole("alert")).toContainText("took this withdrawal back");
    await expect(card(app).getByRole("button", { name: "Prove" })).toBeDisabled();
  });
});
