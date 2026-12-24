import { Effect } from "effect";
import { type FormEvent, useState } from "react";
import { Home, Notice } from "./Home.tsx";
import { type Run, start } from "./ethect.ts";
import { create, exists, open } from "./key.ts";
import { live } from "./questions.ts";

const SHORTEST = 8;

/** The password first: it makes the key on the first visit, and opens it on the next ones. */
export function App() {
  const [run, setRun] = useState<Run>();
  const [isNew] = useState(() => !exists());
  const [status, setStatus] = useState("");
  const [isBusy, setBusy] = useState(false);

  if (run !== undefined) return <Home run={run} />;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = new FormData(event.currentTarget);
    const password = typed.get("password") as string;
    if (isNew && password.length < SHORTEST) {
      return setStatus(`Take a password of ${SHORTEST} characters at least`);
    }
    if (isNew && password !== typed.get("again")) {
      return setStatus("The two passwords are not the same");
    }
    setBusy(true);
    setStatus(isNew ? "Making your key…" : "Opening…");
    Effect.runFork(
      (isNew ? create(password) : open(password)).pipe(
        Effect.match({
          onSuccess: (key) => {
            const opened = start(key);
            opened(live);
            setRun(() => opened);
          },
          onFailure: (error) => {
            const isWrong = "reason" in error && error.reason._tag === "WrongPassword";
            setStatus(isWrong ? "This is not the password" : error.message);
            setBusy(false);
          },
        }),
      ),
    );
  };

  return (
    <main>
      <h1>{isNew ? "Make a wallet" : "Open your wallet"}</h1>
      <Notice />
      <form onSubmit={submit}>
        <fieldset disabled={isBusy}>
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete={isNew ? "new-password" : "current-password"}
              autoFocus
            />
          </label>
          {isNew && (
            <label>
              The same again
              <input name="again" type="password" autoComplete="new-password" />
            </label>
          )}
          <button>{isNew ? "Make it" : "Open"}</button>
        </fieldset>
      </form>
      <p role="status">{status}</p>
      {isNew && (
        <p>The key is made here, and stays in this browser. Nobody can give it back to you.</p>
      )}
    </main>
  );
}
