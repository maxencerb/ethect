import { Effect, Stream } from "effect";
import { type FormEvent, useMemo, useState } from "react";
import { Address, Amount, Block, Call, type Chain, Signer, Transport } from "@ethect/core";
import { Anvil } from "@ethect/core/rpc";
import { Relay } from "@ethect/walletconnect/relay";
import { Wallet } from "@ethect/walletconnect/wallet";
import { forgetUnread, useActivity } from "./activity.ts";
import { chains, type Run, useStream } from "./ethect.ts";
import { QuestionView } from "./QuestionView.tsx";
import { notices, question, say } from "./questions.ts";
import { who } from "./words.ts";

const account = Stream.fromEffect(Signer.address).pipe(
  Stream.catch(() => Stream.empty), // a key always has its address
);

/** Without the relay an answer is kept, and "Done" does not mean that the app knows. */
const away = Stream.map(Relay.changes, ({ _tag }) => _tag === "Away");

export function Home({ run }: { readonly run: Run }) {
  const address = useStream<Address.Address | undefined>(run, account, undefined);
  const open = useStream(run, question, undefined);
  const notice = useStream(run, notices, "");
  const isAway = useStream(run, away, false);
  return (
    <main>
      <header>
        <h1>Example wallet</h1>
        <Notice />
      </header>
      {address && (
        <section aria-label="Account">
          <code>{Address.checksum(address)}</code>
          {chains.map((chain) => (
            <Balance key={chain.id} run={run} chain={chain} address={address} />
          ))}
        </section>
      )}
      <p role="status">{notice}</p>
      {isAway && (
        <p role="alert">
          The relay cannot be reached. What you answer goes out once it is back, if the app still
          waits.
        </p>
      )}
      {open && <QuestionView key={open.id} question={open} />}
      <Pair run={run} />
      <Sessions run={run} />
      <Activity />
    </main>
  );
}

function Balance({
  run,
  chain,
  address,
}: {
  readonly run: Run;
  readonly chain: Chain.Chain;
  readonly address: Address.Address;
}) {
  const held = useMemo(
    () =>
      Block.watch.pipe(
        Stream.buffer({ capacity: 1, strategy: "sliding" }),
        Stream.mapEffect(() => Call.balance(address)),
        Stream.map(
          (wei) => `${Amount.format(wei, 18, { digits: 6 })} ${chain.nativeCurrency.symbol}`,
        ),
        Transport.on(chain),
        Stream.catch(() =>
          Stream.concat(
            Stream.succeed("The network does not answer. Trying again…"),
            Stream.fromEffectDrain(Effect.sleep("2 seconds")),
          ),
        ),
        Stream.forever,
      ),
    [chain, address],
  );
  const text = useStream(run, held, "…");
  return (
    <p>
      {chain.name}: <strong>{text}</strong>{" "}
      {chain.local && (
        <button
          onClick={() =>
            run(
              Anvil.setBalance(address, 10n * Amount.ether).pipe(
                Effect.andThen(Anvil.mine()),
                Transport.on(chain),
                Effect.catch(({ message }) => say(message)),
              ),
            )
          }
        >
          Get 10 test ether
        </button>
      )}
    </p>
  );
}

/** The link of an app, pasted. */
function Pair({ run }: { readonly run: Run }) {
  const [isBusy, setBusy] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const link = new FormData(form).get("link") as string;
    setBusy(true);
    run(
      Effect.gen(function* () {
        yield* say("Looking for the app…");
        yield* Wallet.pair(link.trim());
        yield* say("");
        form.reset();
      }).pipe(
        Effect.catch(({ message }) => say(message)),
        Effect.ensuring(Effect.sync(() => setBusy(false))),
      ),
    );
  };
  return (
    <form onSubmit={submit}>
      <fieldset disabled={isBusy}>
        <label>
          Link of an app
          <input name="link" placeholder="wc:…" autoComplete="off" spellCheck={false} />
        </label>
        <button>Connect</button>
      </fieldset>
    </form>
  );
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

/** The apps that may ask, each until it is disconnected. */
const connected = Wallet.changes.pipe(
  Stream.mapEffect(
    Effect.forEach((session) =>
      Effect.map(session.get, ({ expiresAt }) => ({ session, expiresAt })),
    ),
  ),
);
function Sessions({ run }: { readonly run: Run }) {
  const all = useStream(run, connected, []);
  return (
    <section aria-labelledby="apps">
      <h2 id="apps">Connected apps</h2>
      {all.length === 0 && <p>None. Paste the link of one above.</p>}
      <ul>
        {all.map(({ expiresAt, session }) => {
          const { name, site } = who(session.app);
          return (
            <li key={session.topic}>
              <span>
                {name}, {site}
                <small>until {day.format(expiresAt.epochMilliseconds)}</small>
              </span>
              <button onClick={() => run(session.disconnect)}>Disconnect</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const states = {
  begun: "Begun, and nobody knows if it was done. Look before you say yes to it again",
  sent: "Sent, waiting for its block",
  done: "Done",
  failed: "Failed",
  unclear: "Sent, and nobody can tell what became of it. Look before you say yes to it again",
};

function Activity() {
  const { deeds, hasUnread } = useActivity();
  if (deeds.length === 0 && !hasUnread) return null;
  return (
    <section aria-labelledby="activity">
      <h2 id="activity">What you agreed to</h2>
      {hasUnread && (
        <div role="alert" className="notice">
          <p>
            This browser keeps more that this wallet cannot read. Look at your account before you
            say yes to something a second time.
          </p>
          <button onClick={forgetUnread}>I looked. Forget it</button>
        </div>
      )}
      <ul>
        {deeds.map(({ app, at, hashes, id, state, title, why }) => (
          <li key={id}>
            <span>
              {title}
              <small>
                for “{app}”, {day.format(at)}
              </small>
              {hashes.map((hash) => (
                <small key={hash}>{hash}</small>
              ))}
            </span>
            <span>
              {states[state]}
              {state === "failed" && why && <small>{why}</small>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export const Notice = () => (
  <p className="notice">This wallet is an example to learn from: never put money in it.</p>
);
