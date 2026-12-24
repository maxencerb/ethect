import { Effect } from "effect";
import { Address, Amount, Call, type Chain, Transport, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import type { Wallet } from "@ethect/walletconnect/wallet";
import { amountOf, isKnown, isUnlimited, nameOf } from "./tokens.ts";
import { chainOf, short, type Words } from "./words.ts";

type Asked = Extract<Wallet.Ask, { readonly _tag: "Transaction" | "Calls" }>;

const total = (calls: ReadonlyArray<Call.Encoded>) =>
  calls.reduce((sum, { value }) => sum + value, 0n);

/** What others may take from the account later, in words. */
const allows = (approval: Tx.Approval) => {
  const spender = short(approval.spender);
  switch (approval._tag) {
    case "Token":
      return `let ${spender} take ${
        isUnlimited(approval.amount)
          ? `all your ${nameOf(approval.token)}`
          : amountOf(approval.amount, approval.token)
      }`;
    case "Nft":
      return `let ${spender} take one of your NFTs`;
    case "All":
      return `let ${spender} take all you have in a collection`;
  }
};

const sentence = (parts: ReadonlyArray<string>) => {
  const text = parts.join(", and ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** What the account gives and gets, and who may take more later. */
const effects = (
  calls: ReadonlyArray<Call.Encoded>,
  { approvals, changes, unread }: Tx.Preview<ReadonlyArray<Call.Encoded>, true>,
  coin: string,
) => {
  const facts: Array<readonly [string, string]> = [];
  const gives: Array<string> = [];
  // The ether that leaves is what the calls say. A contract can tell that it is simulated, give the
  // ether back then, and keep it once this is sent.
  const ether = total(calls);
  if (ether > 0n) gives.push(`${Amount.format(ether, 18)} ${coin}`);
  for (const change of changes) {
    const isGiven = change.diff < 0n;
    const units = isGiven ? -change.diff : change.diff;
    const label = isGiven ? "You give" : "You get";
    switch (change._tag) {
      case "Ether":
        facts.push([label, `${Amount.format(units, 18)} ${coin}`]);
        if (isGiven && units > ether)
          gives.push(`${Amount.format(units - ether, 18)} ${coin} more`);
        break;
      case "Token": {
        const amount = amountOf(units, change.token);
        const itself = isKnown(change.token) ? "" : `, which calls itself “${change.symbol ?? ""}”`;
        facts.push([label, `${amount}${itself} (${Address.checksum(change.token)})`]);
        if (isGiven) gives.push(amount);
        break;
      }
      case "Nft":
        facts.push([label, `NFT ${change.id} of ${Address.checksum(change.token)}`]);
        if (isGiven) gives.push("an NFT");
    }
  }
  for (const approval of approvals) {
    facts.push([
      "Who may take it later",
      `${Address.checksum(approval.spender)}, of ${Address.checksum(approval.token)}`,
    ]);
  }
  const parts = [
    ...(calls.some(({ to }) => to === undefined) ? ["put a new contract on the chain"] : []),
    ...(gives.length > 0 ? [`give ${gives.join(" and ")}`] : []),
    ...approvals.map(allows),
  ];
  return { facts, parts, isWhole: unread.length === 0 };
};

/** The most a transaction can cost beside what it sends, set in it: the signer goes no higher. */
const priced = Effect.fnUntraced(function* (ask: Asked, limits: ReadonlyArray<bigint>) {
  const price = 2n * (yield* Eth.gasPrice()); // it still holds if the price goes up meanwhile
  if (ask._tag === "Calls") return { ask, fee: price * limits.reduce((sum, gas) => sum + gas, 0n) };
  const gas = ask.fields.gas ?? limits[0]!; // an app may set any number: the fee shown says it
  return {
    ask: { ...ask, fields: { ...ask.fields, gas, maxFeePerGas: price } },
    fee: price * gas,
  };
});

/**
 * One call or several, run on the node of the chain without sending them. Gives the words, and the ask
 * with its fee, which is the one to sign.
 */
export const calls = (ask: Asked, chainId: number) =>
  Effect.gen(function* () {
    const list = ask._tag === "Calls" ? ask.calls : [ask.call];
    const chain = chainOf(chainId)!; // a session has no other
    const coin = chain.nativeCurrency.symbol;
    const spent = total(list);
    const plain = list.every(({ data }) => data === "0x");
    const targets = list.map(({ to, value }, index) => {
      const ether = value > 0n ? `, with ${Amount.format(value, 18)} ${coin}` : "";
      const label = list.length > 1 ? `Step ${index + 1} goes to` : "It goes to";
      return [label, `${to ? Address.checksum(to) : "a new contract"}${ether}`] as const;
    });
    const quote = plain ? {} : { quote: list.map(({ data }) => data).join("\n\n") };
    const several =
      list.length > 1
        ? ["These are sent one after the other. If one fails, those before it are done"]
        : [];

    const held = yield* Call.balance(ask.from).pipe(Effect.timeout("5 seconds"), Effect.option);
    if (held._tag === "Some" && held.value < spent) {
      const missing = `It takes ${Amount.format(spent, 18)} ${coin}, and you hold ${Amount.format(held.value, 18)}`;
      return { ask, words: { title: "You cannot pay this", warnings: [missing], facts: targets } };
    }

    const run = yield* Effect.result(
      Effect.gen(function* () {
        const preview = yield* Tx.preview(list, { from: ask.from, metadata: true });
        return { preview, ...(yield* priced(ask, preview.gas)) };
      }).pipe(Effect.timeout("10 seconds")),
    );
    if (run._tag === "Failure") {
      const fails = run.failure._tag === "TxReverted";
      const ether = `Give ${Amount.format(spent, 18)} ${coin}`;
      const words: Words = {
        title: fails
          ? "This would fail"
          : spent > 0n
            ? `${ether}${plain ? "" : ", and nobody can say what else"}`
            : "Nobody can say what this does",
        warnings: [
          fails
            ? "The contract refuses it now. You would pay the fee, and get nothing"
            : "Your node could not try it out, and its fee is not known",
          ...several,
        ],
        facts: targets,
        ...quote,
        yes: "Send anyway",
      };
      return { ask, words };
    }

    const { ask: asked, fee, preview } = run.success;
    const { facts, isWhole, parts } = effects(list, preview, coin);
    const isShort = held._tag === "Some" && held.value < spent + fee;
    const warnings = [
      ...(isWhole
        ? []
        : ["Some of what this moves could not be read. It may take more than is said"]),
      ...(preview.approvals.length > 0 ? ["They can take it later, without asking you again"] : []),
      ...(plain
        ? []
        : ["This is what it does now. A contract can do something else once it is sent"]),
      ...(isShort ? [`Your ${coin} may not be enough for the fee`] : []),
      ...several,
    ];
    const words: Words = {
      title:
        parts.length > 0
          ? sentence(parts) + (isWhole ? "" : ", and nobody can say what else")
          : isWhole
            ? "Run a contract that moves nothing we can see"
            : "Nobody can say what this does",
      warnings,
      facts: [...targets, ...facts, feeOf(fee, ask._tag === "Calls", chain)],
      ...quote,
      yes: isWhole ? "Send" : "Send anyway",
    };
    return { ask: asked, words };
  }).pipe(Transport.on(chainId));

/** The fee, rounded up. That of several calls is set by the signer, later: it cannot be promised. */
const feeOf = (wei: bigint, isGuess: boolean, chain: Chain.Any) => {
  const step = 10n ** 12n;
  const amount = Amount.format(((wei + step - 1n) / step) * step, 18);
  const more = chain.opStack ? `, and what ${chain.name} takes to publish it` : "";
  return [
    isGuess ? "Fee, about" : "Fee, at most",
    `${amount} ${chain.nativeCurrency.symbol}${more}`,
  ] as const;
};
