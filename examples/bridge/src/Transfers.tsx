import { DateTime, Effect } from "effect";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Address, Call, type Chain } from "@ethect/core";
import { type Deposit, Withdrawal } from "@ethect/core/op-stack";
import { fromOf, toOf } from "./bridge.ts";
import { ethereum, l2, USUAL } from "./chains.ts";
import { type Failure, inWords } from "./errors.ts";
import { run } from "./ethect.ts";
import { useRun } from "./hooks.ts";
import { useLive } from "./live.ts";
import { find, replace } from "./find.ts";
import {
  advance,
  follow,
  type Place,
  redeliver,
  settleNext,
  stand,
  type Standing,
} from "./follow.ts";
import { away, moment } from "./time.ts";
import { showFee } from "./tokens.ts";
import { hashOf, remove, type Transfer, type Unread, useKept } from "./transfers.ts";

export function Transfers({ account }: { readonly account: Address.Address | undefined }) {
  const { transfers, unread } = useKept();
  // Dates are said from the clock of the chain, which decides, and not from the one of this device.
  const { value: now } = useLive(Call.timestamp, ethereum);
  return (
    <section aria-label="Transfers">
      <h2>Transfers</h2>
      {transfers.length + unread.length === 0 && <p className="note">None on this device.</p>}
      {unread.map((each) => (
        <UnreadCard key={each.id} unread={each} />
      ))}
      {transfers.map((transfer) => (
        <TransferCard key={transfer.id} transfer={transfer} account={account} now={now} />
      ))}
      <Find />
    </section>
  );
}

/** A transfer is on its way behind it, maybe: it is said, and found again on the two chains. */
function UnreadCard({ unread: { id, hash } }: { readonly unread: Unread }) {
  return (
    <article aria-label="A transfer that cannot be read">
      <p className="warning">
        A transfer is kept here that this page cannot read. What was moved is safe on the chains:
        find it again with the hash of its first transaction. Your wallet has it.
      </p>
      <HashForm label="Hash" action="Find it" initial={hash} onHash={(text) => replace(id, text)} />
      <button className="quiet" onClick={() => remove(id)}>
        Remove from the list
      </button>
    </article>
  );
}

type State = "done" | "now" | "later";
function Step({ state, children }: { readonly state: State; readonly children: React.ReactNode }) {
  return (
    <li data-state={state} aria-current={state === "now" ? "step" : undefined}>
      {children}
    </li>
  );
}
const at = (current: number, step: number): State =>
  step < current ? "done" : step === current ? "now" : "later";

interface CardProps {
  readonly transfer: Transfer;
  readonly account: Address.Address | undefined;
  readonly now: bigint | undefined;
}

function TransferCard({ transfer, account, now }: CardProps) {
  const [place, setPlace] = useState<Place>();
  const isKnown = transfer.first !== undefined;
  useRun(
    useMemo(
      () => follow(transfer, setPlace),
      // What is kept of a transfer changes on the way. Its first transaction is the same.
      [transfer.id, isKnown],
    ),
  );
  const hash = hashOf(transfer);
  const isOver = place?._tag === "Arrived" || place?._tag === "Failed";
  return (
    <article aria-label={`${transfer.what} to ${toOf(transfer.direction).name}`}>
      <header>
        <h3>
          {transfer.what} to {toOf(transfer.direction).name}
        </h3>
        {hash && <CopyLink hash={hash} />}
      </header>
      {place?._tag === "Asked" && <Unsure transfer={transfer} />}
      {place?._tag === "Failed" && <p role="alert">{place.text}</p>}
      {transfer.direction === "deposit" ? (
        <DepositSteps place={place} />
      ) : (
        <WithdrawalSteps transfer={transfer} place={place} account={account} now={now} />
      )}
      {(isOver || transfer.direction === "withdrawal") && isKnown && (
        <button className="quiet" onClick={() => remove(transfer.id)}>
          Remove from the list
        </button>
      )}
    </article>
  );
}

const DEPOSIT = { Asked: 0, Mining: 1, Crossing: 2, Undelivered: 2, Started: 2, Arrived: 3 };

function DepositSteps({ place }: { readonly place: Place | undefined }) {
  if (place === undefined || place._tag === "Failed") return null;
  const current = DEPOSIT[place._tag];
  return (
    <>
      <ol>
        <Step state={at(current, 0)}>Signed</Step>
        <Step state={at(current, 1)}>
          In a block of {ethereum.name} <small>{USUAL.block}</small>
        </Step>
        <Step state={at(current, 2)}>
          Arrived on {l2.name} <small>{USUAL.crossing}</small>
        </Step>
      </ol>
      {place._tag === "Undelivered" && <Retry retry={place.retry} chain={l2} />}
    </>
  );
}

