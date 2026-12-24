import { assert, describe, it } from "@effect/vitest";
import { type Cause, type Duration, Effect, Fiber, Schedule } from "effect";
import {
  type Address,
  Call,
  Connection,
  type Eip1193,
  Erc20,
  Erc4626,
  Signer,
  Transport,
  TransportError,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { CAP, sendNow, setup } from "../tx/kit.ts";
import { asked, ethect, eventually, last, user } from "./ethect.ts";

// The guide `guides/send-errors`, run without React: `say.ts` as the page has it, and the
// component of `DepositButton.tsx` as what it does to its two states. The wallet is a
// `TestWallet` over the anvil of the harness. A test may wait less than two minutes for it, and
// a wait that nobody could answer is asked again after 50 ms, and not 5 s.

// --- `say.ts` -----------------------------------------------------------------------------------

type Failure = Tx.Failure<unknown> | Transport.UnknownChain | Cause.TimeoutError;

/** What the person reads. */
const say = (error: Failure): string => {
  switch (error._tag) {
    case "SignerRejected":
      return ""; // they said no themselves
    case "SignerError":
      return refused(error.reason);
    case "TimeoutError":
      return "Your wallet did not answer. Look at its activity before you try again";
    case "TxReverted":
      return "The vault did not accept this deposit. Your tokens did not move";
    case "TxDropped":
      return "This deposit was not made. You can try again";
    case "TxUnsupported":
      return "This wallet cannot make this deposit. Try another wallet";
    case "RpcError":
    case "TransportError":
      return "We could not reach the network. Nothing was sent. Try again";
    case "AbiError":
      return "Something went wrong on our side. Nothing was sent";
    default:
      return "We could not tell whether this was sent. Look at the activity of your wallet before you try again";
  }
};

const refused = (reason: Signer.Error["reason"]): string => {
  switch (reason) {
    case "InsufficientFunds":
      return "You do not have enough ETH to pay the network fee";
    case "FeeTooLow":
      return "The network fee went up. Try again";
    case "RequestPending":
      return "Your wallet has a request open. Answer it there, then try again";
    case "ReplacementUnderpriced":
      return "You have a transaction still pending. Speed it up or cancel it in your wallet, then try again";
    case "AlreadyKnown":
      return "This deposit may already be sent. Look at the activity of your wallet";
    case "ChainMismatch":
      return "Switch your wallet to Base, then try again";
    case "UnknownChain":
      return "Your wallet does not have Base yet. Add it, then try again";
    case "Unauthorized":
      return "Connect your wallet to continue";
    case "Unsupported":
      return "This wallet cannot make this deposit. Try another wallet";
    case "UnknownBatch":
      return "This wallet does not know your deposit. Open the wallet you sent it with";
    case "GasTooLow":
      return "Something went wrong on our side. Nothing was sent";
    default:
      return "We could not tell whether your wallet sent this. Look at its activity before you try again";
  }
};

// --- `DepositButton.tsx` ------------------------------------------------------------------------

interface Props {
  readonly vault: Address.Address;
  readonly me: Address.Address;
  readonly amount: bigint;
}

const depositButton = ({ vault, me, amount }: Props, patience: Duration.Input = "2 minutes") => {
  /** Every text the component showed. */
  const texts: Array<string> = [];
  const setText = (text: string) => void texts.push(text);

  const deposit = Effect.gen(function* () {
    setText("Confirm in your wallet");
    const pending = yield* Tx.submit(Erc4626(vault).deposit(amount, me)).pipe(
      // A wallet may never answer: the button works again then.
      Effect.timeout(patience),
    );
    setText("Your deposit is on its way");
    yield* Tx.wait(pending).pipe(
      // Reverted or dropped: it is over. Anything else says nothing of it: ask again.
      Effect.retry({
        while: (error) => !Tx.isOutcome(error),
        schedule: Schedule.spaced("50 millis"),
      }),
    );
    setText("Deposited");
  }).pipe(Effect.catch((error) => Effect.sync(() => setText(say(error)))));

  return { texts, deposit };
};

// --- the wallets --------------------------------------------------------------------------------

/** The same wallet, whose answer to a transaction is what `respond` makes of it. */
const answering = (
  { wallet, provider }: TestWallet.TestWallet,
  respond: (send: () => Promise<unknown>) => Promise<unknown>,
): Wallets.Wallet => {
  const answers: Eip1193.Provider = {
    request: (args) =>
      args.method === "eth_sendTransaction"
        ? respond(() => provider.request(args))
        : provider.request(args),
    on: (event, listener) => provider.on(event, listener),
    removeListener: (event, listener) => provider.removeListener(event, listener),
  };
  return { ...wallet, provider: Effect.succeed(answers) };
};

/** It sends, and then says that something went wrong. */
const sentThen = (code: number, message: string) => async (send: () => Promise<unknown>) => {
  await send();
  throw { code, message };
};

/** The page, connected to a wallet of the first account, which let the vault take its tokens. */
const page = ({
  amount = 40n,
  patience,
  respond,
  ...options
}: Omit<TestWallet.Options, "accounts"> & {
  readonly amount?: bigint;
  readonly patience?: Duration.Input;
  readonly respond?: (send: () => Promise<unknown>) => Promise<unknown>;
} = {}) =>
  Effect.gen(function* () {
    const { alice, bob, token, vault } = yield* setup;
    yield* sendNow(alice, Erc20(token).approve(vault, 1000n));
    const wallet = yield* TestWallet.make({ accounts: [alice], ...options });
    const listed = respond === undefined ? wallet.wallet : answering(wallet, respond);
    const app = yield* ethect(Wallets.of([listed]));
    yield* app.click(Connection.connect(listed));
    const { texts, deposit } = depositButton({ vault, me: alice, amount }, patience);
    return {
      alice,
      bob,
      token,
      vault,
      texts,
      click: app.click(deposit),
      /** What the vault holds for the person: whether the deposit was made. */
      shares: Erc4626(vault).balanceOf(alice),
    };
  });

anvil("guide: when a send fails", (it) => {
  it.effect("nothing goes wrong: the button says where the deposit is", () =>
    Effect.gen(function* () {
      const { texts, click, shares } = yield* page();
      yield* click;
      assert.deepStrictEqual(texts, [
        "Confirm in your wallet",
        "Your deposit is on its way",
        "Deposited",
      ]);
      assert.strictEqual(yield* shares, 40n);
    }),
  );

  const refuses = (code: number, message: string) => () => Promise.reject({ code, message });
  for (const [what, options, text] of [
    [
      "the account cannot pay the fee",
      { respond: refuses(-32603, "insufficient funds for gas * price + value: balance 0") },
      "You do not have enough ETH to pay the network fee",
    ],
    ["the person says no", { approve: user("eth_sendTransaction").approve }, ""],
    [
      "the person does not switch the network",
      { chains: [10, 31337], approve: user("wallet_switchEthereumChain").approve },
      "",
    ],
    [
      "the wallet does not know the network",
      { chains: [10] },
      "Your wallet does not have Base yet. Add it, then try again",
    ],
  ] as const) {
    it.effect(`nothing was sent: ${what}`, () =>
      Effect.gen(function* () {
        const { alice, texts, click, shares } = yield* page(options);
        const before = yield* Eth.getTransactionCount(alice, "pending");
        yield* click;
        assert.deepStrictEqual(texts, ["Confirm in your wallet", text]);
        assert.strictEqual(yield* shares, 0n);
        assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
      }),
    );
  }

  for (const [what, respond] of [
    ["its node timed out", sentThen(-32603, "Internal JSON-RPC error.")],
    ["it was disconnected", sentThen(4900, "The wallet is disconnected")],
  ] as const) {
    it.effect(`the wallet sent it, and then ${what}: the person looks before a second try`, () =>
      Effect.gen(function* () {
        const { texts, click, shares } = yield* page({ respond });
        yield* click;
        assert.strictEqual(
          last(texts),
          "We could not tell whether your wallet sent this. Look at its activity before you try again",
        );
        assert.strictEqual(yield* shares, 40n);
      }),
    );
  }

  it.effect("a wallet that never answers gives the button back", () =>
    Effect.gen(function* () {
      const { texts, click } = yield* page({
        silent: ["eth_sendTransaction"],
        patience: "100 millis",
      });
      yield* click; // it ends
      assert.strictEqual(
        last(texts),
        "Your wallet did not answer. Look at its activity before you try again",
      );
    }),
  );

  it.effect("a deposit the vault refuses in its block", () =>
    Effect.gen(function* () {
      const { bob, token, vault, texts, click, shares } = yield* page({ amount: CAP });
      yield* sendNow(bob, { to: token, data: Token.mint(bob, 1n) });
      yield* sendNow(bob, Erc20(token).approve(vault, 1n));
      yield* Chain.automine(false);
      const clicked = yield* Effect.forkChild(click);
      yield* eventually(() => last(texts) === "Your deposit is on its way");
      // somebody else fills the vault first: they pay more
      const { to, data } = yield* Call.encode(Erc4626(vault).deposit(1n, bob));
      const fees = { gas: 200_000n, maxFeePerGas: 10n ** 11n, maxPriorityFeePerGas: 10n ** 11n };
      yield* Eth.sendTransaction({ from: bob, to: to!, data, ...fees });
      yield* Chain.mine();
      yield* Fiber.join(clicked);
      assert.strictEqual(
        last(texts),
        "The vault did not accept this deposit. Your tokens did not move",
      );
      assert.strictEqual(yield* shares, 0n);
    }),
  );

  it.effect("the node of the page is down: the wallet is asked to send nothing", () =>
    Effect.gen(function* () {
      const { alice, vault } = yield* setup;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const { texts, deposit } = depositButton({ vault, me: alice, amount: 40n });
      const down = Transport.Transport.of({
        request: () =>
          Effect.fail(
            new TransportError.TransportError({
              reason: { _tag: "Unreachable" },
              message: "The node could not be reached",
            }),
          ),
      });
      yield* deposit.pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
        Effect.provideService(Transport.Transport, down),
      );
      assert.deepStrictEqual(texts, [
        "Confirm in your wallet",
        "We could not reach the network. Nothing was sent. Try again",
      ]);
      assert.notInclude(yield* asked(wallet), "eth_sendTransaction");
    }),
  );
});

describe("say.ts", () => {
  const reasons: Readonly<Record<Signer.Error["reason"], "maybe sent" | "not sent">> = {
    InsufficientFunds: "not sent",
    FeeTooLow: "not sent",
    GasTooLow: "not sent",
    RequestPending: "not sent",
    ReplacementUnderpriced: "not sent",
    ChainMismatch: "not sent",
    UnknownChain: "not sent",
    Unauthorized: "not sent",
    Unsupported: "not sent",
    AlreadyKnown: "maybe sent",
    UnknownBatch: "maybe sent",
    Disconnected: "maybe sent",
    Unknown: "maybe sent",
    // from a key in the program: no wallet gives these two
    InvalidKey: "maybe sent",
    MissingNonce: "maybe sent",
  };

  it("offers a second try only where nothing was sent", () => {
    for (const [reason, sent] of Object.entries(reasons)) {
      const text = refused(reason as Signer.Error["reason"]);
      const looks = /activity|Open the wallet you sent it with/.test(text);
      assert.strictEqual(looks, sent === "maybe sent", `${reason}: ${text}`);
    }
  });
});
