import { Effect, Fiber } from "effect";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Address, Connection, type Signer, Wallets } from "@ethect/core";
import type { Siwe } from "@ethect/core/siwe";
import { run, type Services } from "./ethect.ts";
import { useStream } from "./hooks.ts";
import * as Server from "./session.ts";
import type { Session } from "./shared.ts";

const remembered = Connection.fromCookie(document.cookie);

type Failure = Server.ServerError | Siwe.Malformed | Signer.Rejected | Signer.Error;

/** One thing at a time. Each of them ends with the session as the server has it, or a sentence. */
function useSession() {
  const [session, setSession] = useState<Session>(); // undefined: not known yet
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef<Fiber.Fiber<void>>(undefined);

  const act = useCallback((action: Effect.Effect<Session, Failure, Services>, doing = "") => {
    if (running.current) return;
    setBusy(true);
    setStatus(doing);
    running.current = run(
      action.pipe(
        Effect.map((session) => {
          setSession(session);
          return "";
        }),
        Effect.catch((error) =>
          Effect.gen(function* () {
            // Another window signed out, or signed in with another account: show what is true now.
            if (error._tag === "ServerError" && (error.status === 401 || error.status === 409)) {
              setSession(yield* Effect.orElseSucceed(Server.read, () => null));
            }
            return error._tag === "SignerRejected" ? "You refused in your wallet" : error.message;
          }),
        ),
        Effect.map(setStatus),
        Effect.ensuring(
          Effect.sync(() => {
            running.current = undefined;
            setBusy(false);
          }),
        ),
      ),
    );
  }, []);

  /** For a wallet whose window was closed, and that never answers. */
  const cancel = () => {
    if (running.current) run(Fiber.interrupt(running.current));
    setStatus("");
  };
  return { session, status, busy, act, cancel };
}

export function App() {
  const connection = useStream<Connection.State>(Connection.changes, remembered);
  const account = connection._tag === "Connected" ? connection.accounts[0] : undefined;
  const { session, status, busy, act, cancel } = useSession();

  // Nobody is signed in while the wallet is on another account than the one of the session. The
  // session stays: the user may go back, and another window may have another wallet.
  const user = session && account && account !== session.address ? null : session;

  // When the page opens, and when the user comes back to it from another tab.
  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && act(Server.read);
    onVisible();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [act]);

  return (
    <main>
      <h1>Addresses you follow</h1>
      {user && <Following session={user} busy={busy} act={act} />}
      {user === null && <SignIn connection={connection} busy={busy} act={act} />}
      {user === undefined && busy && <p>Loading…</p>}
      {status && (
        <p role={busy ? "status" : "alert"}>
          {status} {busy && <button onClick={cancel}>Cancel</button>}
        </p>
      )}
      {user === undefined && !busy && <button onClick={() => act(Server.read)}>Try again</button>}
    </main>
  );
}

type Act = ReturnType<typeof useSession>["act"];
const ASKING = "Confirm in your wallet…";

/** The wallets, or one button when a wallet is connected and has not signed. */
function SignIn(props: { connection: Connection.State; busy: boolean; act: Act }) {
  const { connection, busy, act } = props;
  const wallets = useStream(Wallets.changes, []);
  if (connection._tag === "Connected") {
    return (
      <div className="wallets">
        <button disabled={busy} onClick={() => act(Server.signIn, ASKING)}>
          Sign in as {short(connection.accounts[0])}
        </button>
        <button disabled={busy} onClick={() => run(Connection.disconnect)}>
          Use another wallet
        </button>
      </div>
    );
  }
  return (
    <div className="wallets">
      {wallets.length === 0 && <p>Install a wallet to sign in.</p>}
      {wallets.map((wallet) => (
        <button key={wallet.id} disabled={busy} onClick={() => act(Server.connect(wallet), ASKING)}>
          {wallet.icon && <img src={wallet.icon} alt="" />}
          {wallet.name}
        </button>
      ))}
    </div>
  );
}

/** What the server keeps for the account: a list of addresses. */
function Following(props: { session: NonNullable<Session>; busy: boolean; act: Act }) {
  const { session, busy, act } = props;
  const follow = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = new FormData(event.currentTarget).get("address") as string;
    act(Server.follow(session.address, typed));
  };
  return (
    <>
      <header>
        <span title={Address.checksum(session.address)}>{short(session.address)}</span>
        <button disabled={busy} onClick={() => act(Server.leave)}>
          Sign out
        </button>
      </header>
      {session.following.length === 0 && <p>You follow nobody yet. Add an address.</p>}
      <ul>
        {session.following.map((address) => (
          <li key={address}>
            <code>{Address.checksum(address)}</code>
            <button disabled={busy} onClick={() => act(Server.unfollow(session.address, address))}>
              Unfollow
            </button>
          </li>
        ))}
      </ul>
      {/* The key: a list that has changed empties the field. */}
      <form key={session.following.length} onSubmit={follow}>
        <input name="address" aria-label="Address" placeholder="0x…" autoComplete="off" required />
        <button disabled={busy}>Follow</button>
      </form>
    </>
  );
}

const short = (address: Address.Address) => {
  const text = Address.checksum(address);
  return `${text.slice(0, 6)}…${text.slice(-4)}`;
};