function Retry({ retry, chain }: { readonly retry: Deposit.Retry; readonly chain: Chain.Chain }) {
  const [isBusy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ text: string; isDone: boolean }>();
  const ask = () => {
    setBusy(true);
    setAnswer(undefined);
    run(
      redeliver(retry, chain).pipe(
        Effect.match({
          onSuccess: () => setAnswer({ text: `It is on ${chain.name} now`, isDone: true }),
          onFailure: (error: Failure) => setAnswer({ text: inWords(error, chain), isDone: false }),
        }),
        Effect.ensuring(Effect.sync(() => setBusy(false))),
      ),
    );
  };
  if (answer?.isDone) return <p className="done">{answer.text}</p>;
  return (
    <>
      <p className="warning">
        It reached {chain.name} but was not handed over, most often for too little gas. It is not
        lost: ask again, with a transaction on {chain.name}.
      </p>
      {answer && <p role="alert">{answer.text}</p>}
      <button onClick={ask} disabled={isBusy}>
        {isBusy ? `Asking ${chain.name} again…` : "Ask again"}
      </button>
    </>
  );
}

function WithdrawalSteps({ place, ...props }: CardProps & { readonly place: Place | undefined }) {
  if (place?._tag === "Started") {
    // One transaction can start several: each one is proved and finished on its own.
    return place.withdrawals.map((withdrawal, index) => (
      <section key={withdrawal.hash} aria-label={`Withdrawal ${index + 1}`}>
        {place.withdrawals.length > 1 && (
          <h4>
            {index + 1} of {place.withdrawals.length}
          </h4>
        )}
        <Standings {...props} withdrawal={withdrawal} />
      </section>
    ));
  }
  if (place?._tag !== "Asked" && place?._tag !== "Mining") return null;
  return <WithdrawalList current={place._tag === "Asked" ? 0 : 1} />;
}

/** The three transactions of a withdrawal, with what is between them. */
function WithdrawalList({ current }: { readonly current: number }) {
  return (
    <ol>
      <Step state={at(current, 1)}>
        Started on {l2.name} <small>{USUAL.block}</small>
      </Step>
      <Step state={at(current, 2)}>
        {ethereum.name} hears of it <small>{USUAL.claim}</small>
      </Step>
      <Step state={at(current, 3)}>Proved on {ethereum.name}</Step>
      <Step state={at(current, 4)}>
        Time to object <small>{USUAL.challenge}</small>
      </Step>
      <Step state={at(current, 5)}>Finished on {ethereum.name}</Step>
    </ol>
  );
}

const WITHDRAWAL = {
  WaitingToProve: 2,
  ReadyToProve: 3,
  ChallengePeriod: 4,
  ReadyToFinalize: 5,
  Finalized: 6,
};

function Standings({
  transfer,
  withdrawal,
  account,
  now,
}: CardProps & { readonly withdrawal: Withdrawal.Withdrawal }) {
  const [standing, setStanding] = useState<Standing>();
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const next = transfer.next?.withdrawal === withdrawal.hash ? transfer.next : undefined;
  const nextId =
    next &&
    JSON.stringify(next.pending, (_, value) => (typeof value === "bigint" ? `${value}` : value));

  // Asked anew after each transaction: what was read before it is over.
  useEffect(() => setStanding(undefined), [nextId, account]);
  useRun(
    useMemo(
      () => (nextId === undefined ? stand(withdrawal, account, setStanding) : Effect.void),
      [withdrawal.hash, account, nextId],
    ),
  );
  useRun(
    useMemo(
      () =>
        nextId === undefined
          ? Effect.void
          : Effect.map(settleNext(transfer), (text) => setProblem(text)),
      [nextId],
    ),
  );

  if (next) {
    const [name, current] = next.step === "prove" ? ["proof", 3] : ["last transaction", 5];
    return (
      <>
        <WithdrawalList current={current as number} />
        <p>
          The {name} is on its way to a block of {ethereum.name}…
        </p>
      </>
    );
  }
  if (standing === undefined) return <p className="note">Looking on {ethereum.name}…</p>;
  const { status, ready, later } = standing;

  const act = () => {
    setBusy(true);
    setProblem("");
    run(
      advance(transfer, withdrawal, account!).pipe(
        Effect.match({
          onSuccess: setProblem,
          onFailure: (error: Failure) => setProblem(inWords(error, ethereum)),
        }),
        Effect.ensuring(Effect.sync(() => setBusy(false))),
      ),
    );
  };
  const isDue = status._tag === "ReadyToProve" || status._tag === "ReadyToFinalize";
  const { to } = Withdrawal.describe(withdrawal);
  return (
    <>
      {status._tag !== "Paused" && <WithdrawalList current={WITHDRAWAL[status._tag]} />}
      {"refused" in status && (
        <p className="warning">
          The claim this withdrawal was proved with was refused. It has to be proved again. Nothing
          is lost.
        </p>
      )}
      <Next status={status} now={now ?? BigInt(DateTime.toEpochMillis(status.readAt) / 1000)} />
      {later !== undefined && (
        <p className="note">
          It should cost about {showFee(later)}, on {ethereum.name}
        </p>
      )}
      {isDue && ready && (
        <p className="note">
          {ready.problem ? "" : `Costs about ${showFee(ready.fee)} on ${ethereum.name}`}
        </p>
      )}
      {isDue && ready?.problem && !problem && <p role="alert">{ready.problem}</p>}
      {problem && <p role="alert">{problem}</p>}
      {isDue && account && to && to !== account && (
        <p className="warning">
          It goes to {Address.checksum(to)}, and not to your account. You pay this step for them.
        </p>
      )}
      {isDue &&
        (account ? (
          <button onClick={act} disabled={isBusy || !ready || ready.problem !== undefined}>
            {status._tag === "ReadyToProve" ? "Prove" : "Finish"}
          </button>
        ) : (
          <p className="note">Connect a wallet to go on. Any account can do it.</p>
        ))}
    </>
  );
}

