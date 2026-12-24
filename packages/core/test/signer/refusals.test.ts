import { readdirSync, readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Connection, type Eip1193, RpcError, TransportError } from "../../src/index.ts";
import * as Refusals from "../../src/signer/refusals.ts";
import { unsent } from "../../src/signer/unsent.ts";
import { refusal, refusedToSend } from "../../src/signer/wallet/failures.ts";
import { app, listed } from "../wallets/app.ts";
import { gives, node, over, submission, tagged, wallet } from "./wallet/scripted.ts";

/** The answers of a folder: one folder in it per client or wallet, one file per answer. */
const answersOf = (folder: string) => {
  const root = new URL(`../fixtures/${folder}/`, import.meta.url);
  return readdirSync(root).flatMap((who) =>
    readdirSync(new URL(`${who}/`, root)).map((file) => {
      const lines = readFileSync(new URL(`${who}/${file}`, root), "utf8").split("\n");
      const read = (mark: string) =>
        JSON.parse(lines.find((line) => line.startsWith(mark))!.slice(mark.length));
      return {
        name: `${who}/${file}`,
        who,
        file,
        source: lines[1]!,
        method: read(">> ").method as string,
        error: read("<< ").error as { code: number; message: string; data?: unknown },
      };
    }),
  );
};

/** What a file holds, by how its name begins. */
const named = <A>(file: string, names: Readonly<Record<string, A>>): A => {
  const found = Object.entries(names).find(([name]) => file.startsWith(name));
  if (found === undefined) throw new Error(`${file} does not say what it holds`);
  return found[1];
};

const refusals: Readonly<Record<string, readonly [Refusals.Refusal, string | undefined]>> = {
  "already-known": ["alreadyKnown", "AlreadyKnown"],
  // the signer reads it itself, and what is left of it stays the answer of the node
  "nonce-too-low": ["nonceTooLow", undefined],
  "replacement-underpriced": ["replacementUnderpriced", "ReplacementUnderpriced"],
  "insufficient-funds": ["insufficientFunds", "InsufficientFunds"],
  "gas-too-low": ["gasTooLow", "GasTooLow"],
  "fee-too-low": ["feeTooLow", "FeeTooLow"],
};

/** What each client answered with. The second line of a file says where it comes from. */
const answers = answersOf("refusals").map((answer) => {
  const [refusal, reason] = named(answer.file, refusals);
  return { ...answer, refusal, reason, error: RpcError.fromWire(answer.error) };
});

const said = (code: number, message: string, data?: unknown) =>
  RpcError.fromWire({ code, message, ...(data !== undefined && { data }) });
const refused = (message: string) => Refusals.of(said(-32000, message));

describe("what a node means by refusing a transaction", () => {
  it.each(answers)("$name", ({ error, refusal, reason }) => {
    assert.strictEqual(Refusals.of(error), refusal);
    const failure = unsent(error);
    assert.strictEqual(failure?.reason, reason);
    if (failure === undefined) return;
    // what the node said is not lost: in the message for a log, and whole as the cause
    assert.strictEqual(failure.cause, error);
    assert.isTrue(failure.message.endsWith(`: ${error.message}`), failure.message);
  });

  it("every answer says where it comes from", () => {
    for (const { name, source } of [...answers, ...answersOf("wallets")]) {
      assert.match(
        source,
        /^\/\/ (recorded from \S+ on \d{4}-\d{2}-\d{2}|not recorded: written from the source of )/,
        name,
      );
    }
  });

  it("the table and the answers say the same: every text has an answer, every answer a text", () => {
    for (const [client, texts] of Object.entries(Refusals.clients)) {
      for (const [refusal, words] of Object.entries(texts)) {
        const messages = answers
          .filter((answer) => answer.who === client && answer.refusal === refusal)
          .map((answer) => answer.error.message.toLowerCase());
        for (const text of words) {
          assert.isTrue(
            messages.some((message) => message.includes(text)),
            `no answer of ${client} holds "${text}"`,
          );
        }
      }
    }
    for (const { name, who, refusal, error } of answers) {
      if (error.reason._tag === "InsufficientFunds") continue; // said by its code
      const words = Refusals.clients[who as Refusals.Client][refusal] ?? [];
      assert.isTrue(
        words.some((text) => error.message.toLowerCase().includes(text)),
        `the table has no words of ${who} for ${name}`,
      );
    }
    assert.deepStrictEqual(
      [...new Set(answers.map((answer) => answer.who))].sort(),
      Object.keys(Refusals.clients).sort(),
    );
  });

  it("reads the words whatever is around them, and whatever their case", () => {
    assert.strictEqual(refused("Nonce Too Low"), "nonceTooLow");
    assert.strictEqual(refused("rejected: nonce too low (tx 3, state 5)"), "nonceTooLow");
    assert.strictEqual(refused("ALREADY KNOWN"), "alreadyKnown");
    assert.strictEqual(refused("Known transaction"), "alreadyKnown");
    assert.strictEqual(refused("err: insufficient funds for transfer"), "insufficientFunds");
  });

  it("a code that says it needs no words", () => {
    assert.strictEqual(Refusals.of(said(-38010, "no")), "nonceTooLow");
    assert.strictEqual(Refusals.of(said(-38012, "no")), "feeTooLow");
    assert.strictEqual(Refusals.of(said(-38013, "no")), "gasTooLow");
    assert.strictEqual(Refusals.of(said(-38014, "no")), "insufficientFunds");
  });

  it("guesses nothing from words it does not know", () => {
    for (const message of [
      "unknown transaction type",
      "nonce too high",
      "exceeds block gas limit",
      "sender not an eoa",
      "txpool is full",
      "",
    ]) {
      assert.isUndefined(refused(message), message);
      assert.isUndefined(unsent(said(-32000, message)), message);
    }
  });

  it("does not take the words of a contract for those of a node", () => {
    const words = "insufficient funds";
    for (const error of [
      said(3, `execution reverted: ${words}`),
      said(3, `execution reverted: ${words}`, "0x08c379a0"),
      said(-32000, `VM Exception: reverted with reason string '${words}'`),
      said(3, words, "0x08c379a0"),
    ]) {
      assert.isUndefined(Refusals.of(error), error.message);
    }
  });

  it("is about the answer of a node only", () => {
    const unreachable = new TransportError.TransportError({
      reason: { _tag: "Unreachable" },
      message: "nonce too low",
    });
    for (const failure of [
      unreachable,
      new Error("nonce too low"),
      { _tag: "RpcError" },
      { _tag: "RpcError", message: 7 },
      { _tag: "RpcError", message: "nonce too low" },
      "nonce too low",
      undefined,
      null,
    ]) {
      assert.isUndefined(Refusals.of(failure));
    }
  });
});

