import { Stream } from "effect";
import { type ReactNode, useMemo } from "react";
import { Address, type Hash } from "@ethect/core";
import type { Safe } from "@ethect/core/safe";
import { chain } from "./ethect.ts";
import { useStream } from "./hooks.ts";
import { countText } from "./ListForm.tsx";
import { amountText, tokenOf, totalText } from "./payments.ts";
import type { Run } from "./runs.ts";

type Props = {
  readonly run: Run;
  /** The nonce the Safe executes next. */
  readonly next: number;
  readonly nameOf: (owner: Address.Address) => string;
  readonly onAgain: (() => void) | undefined;
};

/** One run, and where it stands. */
export function RunCard({ run, next, nameOf, onAgain }: Props) {
  const { changes, payments, askedAt } = run;
  const status = useStream<Safe.Status | Safe.Missing | "silent" | undefined>(
    useMemo(() => Stream.catch(changes, () => Stream.make("silent" as const)), [changes]),
    undefined,
  );
  const tag = typeof status === "object" ? status._tag : undefined;

  const title = `${countText(payments.length)}: ${totalText(payments)}`;
  return (
    <article aria-label={title}>
      <h3>{title}</h3>
      <p className={tag}>
        {typeof status === "object"
          ? inWords(status, { next, nameOf })
          : status === "silent"
            ? "Safe does not say where this stands. Load the page again"
            : "Asking Safe…"}
      </p>
      <details>
        <summary>Proposed {askedAt?.toLocaleString()}</summary>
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

const inWords = (
  status: Safe.Status | Safe.Missing,
  { next, nameOf }: Pick<Props, "next" | "nameOf">,
): ReactNode => {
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
    case "NonceUsed":
      return "The Safe ran a transaction in this place: this page is finding out whether it was yours";
    case "Executed":
      return <>Paid, in {<Link hash={status.hash} />}</>;
    case "Failed":
      return <>Failed, in {<Link hash={status.hash} />}. Nobody was paid</>;
    case "Replaced":
      return "The owners refused it, or executed something else in its place. Nobody was paid";
    case "Missing":
      return "The queue of the Safe does not have it. Look in Safe before you propose it again";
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
