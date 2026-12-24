/**
 * The tables of the documentation page about wallets, made from what the wallets were seen to do.
 * A fact nobody wrote words for is an error: the page never leaves one out.
 */
import type { Results } from "./suite/results.ts";
import { type FactsOf, type Name, scenarios } from "./suite/scenarios.ts";

type Facts = { readonly [N in Name]: FactsOf<N> };

/** The words for a fact. */
const say = (words: Readonly<Record<string, string>>, fact: string | number | boolean): string => {
  const said = words[String(fact)];
  if (said === undefined) throw new Error(`The page has no words for ${JSON.stringify(fact)}`);
  return said;
};
const yes = { true: "yes", false: "no" };

const reverted = {
  "TxReverted ERC20InsufficientBalance": "sent, and the error is read",
  "TxReverted ERC4626ExceededMaxDeposit": "sent, and the error is read",
  "TxReverted RevertUnknown": "sent, and the wallet does not say why",
  SignerRejected: "not sent: the user can only refuse",
};

/** What an app meets, and how each wallet does it. */
const rows: ReadonlyArray<readonly [what: string, how: (facts: Facts) => string]> = [
  ["Found by the page (EIP-6963)", ({ discovery }) => say(yes, discovery.name && discovery.icon)],
  [
    "Found again after a reload, with no prompt",
    ({ reconnect }) => say({ connected: "yes", disconnected: "no" }, reconnect.after),
  ],
  ["Tells the page of another account", ({ account }) => say(yes, account.told && account.signs)],
  [
    "Takes a chain the app offers",
    ({ chains }) => say(yes, chains.added === "switched" && chains.there),
  ],
  [
    "Signs messages and typed data",
    ({ signatures }) => say(yes, signatures.message && signatures.typedData),
  ],
  [
    "Several calls as one",
    ({ capabilities }) =>
      say(
        { supported: "yes", ready: "yes, once the account is upgraded", unsupported: "no" },
        capabilities.atomic,
      ),
  ],
  [
    "An approval and a deposit",
    ({ batch }) => say({ 1: "one signature", 2: "two signatures" }, batch.signatures),
  ],
  [
    "The same, on a chain the app gave it",
    ({ elsewhere }) =>
      elsewhere.ended === "included"
        ? say({ 1: "one signature", 2: "two signatures" }, elsewhere.signatures)
        : say(
            { "SignerError Unauthorized": "refused, until the app asks for the accounts again" },
            elsewhere.ended,
          ),
  ],
  ["A transaction that reverts", ({ transaction }) => say(reverted, transaction.reverts)],
  [
    "A batch that reverts",
    ({ batch, batchReverts }) =>
      batch.signatures === 1 ? say(reverted, batchReverts.ended) : "no batch",
  ],
  [
    "Locked while the page is open",
    ({ locked }) =>
      say(
        {
          connected: "still connected, and a signature waits for the password",
          disconnected: "disconnected",
        },
        locked.state,
      ),
  ],
  [
    "Locked when the page comes back",
    ({ lockedReturn }) =>
      say({ connected: "connected", disconnected: "disconnected" }, lockedReturn.comesBack),
  ],
];

const refused = (answer: string) => {
  const code = /^refused: (-?\d+)$/.exec(answer)?.[1];
  if (code === undefined) throw new Error(`The page expects a refusal, and has ${answer}`);
  return `\`${code}\``;
};

/** The code each wallet refuses with, where it is the wallet that refuses. */
const codes: ReadonlyArray<readonly [what: string, answer: (facts: Facts["answers"]) => string]> = [
  ["The user refuses a signature", (it) => refused(it.refusedSignature)],
  ["The user refuses a transaction", (it) => refused(it.refusedTransaction)],
  ["An account the page is not connected with", (it) => refused(it.anotherAccount)],
  ["A chain it does not know", (it) => refused(it.unknownChain)],
  ["A method it does not have", (it) => refused(it.unknownMethod)],
  ["The status of a batch it does not know", (it) => refused(it.unknownBatch)],
  ["A batch on a chain it does not know", (it) => refused(it.batchElsewhere)],
  ["A batch that asks for a capability it does not have", (it) => refused(it.unknownCapability)],
];

const line = (cells: ReadonlyArray<string>) => `| ${cells.join(" | ")} |`;

const table = (
  head: string,
  wallets: ReadonlyArray<Results>,
  body: ReadonlyArray<readonly [string, (facts: Facts) => string]>,
) =>
  [
    line([head, ...wallets.map((wallet) => wallet.name)]),
    line(["---", ...wallets.map(() => "---")]),
    ...body.map(([what, how]) => line([what, ...wallets.map(({ facts }) => how(facts as Facts))])),
  ].join("\n");

/** Why a wallet does something its own way: each reason once, with what it is about when that is one thing. */
const reasons = (because: Results["because"]) => {
  const names = (Object.keys(scenarios) as ReadonlyArray<Name>).filter((name) => name in because);
  return [...new Set(names.map((name) => because[name]!))]
    .map((reason) => {
      const [name, ...others] = names.filter((one) => because[one] === reason);
      return others.length > 0 ? `- ${reason}` : `- **${scenarios[name!].title}.** ${reason}`;
    })
    .join("\n");
};

/** The part of the page the results write. */
export const page = (wallets: ReadonlyArray<Results>): string =>
  [
    table("", wallets, [["Version tested", () => ""], ...rows]).replace(
      /^\| Version tested .*$/m,
      line(["Version tested", ...wallets.map((wallet) => wallet.version)]),
    ),
    "## The codes they refuse with",
    "`Connection`, `Signer` and `Tx` read these for you. They matter to a program that\n[talks to a wallet directly](/guides/wallets/).",
    table(
      "",
      wallets,
      codes.map(([what, answer]) => [what, ({ answers }) => answer(answers)] as const),
    ),
    "## What each does its own way",
    ...wallets.flatMap(({ name, because }) => [`### ${name}`, reasons(because)]),
  ].join("\n\n");
