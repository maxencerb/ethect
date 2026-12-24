import { Effect, Schedule, Stream } from "effect";
import { useMemo, useRef, useState } from "react";
import { Connection } from "@ethect/core";
import { SafeApp } from "@ethect/core/safe";
import { inWords } from "./errors.ts";
import { chain, remembered, run } from "./ethect.ts";
import { useStream } from "./hooks.ts";
import { useLive } from "./live.ts";
import { Holdings, holdings } from "./Holdings.tsx";
import { ListForm } from "./ListForm.tsx";
import { useOwners } from "./names.ts";
import type { Payment } from "./payments.ts";
import { RunCard } from "./RunCard.tsx";
import { propose, type Run } from "./runs.ts";
import { textOf } from "./list.ts";
import { useRuns } from "./useRuns.ts";

/** The Safe around the page. Its owners and its threshold may change while the page is open. */
const infos = Stream.fromEffectSchedule(
  Effect.retry(SafeApp.info, Schedule.spaced("5 seconds")),
  Schedule.spaced("15 seconds"),
).pipe(Stream.orDie);

/** The page inside Safe{Wallet}. */
export function SafePage() {
  const info = useStream<SafeApp.Info | undefined>(infos, undefined);
  if (info === undefined) return <p>Asking Safe about this Safe…</p>;
  if (info.chainId !== chain.id) {
    return (
      <p role="alert">
        This Safe is on another network. This page pays on {chain.name}: open it from a Safe there.
      </p>
    );
  }
  return <Safe key={info.address} info={info} />;
}

type Asking =
  | { readonly status: "idle"; readonly problem?: string }
  | { readonly status: "checking" | "asking" };

function Safe({ info }: { readonly info: SafeApp.Info }) {
  const { address, owners, threshold, readOnly } = info;
  const isConnected = useStream(Connection.changes, remembered).status === "connected";
  const held = useLive(useMemo(() => holdings(address), [address]));
  const nameOf = useOwners(owners);
  const { runs, problem, add } = useRuns(address);
  const [text, setText] = useState("");
  const [asking, setAsking] = useState<Asking>({ status: "idle" });
  const [shown, setShown] = useState(10);
  /** Whether a window of Safe closed and said nothing: the next one opens once its minute is over. */
  const [isLost, setIsLost] = useState(false);
  /** What was asked for last, at once: a second click comes before React has shown the first. */
  const attempt = useRef<object>(undefined);

  const ask = (payments: ReadonlyArray<Payment>) => {
    if (attempt.current) return;
    const mine = (attempt.current = {});
    const show = (next: Asking) =>
      Effect.sync(() => {
        if (attempt.current !== mine) return;
        if (next.status === "idle") attempt.current = undefined;
        setAsking(next);
      });
    setAsking({ status: "checking" });
    run(
      propose(payments, show({ status: "asking" })).pipe(
        Effect.flatMap((proposed) => {
          add(proposed);
          setIsLost(false);
          setText((now) => (now === text ? "" : now)); // proposed once is enough
          return show({ status: "idle" });
        }),
        Effect.catch((error) => show({ status: "idle", problem: inWords(error) })),
      ),
    );
  };
  // An owner who puts it in a batch of Safe leaves the page with no answer. If one comes, it counts.
  const stopWaiting = () => {
    attempt.current = undefined;
    setIsLost(true);
    setAsking({ status: "idle" });
  };
  const again = ({ payments }: Run) => {
    setText(textOf(payments));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <>
      <section aria-label="This Safe">
        <Holdings account={address} live={held} />
        <p>
          {owners.length === 1 ? "One owner" : `${threshold} of ${owners.length} owners sign`}:{" "}
          {owners.map(nameOf).join(", ")}
        </p>
      </section>
      {readOnly ? (
        <p>You are no owner of this Safe: you see its payments, and cannot propose any.</p>
      ) : (
        <ListForm
          payer={address}
          held={held.value}
          text={text}
          onText={setText}
          busy={
            asking.status !== "idle"
              ? asking.status === "checking"
                ? "Checking…"
                : "Look at the window of Safe…"
              : isConnected
                ? undefined
                : "Connecting to the Safe…"
          }
          button="Propose"
          notes="The notes go into the transaction, where your co-owners read them. So can anyone, for ever."
          onPay={ask}
        />
      )}
      {asking.status === "asking" && (
        <p role="status">
          Sign it in the window of Safe
          {isLost && ", which opens within a minute: the one before may still be there"}.{" "}
          <button onClick={stopWaiting}>The window is gone</button>
        </p>
      )}
      {asking.status === "idle" && asking.problem && <p role="alert">{asking.problem}</p>}

      <section aria-label="Payment runs">
        <h2>Payment runs</h2>
        {problem && <p role="alert">{problem}</p>}
        {runs === undefined && !problem && <p>Asking Safe for its queue…</p>}
        {runs?.length === 0 && <p>None waits. What you propose is here, for every owner.</p>}
        {runs?.slice(0, shown).map((one) => (
          <RunCard
            key={one.id}
            run={one}
            next={info.nonce}
            nameOf={nameOf}
            onAgain={readOnly ? undefined : () => again(one)}
          />
        ))}
        {runs && runs.length > shown && (
          <button onClick={() => setShown(shown + 10)}>Show older runs</button>
        )}
        <p>
          A run is here until its owners pay it or refuse it. What ended before you opened this page
          is in Safe, under Transactions, History.
        </p>
      </section>
    </>
  );
}
