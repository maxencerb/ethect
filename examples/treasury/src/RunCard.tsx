import { Stream } from "effect";
import { type ReactNode, useEffect, useMemo } from "react";
import { Address, type Hash } from "@ethect/core";
import { type Safe, SafeApp } from "@ethect/core/safe";
import { chain, useStream } from "./ethect.ts";
import { countText } from "./ListForm.tsx";
import { amountText, tokenOf, totalText } from "./payments.ts";
import type { Run } from "./runs.ts";

type Props = {
  readonly run: Run;
  /** The nonce the Safe executes next. */
  readonly next: number;
  readonly nameOf: (owner: Address.Address) => string;
  /** It was replaced, and nobody has said by what yet. */
  readonly onOver: () => void;
  readonly onAgain: (() => void) | undefined;
};

/** One run, and where it stands. Safe{Wallet} says it each time an owner signs. */
export function RunCard({ run, next, nameOf, onOver, onAgain }: Props) {
  const { pending, payments, askedAt, instead } = run;
  const status = useStream<Safe.Status | "silent" | undefined>(
    useMemo(
      () => SafeApp.changes(pending).pipe(Stream.catch(() => Stream.make("silent" as const))),
      // The run is read again each minute: what is followed is the same while its hash is.
      // oxlint-disable-next-line react/exhaustive-deps
      [pending.id],
    ),
    undefined,
  );
  const tag = typeof status === "object" ? status._tag : undefined;
  const isUnexplained = tag === "Replaced" && instead === undefined;
  useEffect(() => {
    if (isUnexplained) onOver();
    // oxlint-disable-next-line react/exhaustive-deps
  }, [isUnexplained]);

  const title = `${countText(payments.length)}: ${totalText(payments)}`;
  return (
    <article aria-label={title}>
      <h3>{title}</h3>
      <p className={tag}>
        {typeof status === "object"
          ? inWords(status, { instead, next, nameOf })
          : status === "silent"
            ? "Safe does not say where this stands. Load the page again"
            : "Asking Safe…"}
      </p>
      <details>
        <summary>Proposed {askedAt.toLocaleString()}</summary>
        <table>
          <tbody>
            {payments.map((payment, index) => (
              <tr key={index}>
                <td>
                  <code>{Address.checksum(payment.to)}</code>
                </td>
                <td>{amountText(payment.amount, tokenOf(payment))}</td>
                <td>{payment.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {onAgain && (tag === "Replaced" || tag === "Failed") && (
        <button onClick={onAgain}>Start again from this list</button>
      )}
    </article>
  );
}

interface Around extends Pick<Props, "next" | "nameOf"> {
  readonly instead: Run["instead"];
}

const inWords = (status: Safe.Status, { instead, next, nameOf }: Around): ReactNode => {
  const { confirmedBy, nonce, notYet, required } = status;
  const and = (owners: ReadonlyArray<Address.Address>) => listed("and", owners.map(nameOf));
  const missing = required - confirmedBy.length;
  const before = nonce - next;
  switch (status._tag) {
    case "Confirming":
      return `${confirmedBy.length === 0 ? "Nobody signed yet" : `Signed by ${and(confirmedBy)}`}. ${
        missing === notYet.length
          ? `Waits for ${and(notYet)}`
          : `Waits for ${missing} of ${listed("or", notYet.map(nameOf))}`
      }`;
    case "Confirmed":
      return `Signed by ${and(confirmedBy)}. ${
        before > 0
          ? `Waits for ${before === 1 ? "the transaction" : `the ${before} transactions`} before it`
          : "One of you has to execute it, in Safe"
      }`;
    case "Executed":
      return <>Paid, in {<Link hash={status.hash} />}</>;
    case "Failed":
      return <>Failed, in {<Link hash={status.hash} />}. Nobody was paid</>;
    case "Replaced":
      if (instead === undefined) return "Replaced by another transaction. Nobody was paid";
      return (
        <>
          {instead.isRefusal
            ? "Refused by the owners, in "
            : "Replaced by another transaction of the owners, "}
          <Link hash={instead.hash} />. Nobody was paid
        </>
      );
  }
};

const listed = (type: "and" | "or", names: ReadonlyArray<string>) =>
  new Intl.ListFormat("en", { type: type === "and" ? "conjunction" : "disjunction" }).format(names);

function Link({ hash }: { readonly hash: Hash.Hash }) {
  const text = <code title={hash}>{`${hash.slice(0, 10)}…`}</code>;
  const site = chain.explorers?.[0];
  if (site === undefined) return text; // a local chain
  return (
    <a href={`${site.url}/tx/${hash}`} target="_blank" rel="noreferrer">
      {text}
    </a>
  );
}
