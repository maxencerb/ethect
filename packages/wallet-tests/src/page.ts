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
  "TxReverted ERC20InsufficientBalance": "sent, with its reason",
  "TxReverted ERC4626ExceededMaxDeposit": "sent, with its reason",
  "TxLost UnknownBatch": "sent, and the wallet cannot prove it reverted",
  SignerRejected: "not sent, the user can only refuse",
};

/** What an app meets, and how each wallet does it. */
const rows: ReadonlyArray<readonly [what: string, how: (facts: Facts) => string]> = [
  [
    "the page finds the wallet (EIP-6963)",
    ({ discovery }) => say(yes, discovery.name && discovery.icon),
  ],
  [
    "a reload finds it connected, with no prompt",
    ({ reconnect }) => say({ connected: "yes", disconnected: "no" }, reconnect.after),
  ],
  [
    "the page follows the account the user picks",
    ({ account }) => say(yes, account.told && account.signs),
  ],
  [
    "a chain the app offers is added",
    ({ chains }) => say(yes, chains.added === "switched" && chains.there),
  ],
  [
    "messages and typed data are signed",
    ({ signatures }) => say(yes, signatures.message && signatures.typedData),
  ],
  [
    "typed data for another chain is signed, once ethect has switched the wallet to it",
    ({ typedElsewhere }) => say(yes, typedElsewhere.signed && typedElsewhere.there),
  ],
  [
    "An approval and a deposit",
    ({ batch }) => say({ 1: "one signature", 2: "two signatures" }, batch.signatures),
  ],
  [
    "The same, on a chain the app added",
    ({ elsewhere }) =>
      elsewhere.ended === "included"
        ? say({ 1: "one signature", 2: "two signatures" }, elsewhere.signatures)
        : say({ "SignerError Unauthorized": "refused, with no window" }, elsewhere.ended),
  ],
  ["A transaction that reverts", ({ transaction }) => say(reverted, transaction.reverts)],
  [
    "A switch, while a transaction waits for its user",
    ({ late }) => say({ true: "at once", false: "not answered" }, late.moved),
  ],
  [
    "That transaction, approved after the switch was asked for",
    ({ late }) =>
      say(
        {
          "sent on the first chain": "sent on the chain it is for",
          "sent on the other chain": "**sent on the other chain**",
        },
        late.sent,
      ),
  ],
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
          connected: "a signature waits",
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

/** The user of the suite refuses what they are asked: 4001 is theirs, and the wallet refused nothing. */
const byItself = (answer: string) =>
  answer === "refused: 4001" ? "asks the user" : refused(answer);

/** What it does with a transaction for another chain: it sends it where it is, or refuses it. */
const elsewhere = (answer: string) =>
  answer === "sent on the first chain" ? "sends it on its own chain" : refused(answer);

/** The code each wallet refuses with, where it is the wallet that refuses. */
const codes: ReadonlyArray<readonly [what: string, answer: (facts: Facts["answers"]) => string]> = [
  ["a signature the user refuses", (it) => refused(it.refusedSignature)],
  ["a transaction the user refuses", (it) => refused(it.refusedTransaction)],
  ["a signature of an account it does not hold", (it) => byItself(it.anotherAccount)],
  ["typed data for another chain than the one it is on", (it) => byItself(it.typedElsewhere)],
  [
    "a transaction for another chain than the one it is on",
    (it) => elsewhere(it.transactionElsewhere),
  ],
  ["a switch to a chain it does not know", (it) => refused(it.unknownChain)],
  ["a method it does not have", (it) => refused(it.unknownMethod)],
  ["the status of a batch it does not know", (it) => refused(it.unknownBatch)],
  ["a batch on a chain it does not know", (it) => byItself(it.batchElsewhere)],
  ["a batch with a capability it does not have", (it) => byItself(it.unknownCapability)],
];

/** What a reason is about, for an app. */
const about: Readonly<Partial<Record<Name, string>>> = {
  permissions: "Permissions",
  transaction: "A transaction that reverts",
  capabilities: "Batches",
  batchReverts: "A batch that reverts",
  unknownBatch: "A batch it does not know",
  elsewhere: "A chain your app added",
  locked: "Locked",
  lockedReturn: "Locked, after a reload",
  late: "A switch while a request is open",
  answers: "Direct requests",
};

const line = (cells: ReadonlyArray<string>) => `| ${cells.join(" | ")} |`;

type Row = readonly [what: string, ...cells: ReadonlyArray<string>];

const table = (head: string, wallets: ReadonlyArray<Results>, body: ReadonlyArray<Row>) =>
  [
    line([head, ...wallets.map((wallet) => wallet.name)]),
    line(["---", ...wallets.map(() => "---")]),
    ...body.map(line),
  ].join("\n");

const same = ([, first, ...others]: Row) => others.every((cell) => cell === first);

/** Why a wallet does something its own way: each reason once, with what it is about when that is one thing. */
const reasons = (because: Results["because"]) => {
  const names = (Object.keys(scenarios) as ReadonlyArray<Name>).filter((name) => name in because);
  return [...new Set(names.map((name) => because[name]!))]
    .map((reason) => {
      const [name, ...others] = names.filter((one) => because[one] === reason);
      if (others.length > 0) return `- ${reason}`;
      const what = about[name!];
      if (what === undefined) throw new Error(`The page has no words for ${name}`);
      return `- **${what}.** ${reason}`;
    })
    .join("\n");
};

/** The part of the page the results write. */
export const page = (wallets: ReadonlyArray<Results>): string => {
  const did = rows.map(([what, how]): Row => [
    what,
    ...wallets.map(({ facts }) => how(facts as Facts)),
  ]);
  const said = codes.map(([what, answer]): Row => [
    what,
    ...wallets.map(({ facts }) => answer((facts as Facts).answers)),
  ]);
  // What is the same everywhere is a line, and leaves the table to what is not.
  const everywhere = did.filter((row) => same(row) && row[1] === "yes");
  return [
    "## Side by side",
    "What each extension did when ethect ran against it in a browser. How the page finds the\nwallet, and what a lock does, is known from the extensions alone: a profile of\n[`TestWallet`](/reference/testing/test-wallet/#profiles) does neither by itself.",
    ...(everywhere.length === 0
      ? []
      : ["The same in all of them:", everywhere.map(([what]) => `- ${what}`).join("\n")]),
    table("", wallets, [
      ["Version tested", ...wallets.map(({ version }) => version)],
      ...did.filter((row) => !everywhere.includes(row)),
    ]),
    ...wallets.flatMap(({ name, because }) => [`### ${name}`, reasons(because)]),
    "## Codes",
    "`Connection`, `Signer` and `Tx` read these for you. You need them when your program\n[talks to a wallet directly](/rpc/guides/wallets/).",
    table("The wallet is asked for", wallets, said),
  ].join("\n\n");
};
