import { Effect, Fiber, Schedule, Stream } from "effect";
import { useMemo, useRef, useState } from "react";
import { SafeApp } from "@ethect/core/safe";
import { inWords } from "./errors.ts";
import { chain, run, useConnection, useLive, useStream } from "./ethect.ts";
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
  const isConnected = useConnection().status === "connected";
  const held = useLive(useMemo(() => holdings(address), [address]));
  const nameOf = useOwners(owners);
  const { runs, problem, refresh, add } = useRuns(address);
  const [text, setText] = useState("");
  const [asking, setAsking] = useState<Asking>({ status: "idle" });
  const [shown, setShown] = useState(10);
  /** What was asked for last, at once: a second click comes before React has shown the first. */
  const attempt = useRef<object>(undefined);
  /** What waits for the window of Safe. */
  const waiting = useRef<Fiber.Fiber<void, unknown>>(undefined);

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
    // One that has no answer would hold this one back for ever.
    const before = waiting.current;
    waiting.current = run(
      (before ? Fiber.interrupt(before) : Effect.void).pipe(
        Effect.andThen(propose(payments, show({ status: "asking" }))),
        Effect.flatMap((pending) => {
          add({ pending, payments, askedAt: new Date() });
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
    setAsking({ status: "idle" });
    refresh();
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
          Sign it in the window of Safe. <button onClick={stopWaiting}>The window is gone</button>
        </p>
      )}
      {asking.status === "idle" && asking.problem && <p role="alert">{asking.problem}</p>}

      <section aria-label="Payment runs">
        <h2>Payment runs</h2>
        {problem && <p role="alert">{problem}</p>}
        {runs === undefined && !problem && <p>Asking Safe for its queue…</p>}
        {runs?.length === 0 && <p>None yet. What you propose is here, for every owner.</p>}
        {runs?.slice(0, shown).map((one) => (
          <RunCard
            key={one.pending.id}
            run={one}
            next={info.nonce}
            nameOf={nameOf}
            onOver={refresh}
            onAgain={readOnly ? undefined : () => again(one)}
          />
        ))}
        {runs && runs.length > shown && (
          <button onClick={() => setShown(shown + 10)}>Show older runs</button>
        )}
      </section>
    </>
  );
}
