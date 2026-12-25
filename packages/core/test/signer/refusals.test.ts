import { readdirSync, readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Connection, type Eip1193, RpcError, TransportError } from "../../src/index.ts";
import * as Refusals from "../../src/signer/refusals.ts";
import { unsent } from "../../src/signer/unsent.ts";
import { refusal, refusedToSend } from "../../src/signer/wallet/failures.ts";
import { lies } from "./lies.ts";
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

const refusals: Readonly<
  Record<string, readonly [Refusals.Refusal | undefined, string | undefined]>
> = {
  // for a reason that no `SignerError` has: it stays the answer of the node
  unnamed: [undefined, undefined],
  "already-known": ["alreadyKnown", "AlreadyKnown"],
  // the signer reads it itself, and what is left of it stays the answer of the node
  "nonce-too-low": ["nonceTooLow", undefined],
  busy: ["busy", undefined],
  "nonce-too-high": ["nonceTooHigh", undefined],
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
const isRefusal = (
  error: Parameters<typeof Refusals.isRefusal>[0],
  method = "eth_sendRawTransaction",
) => Refusals.isRefusal(error, method);
const refused = (message: string) => Refusals.of(said(-32000, message));

describe("what a node means by refusing a transaction", () => {
  it.each(answers)("$name", ({ error, refusal, reason }) => {
    assert.strictEqual(Refusals.of(error), refusal);
    assert.isTrue(isRefusal(error));
    const failure = unsent(error);
    assert.strictEqual(failure?.reason._tag, reason);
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

  it("an answer says that the chain has no EIP-7702, in one of the texts or in none", () => {
    const { isWithoutDelegation, withoutDelegation } = Refusals;
    const names = answers.filter(({ error }) => isWithoutDelegation(error)).map(({ name }) => name);
    assert.deepStrictEqual(
      names.filter((name) => !name.includes("unnamed-no-delegation")),
      // the words for a type the chain does not have, whichever it is
      ["hedera/unnamed-type.io", "monad/unnamed-type.io"],
    );
    assert.lengthOf(names, 9);
    for (const text of withoutDelegation) {
      assert.isTrue(
        answers.some(({ error }) => error.message.toLowerCase().includes(text)),
        `no answer holds "${text}"`,
      );
    }
  });

  it("every text has an answer that holds it, and every answer a text", () => {
    const { unnamed } = Refusals;
    for (const { refusal } of answers) {
      assert.isNotEmpty(refusal === undefined ? unnamed : Refusals.texts[refusal]);
    }
    for (const [refusal, texts] of Object.entries({ ...Refusals.texts, undefined: unnamed })) {
      const messages = answers
        .filter((answer) => String(answer.refusal) === refusal)
        .map((answer) => answer.error.message.toLowerCase());
      for (const text of texts) {
        assert.isTrue(
          messages.some((message) => new RegExp(`\\b${text}\\b`).test(message)),
          `no answer holds "${text}"`,
        );
      }
    }
  });

  it("reads the words whatever is around them, and whatever their case", () => {
    assert.strictEqual(refused("Nonce Too Low"), "nonceTooLow");
    assert.strictEqual(refused("rejected: nonce too low (tx 3, state 5)"), "nonceTooLow");
    assert.strictEqual(refused("ALREADY KNOWN"), "alreadyKnown");
    assert.strictEqual(refused("Known transaction"), "alreadyKnown");
    assert.strictEqual(refused("err: insufficient funds for transfer"), "insufficientFunds");
    assert.strictEqual(refused("rejected: Authority Already Reserved (0x12)"), "busy");
    assert.strictEqual(refused("Nonce Too High: tx 9, state 5"), "nonceTooHigh");
    // as a wallet writes the whole answer of its node into its own message
    assert.strictEqual(
      refused(`Error: {"value":{"code":-32603,"data":{"message":"already known"}}}`),
      "alreadyKnown",
    );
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
      // these name a transaction that is known where they do not end with it
      "Known transaction type: 0x03 is not enabled",
      "failed to validate the transaction. reason: already known on-chain, or duplicated",
      "Transaction nonce is consumed by a pending code delegation of the sender, so it can never be executed",
      "exceeds block gas limit",
      "sender not an eoa",
      "txpool is full",
      "",
    ]) {
      assert.isUndefined(refused(message), message);
      assert.isUndefined(unsent(said(-32000, message)), message);
    }
  });

  /** `Error("insufficient funds")`, `Panic(0x11)` and an error of a contract's own. */
  const reason =
    "0x08c379a000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000012696e73756666696369656e742066756e64730000000000000000000000000000";
  const panic = "0x4e487b710000000000000000000000000000000000000000000000000000000000000011";
  const custom = "0x356680b7";

  it.each([
    ["the code and the word", said(3, "execution reverted: insufficient funds")],
    ["the word, whatever the code", said(-32000, "reverted with reason 'insufficient funds'")],
    [
      "Moonbeam: the code of an internal error",
      said(-32603, "VM Exception while processing transaction: revert Insufficient funds"),
    ],
    ["the code, with words of the contract alone", said(3, "insufficient funds")],
    ["the code, with no data in it", said(3, "insufficient funds", "0x")],
    ["the code and the data of any error", said(3, "insufficient funds for gas", custom)],
    ["the data of Error(string), whatever the code", said(-32603, "insufficient funds", reason)],
    ["the data of Panic(uint256)", said(-32000, "insufficient funds", panic)],
    ["Parity's way to write the data", said(-32015, "insufficient funds", `Reverted ${reason}`)],
    ["the data in an error", said(-32603, "insufficient funds", { code: 3, data: reason })],
    [
      "the data in the error a wallet wraps",
      said(-32603, "insufficient funds", { originalError: 1, data: { code: 3, data: reason } }),
    ],
  ])("a revert is the contract's: %s", (_, error) => {
    assert.isUndefined(Refusals.of(error));
    assert.isUndefined(unsent(error));
  });

  it("a contract that says a request is pending is no open prompt", () => {
    const words = "Request of type 'withdraw' already pending for origin";
    assert.isTrue(Refusals.isPending(said(-32603, words)));
    // the address of an app is no revert
    assert.isTrue(Refusals.isPending(said(-32002, `${words} https://revert.example`)));
    for (const error of [
      said(3, words),
      said(-32603, `execution reverted: ${words}`),
      said(-32603, words, reason),
    ]) {
      assert.isFalse(Refusals.isPending(error), error.message);
      assert.strictEqual(tagged(refusal("sign the message")(error)), "SignerError Unknown");
    }
  });

  it("the code of a revert is zkSync's for an account that cannot pay, in its own words only", () => {
    const zksync = "failed to validate the transaction. reason: insufficient funds for gas + value";
    assert.strictEqual(Refusals.of(said(3, zksync)), "insufficientFunds");
    assert.strictEqual(Refusals.of(said(3, zksync, "0x")), "insufficientFunds");
    assert.isUndefined(Refusals.of(said(3, "insufficient funds")));
    assert.isUndefined(Refusals.of(said(3, "nonce too low")));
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

describe("whether an answer says that the transaction was not taken", () => {
  const http = (status: number) =>
    new TransportError.TransportError({
      reason: { _tag: "HttpStatus", status, body: "" },
      message: `HTTP ${status}`,
    });
  const lost = (reason: "Unreachable" | "ConnectionLost" | "Unserializable") =>
    new TransportError.TransportError({ reason: { _tag: reason }, message: reason });

  it.each([
    ["it was not read", said(-32700, "no")],
    ["it is no request", said(-32600, "no")],
    ["there is no such method", said(-32601, "timeout is not a method")],
    ["it has no transaction in it", said(-32602, "no")],
    ["the method is not supported", said(-32004, "no")],
    ["EIP-7966, of one that is not ready", said(5, "no", `0x${"11".repeat(32)}`)],
    ["EIP-7966, of one above a gap", said(6, "no", "0x5")],
    ["words that are known, whatever the code", said(-32603, "insufficient funds")],
    [
      "words that are known, in the error of the node",
      said(-32603, "x", { message: "underpriced" }),
    ],
    ["too many requests", http(429)],
    ["a session that ended", http(401)],
    ["a key without the right", http(403)],
    ["it was never written", lost("Unserializable")],
    ["a revert, whose words are the contract's", said(3, "execution reverted: deadline passed")],
    ["words that are known, before those of a loss", said(-32000, "connection: nonce too low")],
    ["Base, of a wait", said(-32000, "time out too long, timeout: 7000 ms, max: 6000 ms")],
  ])("it does: %s", (_, error) => {
    assert.isTrue(isRefusal(error));
    assert.isFalse(Refusals.isUnknown(error));
  });

  it.each([
    ["Geth", said(-32000, "a sentence nobody knows")],
    ["the code of a transaction that is refused", said(-32003, "no")],
    ["Nethermind and Besu", said(-32010, "no")],
    ["zkSync", said(3, "max fee per pubdata byte is too low")],
    ["a word in another", said(-32000, "eofs and disconnections")],
    ["a number that is no status", said(-32000, "gas 500 is not enough")],
  ])("in words that nobody knows, it may: %s", (_, error) => {
    assert.isFalse(isRefusal(error));
    assert.isTrue(Refusals.isUnknown(error));
  });

  it.each(lies)("the words of a lost connection are no answer: $code $message", (lie) => {
    const error = said(lie.code, lie.message);
    assert.isFalse(isRefusal(error));
    assert.isFalse(Refusals.isUnknown(error));
  });

  it("the codes of a bundler are refusals of an operation, and of nothing else", () => {
    for (const code of [-32500, -32502, -32503, -32504, -32508, -32521]) {
      const error = said(code, "AA21 didn't pay prefund");
      assert.isTrue(isRefusal(error, "eth_sendUserOperation"));
      assert.isFalse(isRefusal(error));
      assert.isFalse(Refusals.isUnknown(error));
    }
    assert.isFalse(isRefusal(said(-32509, "no"), "eth_sendUserOperation"));
  });

  it.each([
    ["the proxy of Optimism, with HTTP 504", said(-32015, "gateway timeout")],
    ["Geth, whose method still runs", said(-32002, "request timed out")],
    ["a gateway", said(-32603, "upstream request timeout")],
    ["a limit of any kind", said(-32005, "rate limited")],
    ["the code of a refusal, about time", said(-32000, "context deadline exceeded")],
    ["the same, in one word", said(-32010, "Request timeout. Please try again.")],
    ["the same, in two", said(-32003, "the request timed out")],
    ["the same, as a name", said(-32000, "ERR_TIMEOUT")],
    ["the server behind it is not there", said(-32000, "service temporarily unavailable")],
    ["the same, with the code of zkSync", said(3, "502 Bad Gateway")],
    ["the same, in the error a wallet wraps", said(-32000, "x", { message: "unexpected EOF" })],
    ["an internal error", said(-32603, "Internal error")],
    ["the first code of gateways", said(-32011, "no backends available for method")],
    ["the last one", said(-32020, "mirror node upstream failure")],
    ["a code nobody knows", said(1, "no")],
    ["EIP-7966, of one that is in the pool", said(4, "not processed", `0x${"11".repeat(32)}`)],
    [
      "Hardhat, once the transaction is mined",
      said(-32603, "Transaction reverted: invalid signature"),
    ],
    ["HTTP 502", http(502)],
    ["HTTP 400, of a proxy that read half of it", http(400)],
    ["the node was not reached", lost("Unreachable")],
    ["the connection went", lost("ConnectionLost")],
  ])("it does not: %s", (_, error) => {
    assert.isFalse(isRefusal(error));
    assert.isFalse(Refusals.isUnknown(error));
  });

  const method = "pimlico_getUserOperationStatus";

  it.each([
    ["there is no such method", said(-32601, "no")],
    ["the method is not supported", said(-32004, "no")],
    ["a wallet", said(4200, "no")],
    ["Candide and Alchemy", said(-32600, "no")],
    ["it takes other params", said(-32602, "no")],
    ["Geth, in words", said(-32000, `the method ${method} does not exist/is not available`)],
    ["an internal error, in words", said(-32603, "Method not found")],
    ["the server of an app, in words", said(-32501, `Not served: ${method}`)],
    ["the same words, in the error of the node", said(-32603, "x", { message: "Unknown method" })],
    ["HTTP 401", http(401)],
    ["HTTP 403", http(403)],
    ["HTTP 404", http(404)],
    ["HTTP 501", http(501)],
  ])("a question is not taken: %s", (_, error) => {
    assert.isTrue(Refusals.isUnasked(error, method));
  });

  it.each([
    ["too many requests", http(429)],
    ["the same, by its code", said(-32005, "rate limited")],
    ["it took too long to ask", http(408)],
    ["HTTP 500", http(500)],
    ["HTTP 503", http(503)],
    ["an internal error", said(-32603, "Internal error")],
    ["a method that failed", said(-32603, "The method failed: its store is not available")],
    ["a sentence nobody knows", said(-32000, "no")],
    ["the server was not reached", lost("Unreachable")],
    ["the connection went", lost("ConnectionLost")],
  ])("nobody knows what the answer would have been: %s", (_, error) => {
    assert.isFalse(Refusals.isUnasked(error, method));
  });
});

describe("what a wallet wraps", () => {
  const wrapped = (message: string) =>
    said(-32603, "Internal JSON-RPC error.", { code: -32000, message });

  it("the words of its node are read, in the data or in the error it kept", () => {
    assert.strictEqual(
      Refusals.of(wrapped("insufficient funds for transfer")),
      "insufficientFunds",
    );
    assert.strictEqual(Refusals.of(wrapped("transaction underpriced")), "feeTooLow");
    assert.strictEqual(
      Refusals.of(said(-32603, "Internal error", { originalError: { message: "nonce too low" } })),
      "nonceTooLow",
    );
    assert.isUndefined(Refusals.of(wrapped("execution reverted: insufficient funds")));
    for (const data of [{ message: 7 }, { originalError: "nonce too low" }, "nonce too low"]) {
      assert.isUndefined(Refusals.of(said(-32603, "Internal error", data)));
    }
  });

  it.each([
    ["WalletConnect", said(5000, "User rejected.")],
    ["a library", said(-32000, "User rejected the request.")],
    ["another one", said(-32603, "User denied transaction signature.")],
    ["in the error it kept", said(-32603, "x", { message: "User rejected the request." })],
  ])("a user who said no, by another code than 4001: %s", (_, error) => {
    assert.strictEqual(tagged(refusal("connect")(error)), "SignerRejected");
    assert.strictEqual(tagged(refusedToSend("send the transaction", error)!), "SignerRejected");
  });

  it("a contract that says it is no user", () => {
    const error = said(3, "execution reverted: User rejected the request");
    assert.strictEqual(tagged(refusal("connect")(error)), "SignerError Unknown");
  });
});

const outcomes: Readonly<Record<string, string>> = {
  "insufficient-funds": "SignerError InsufficientFunds",
  "fee-too-low": "SignerError FeeTooLow",
  "gas-too-low": "SignerError GasTooLow",
  "already-known": "SignerError AlreadyKnown",
  "replacement-underpriced": "SignerError ReplacementUnderpriced",
  "request-pending": "SignerError RequestPending",
  "chain-mismatch": "SignerError ChainMismatch",
  "unsupported-signing": "TxUnsupported Signing",
  "unsupported-watch-asset": "SignerError Unsupported",
  unknown: "SignerError Unknown",
  rejected: "SignerRejected",
  "unauthorized-no-account": "SignerError Unauthorized",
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
      const failure: { readonly _tag: string; readonly message: string; readonly cause?: unknown } =
        method === "eth_sendTransaction"
          ? yield* Effect.flip(signer.submit(submission))
          : method === "eth_signTransaction"
            ? yield* Effect.flip(signer.signTransaction(from, calls[0], {}))
            : method === "wallet_switchEthereumChain"
              ? yield* Effect.flip(signer.submit({ ...submission, chainId: 10 }))
              : method === "wallet_watchAsset"
                ? yield* watching(provider)
                : refusal("connect")(RpcError.fromWire(error));
      // what may have been sent, and what the network has already: never "nothing was sent"
      const isLost = method === "eth_sendTransaction" && /^(unknown|already-known)/.test(file);
      assert.strictEqual(tagged(failure), isLost ? "TxLost Unanswered" : named(file, outcomes));
      // the words of the wallet stay, but for a refusal: that is the user's. When nobody knows what
      // was sent, the message says what to do, and the words are those of its cause
      const said = isLost ? failure.cause : failure;
      if (failure._tag !== "SignerRejected") assert.include(String(said), error.message);
    }).pipe(node()),
  );

  it("every text has an answer of a wallet that holds it", () => {
    const texts = { "request-pending": Refusals.pending, "chain-mismatch": Refusals.elsewhere };
    for (const [kind, those] of Object.entries(texts)) {
      const messages = answersOf("wallets")
        .filter(({ file }) => file.startsWith(kind))
        .map(({ error }) => error.message.toLowerCase());
      for (const text of those) {
        assert.isTrue(
          messages.some((message) => message.includes(text)),
          `no answer holds "${text}"`,
        );
      }
    }
  });

  it("a contract that writes the words of a wallet on another chain is no wallet", () => {
    const error = said(3, "execution reverted: Chain Id mismatch");
    assert.isFalse(Refusals.isElsewhere(error));
    assert.isUndefined(refusedToSend("send the transaction", error));
  });

  it("a wallet with no account refuses for itself, and not for its user", () => {
    for (const { name, error } of answersOf("wallets")) {
      const accountless = Refusals.isAccountless(RpcError.fromWire(error));
      assert.strictEqual(accountless, name.endsWith("no-account.io"), name);
    }
  });

  it("a request that is open is read before what a node refused", () => {
    const open = "already pending for origin https://app.example";
    for (const error of [said(-32000, `insufficient funds: ${open}`), said(-38014, open)]) {
      assert.strictEqual(
        tagged(refusedToSend("send the transaction", error)!),
        "SignerError RequestPending",
      );
    }
  });

  it("-32601 may be the node's behind the wallet: the message names both", () => {
    const failure = refusal("sign the message")(said(-32601, "the method does not exist"));
    assert.strictEqual(tagged(failure), "SignerError Unsupported");
    assert.strictEqual(
      failure.message,
      "The wallet, or the network it uses, cannot sign the message: the method does not exist",
    );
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