/** What comes next, when, and on which chain. */
function Next({ status, now }: { readonly status: Withdrawal.Status; readonly now: bigint }) {
  switch (status._tag) {
    case "WaitingToProve":
      return (
        <p>
          Next: a transaction on {ethereum.name}, to prove it.{" "}
          {status.until
            ? `It can be done ${away(status.until, now)}: ${moment(status.until)}.`
            : `It can be done once ${ethereum.name} has heard of it, usually in ${USUAL.claim}.`}
        </p>
      );
    case "ReadyToProve":
      return (
        <p>
          Prove it now, on {ethereum.name}. The last step comes{" "}
          {status.games[0].finalizableAt
            ? `${away(status.games[0].finalizableAt, now)}: ${moment(status.games[0].finalizableAt)}.`
            : `${USUAL.challenge} later.`}
        </p>
      );
    case "ChallengePeriod":
      return (
        <p>
          Next: the last transaction, on {ethereum.name}.{" "}
          {status.until
            ? `It can be done ${away(status.until, now)}: ${moment(status.until)}. You can close this page until then.`
            : "Somebody objects to the claim it was proved with: nobody can say when this ends."}
        </p>
      );
    case "ReadyToFinalize":
      return <p>Finish it, on {ethereum.name}: what you moved comes out.</p>;
    case "Paused":
      return (
        <p className="warning">
          The bridge is paused. What is in it is safe, and nobody can take it out until it opens
          again.
        </p>
      );
    case "Finalized":
      if (status.undelivered) {
        return <Retry retry={Withdrawal.retry(status.undelivered)} chain={ethereum} />;
      }
      return <p className="done">Done. It is out on {ethereum.name}.</p>;
  }
}

/** The page was closed while the wallet was open: only its owner can tell what happened there. */
function Unsure({ transfer }: { readonly transfer: Transfer }) {
  return (
    <>
      <p className="warning">
        Your wallet was asked, and did not answer yet. If this page was closed in between, look at
        the activity of the wallet on {fromOf(transfer.direction).name}: give its hash here if it
        was sent, remove it if not.
      </p>
      <HashForm label="Hash" action="Follow it" onHash={(text) => replace(transfer.id, text)} />
      <button className="quiet" onClick={() => remove(transfer.id)}>
        It was not sent
      </button>
    </>
  );
}

function CopyLink({ hash }: { readonly hash: string }) {
  const [isCopied, setCopied] = useState(false);
  const link = `${location.origin}${location.pathname}#${hash}`;
  return (
    <button
      className="quiet"
      title="To go on from another device"
      onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}
    >
      {isCopied ? "Copied" : "Copy link"}
    </button>
  );
}

function Find() {
  // A link from another device ends with the hash of a first transaction.
  useRun(
    useMemo(
      () =>
        Effect.suspend(() => {
          const hash = location.hash.slice(1);
          return hash === "" ? Effect.void : Effect.asVoid(find(hash));
        }),
      [],
    ),
  );
  return (
    <details>
      <summary>Find a transfer</summary>
      <p className="note">With the hash of its first transaction, from any device.</p>
      <HashForm label="Hash of the first transaction" action="Find" onHash={find} />
    </details>
  );
}

function HashForm({
  label,
  action,
  initial = "",
  onHash,
}: {
  readonly label: string;
  readonly action: string;
  readonly initial?: string | undefined;
  readonly onHash: typeof find;
}) {
  const [text, setText] = useState(initial);
  const [answer, setAnswer] = useState("");
  const [isBusy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    run(
      Effect.map(onHash(text), (answer) => {
        setAnswer(answer);
        setBusy(false);
        if (answer === "") setText("");
      }),
    );
  };
  return (
    <form onSubmit={submit}>
      <label>
        {label}
        <input value={text} onChange={({ target }) => setText(target.value)} placeholder="0x…" />
      </label>
      {answer && <p role="alert">{answer}</p>}
      <button disabled={isBusy || text === ""}>{action}</button>
    </form>
  );
}
