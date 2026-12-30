import { useMemo, useState } from "react";
import { type Address, Connection } from "@ethect/core";
import { remembered } from "./ethect.ts";
import { useStream } from "./hooks.ts";
import { useLive } from "./live.ts";
import { Holdings, holdings } from "./Holdings.tsx";
import { countText, ListForm } from "./ListForm.tsx";
import { textOf } from "./list.ts";
import { totalText } from "./payments.ts";
import {
  forget,
  pay,
  resume,
  say,
  type Sending,
  type State,
  Unreadable,
  useSending,
} from "./sending.ts";
import { WalletPicker } from "./WalletPicker.tsx";

const inSafe = `https://app.safe.global/share/safe-app?appUrl=${encodeURIComponent(location.origin)}&chain=eth`;

/** The page in a tab of its own: a wallet of the browser pays. */
export function TabPage() {
  const connection = useStream(Connection.changes, remembered);
  const [account] = connection._tag === "Connected" ? connection.accounts : [];
  return (
    <>
      <p>
        This page is not in a Safe. <a href={inSafe}>Open it in your Safe</a> to have the owners
        sign a list, or pay one from a wallet of this browser.
      </p>
      <WalletPicker connection={connection} />
      {account && <Payer key={account} account={account} />}
    </>
  );
}

function Payer({ account }: { readonly account: Address.Address }) {
  const held = useLive(useMemo(() => holdings(account), [account]));
  const state = useSending(account);
  const [text, setText] = useState("");
  return (
    <>
      <section aria-label="Your account">
        <Holdings account={account} live={held} />
      </section>
      {state.sending instanceof Unreadable ? (
        <section role="alert">
          <p>
            This browser keeps a list that this page cannot read, and some of it may be paid. Load
            the page again, or look at the activity of your wallet before you pay it a second time.
          </p>
          <details>
            <summary>What is kept</summary>
            <code>{state.sending.text}</code>
          </details>
          <button onClick={() => forget(account)}>I looked. Start a new list</button>
        </section>
      ) : state.sending ? (
        <Progress account={account} state={state} sending={state.sending} onEdit={setText} />
      ) : (
        <ListForm
          payer={account}
          held={held.value}
          text={text}
          onText={setText}
          busy={undefined}
          button="Pay"
          notes="The notes stay in this browser."
          onPay={(payments) => {
            pay(account, payments);
            setText("");
          }}
        />
      )}
    </>
  );
}

type ProgressProps = {
  readonly account: Address.Address;
  readonly state: State;
  readonly sending: Sending;
  readonly onEdit: (text: string) => void;
};

/** How far a list is, and what its user can do about it. */
function Progress({ account, state, sending, onEdit }: ProgressProps) {
  const { doing, problem } = state;
  const { asked, paid, payments } = sending;
  const left = payments.length - paid;
  const edit = () => onEdit(textOf(forget(account)));

  if (left === 0) {
    return (
      <section role="status">
        <p className="Executed">
          Paid: {countText(paid)}, {totalText(payments)}
        </p>
        <button onClick={() => forget(account)}>Pay another list</button>
      </section>
    );
  }
  const all = `${paid} of ${countText(payments.length)} made, ${left} left`;
  const these = asked && countText(asked.count);
  return (
    <section role="status">
      <p>{all}</p>
      {problem && <p role="alert">{problem}</p>}
      {doing === "elsewhere" && <p>Another tab is paying this list</p>}
      {doing === "checking" && <p>Checking…</p>}
      {doing === "asking" && <p>Confirm {these} in your wallet</p>}
      {doing === "waiting" && <p>{these} sent. Waiting for the network…</p>}
      {doing === "nothing" && asked && !asked.pending && (
        <>
          <p>
            Your wallet was asked for {these}, and this page does not know what it did. Look at its
            activity: are they there?
          </p>
          <button onClick={() => say(account, true)}>They are there</button>
          <button onClick={() => say(account, false)}>They are not</button>
        </>
      )}
      {doing === "nothing" && !(asked && !asked.pending) && (
        <>
          <button onClick={() => resume(account)}>
            {asked ? "Look again" : `Pay the ${left} left`}
          </button>
          {!asked && <button onClick={edit}>Change what is left</button>}
        </>
      )}
    </section>
  );
}