const outcomes: Readonly<Record<string, string>> = {
  "insufficient-funds": "SignerError InsufficientFunds",
  "fee-too-low": "SignerError FeeTooLow",
  "gas-too-low": "SignerError GasTooLow",
  "already-known": "SignerError AlreadyKnown",
  "replacement-underpriced": "SignerError ReplacementUnderpriced",
  "request-pending": "SignerError RequestPending",
  "unsupported-signing": "TxUnsupported signing",
  "unsupported-watch-asset": "SignerError Unsupported",
  unknown: "SignerError Unknown",
  rejected: "SignerRejected",
};

/** The failure of a token shown to a wallet the app is connected to. */
const watching = (provider: Eip1193.Provider) =>
  Effect.gen(function* () {
    yield* Connection.connect(listed("test.wallet", provider));
    const options = { address: submission.from, symbol: "TKN", decimals: 6 };
    return yield* Effect.flip(Connection.watchAsset({ type: "ERC20", options }));
  }).pipe(app(), Effect.orDie);

describe("what a wallet means by its answer", () => {
  const { calls, from } = submission;
  it.effect.each(answersOf("wallets"))("$name", ({ file, method, error }) =>
    Effect.gen(function* () {
      const provider = wallet({
        eth_chainId: gives("0x1"),
        eth_requestAccounts: gives([from]),
        [method]: () => Effect.fail(error),
      });
      const signer = yield* over(provider);
      const failure: { readonly _tag: string; readonly message: string } =
        method === "eth_sendTransaction"
          ? yield* Effect.flip(signer.submit(submission))
          : method === "eth_signTransaction"
            ? yield* Effect.flip(signer.signTransaction(from, calls[0], {}))
            : method === "wallet_switchEthereumChain"
              ? yield* Effect.flip(signer.submit({ ...submission, chainId: 10 }))
              : method === "wallet_watchAsset"
                ? yield* watching(provider)
                : refusal("connect")(RpcError.fromWire(error));
      assert.strictEqual(tagged(failure), named(file, outcomes));
      // the words of the wallet stay, but for a refusal: that is the user's
      if (failure._tag !== "SignerRejected") assert.include(failure.message, error.message);
    }).pipe(node()),
  );

  it("every wallet of the table has an answer that holds its words", () => {
    for (const [name, texts] of Object.entries(Refusals.wallets)) {
      const messages = answersOf("wallets")
        .filter(({ who, file }) => who === name && file.startsWith("request-pending"))
        .map(({ error }) => error.message.toLowerCase());
      for (const text of texts) {
        assert.isTrue(
          messages.some((message) => message.includes(text)),
          `no answer of ${name} holds "${text}"`,
        );
      }
    }
  });

  it("-32002 says a request is open where no node has a part, and not of a transaction", () => {
    const error = said(-32002, "Resource unavailable");
    assert.strictEqual(tagged(refusal("sign the message")(error)), "SignerError RequestPending");
    assert.isUndefined(refusedToSend("send the transaction", error));
  });

  it("a request that is open is no refusal of the user, though Rabby gives it the same code", () => {
    const open = said(4001, "please request after current approval resolve");
    const no = said(4001, "User rejected the request.");
    for (const read of [
      refusal("sign the message"),
      (error: RpcError.RpcError) => refusedToSend("send", error),
    ]) {
      assert.strictEqual(tagged(read(open)!), "SignerError RequestPending");
      assert.strictEqual(tagged(read(no)!), "SignerRejected");
    }
  });
});
