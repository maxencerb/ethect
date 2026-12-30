/** What the page does with a wallet, and what it says before and after. */
import { Effect, type Layer, Option, Record, Schema } from "effect";
import { type Chain, type Hash, type Signer, Wallets } from "@ethect/core";
import type { Files } from "./Code.ts";
import { networks } from "./networks.ts";
import { ask } from "./programs/ask.ts";
import askSource from "./programs/ask.ts?raw";
import { check } from "./programs/check.ts";
import checkSource from "./programs/check.ts?raw";
import { follow } from "./programs/follow.ts";
import followSource from "./programs/follow.ts?raw";
import { move } from "./programs/move.ts";
import moveSource from "./programs/move.ts?raw";
import { send } from "./programs/send.ts";
import sendSource from "./programs/send.ts?raw";
import serverSource from "./programs/server.ts?raw";
import { sign, TEXT } from "./programs/sign.ts";
import signSource from "./programs/sign.ts?raw";
import type { Wallet } from "./wallets.ts";
import type { Failure } from "./words.ts";

/** What the page says of an action, in words. */
export const Answer = Schema.Struct({
  words: Schema.String,
  /** `null` for what is neither: there is more to come, or they said no. */
  isGood: Schema.NullOr(Schema.Boolean),
  /** The transaction, in the explorer of its network. */
  link: Schema.optional(Schema.String),
  /** What the wallet can do on each network, by the names that it gives. */
  abilities: Schema.optional(
    Schema.Array(
      Schema.Struct({
        network: Schema.String,
        steps: Schema.String,
        all: Schema.Record(Schema.String, Schema.String),
      }),
    ),
  ),
});
export type Answer = typeof Answer.Type;

/** One thing that the page does with a wallet. */
interface Action {
  readonly title: string;
  /** What it does and what it costs, on the network that the wallet is on. */
  readonly about: (network: Chain.Chain | undefined) => string;
  readonly quote?: string;
  readonly buttons: ReadonlyArray<string>;
  /** While the wallet has it. */
  readonly waiting: string;
  readonly files: typeof Files.Type;
  /**
   * Runs the program, for the button at that place. It gives the last answer, and says those before.
   */
  readonly run: (
    say: (words: string, link?: string) => Effect.Effect<void>,
    choice: number,
  ) => Effect.Effect<Answer, Failure, Layer.Success<typeof Wallet>>;
}

const IN_THE_WALLET = "Answer in your wallet.";

export const networkOf = (chainId: number | undefined) => networks.find(({ id }) => id === chainId);

const linkOf = (chainId: number, hash: Hash.Hash | undefined) => {
  const explorer = networkOf(chainId)?.explorers?.[0];
  return explorer && hash && `${explorer.url}/tx/${hash}`;
};

const feeOn = (network: Chain.Chain | undefined) => {
  if (network === undefined) return "You pay the network fee.";
  return network.testnet
    ? `You pay the network fee in the test ether of ${network.name}, which is worth nothing.`
    : `You pay the network fee, in the ether that you have on ${network.name}.`;
};

/** How many times somebody has to approve, when an app has several things to do. */
const stepsOf = ({ atomic, unattended }: Signer.Capabilities) => {
  if (unattended) return "It signs without asking you.";
  switch (atomic) {
    case "supported":
      return "Several steps with one approval.";
    case "ready":
      return "Several steps with one approval, once you let it upgrade your account.";
    case "unsupported":
      return "One approval for each step.";
  }
};

export const Name = Schema.Literals(["sign", "move", "send", "ask"]);
export const actions: Record<typeof Name.Type, Action> = {
  sign: {
    title: "Sign a message",
    about: () =>
      "Your wallet shows this text and asks you to sign it. Then the page checks who signed.",
    quote: TEXT,
    buttons: ["Sign it"],
    waiting: IN_THE_WALLET,
    files: [
      { name: "sign.ts", text: signSource },
      { name: "check.ts", text: checkSource },
      { name: "server.ts", text: serverSource },
    ],
    run: Effect.fnUntraced(function* (say) {
      const signed = yield* sign;
      yield* say("Signed. The page checks it…");
      const isGood = yield* check(signed);
      const words = isGood
        ? "The signature is good: this account signed the text."
        : "The signature is not good: this account did not sign the text.";
      return { words, isGood };
    }),
  },
  move: {
    title: "Switch network",
    about: () => "The page asks your wallet to go to another network. Nothing is sent.",
    buttons: networks.map(({ name }) => name),
    waiting: IN_THE_WALLET,
    files: [{ name: "move.ts", text: moveSource }],
    run: Effect.fnUntraced(function* (_, choice) {
      const network = networks[choice]!;
      yield* move(network);
      return { words: `Your wallet is on ${network.name} now.`, isGood: true };
    }),
  },
  send: {
    title: "Send a transaction",
    about: (network) => `A payment of 0, from your account to itself. ${feeOn(network)}`,
    buttons: ["Send 0 to myself"],
    waiting: IN_THE_WALLET,
    files: [
      { name: "send.ts", text: sendSource },
      { name: "follow.ts", text: followSource },
    ],
    run: Effect.fnUntraced(function* (say) {
      const sent = yield* send;
      const link = linkOf(sent.chainId, sent.pending.hashes?.[0]); // a smart wallet may have none yet
      yield* say("Your wallet has it. Waiting for its block…", link);
      const silence = "Sent. The network does not answer: this page goes on asking.";
      const { blockNumber, transactionHash } = yield* follow(sent, say(silence, link));
      return {
        words: `Done: it is in block ${blockNumber}.`,
        isGood: true,
        link: linkOf(sent.chainId, transactionHash),
      };
    }),
  },
  ask: {
    title: "Ask what the wallet can do",
    about: () =>
      "Some wallets do several steps with one approval, or let a site pay the fee. An app asks before it counts on it. You have nothing to approve.",
    buttons: ["Ask it"],
    waiting: "Your wallet answers by itself.",
    files: [{ name: "ask.ts", text: askSource }],
    run: Effect.fnUntraced(function* () {
      const { answers, wallet } = yield* ask(networks);
      const name = Option.match(yield* Wallets.find(wallet), {
        onNone: () => wallet,
        onSome: ({ name }) => name,
      });
      if (answers.every(({ all }) => Object.keys(all).length === 0)) {
        return { words: `${name} says nothing about it. ${stepsOf(answers[0]!)}`, isGood: null };
      }
      const abilities = answers.map((can, index) => ({
        network: networks[index]!.name,
        steps: stepsOf(can),
        all: Record.map(can.all, (said) => JSON.stringify(said)),
      }));
      return { words: `${name} says:`, isGood: null, abilities };
    }),
  },
};
