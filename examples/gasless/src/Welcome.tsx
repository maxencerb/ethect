import { useState } from "react";
import { comeBack, create, leave, type Mine, register } from "./device.ts";
import { run } from "./ethect.ts";
import { useAction } from "./useAction.ts";

/** A device with no account: make one, join one, or open one again. */
export function Welcome() {
  const [name, setName] = useState("");
  const { busy, problem, start } = useAction();
  const named = name.trim();
  return (
    <>
      <p>Earn on your USDC with a finger or a face. No wallet to install, and no ether to hold.</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          start(create(named, false));
        }}
      >
        <label>
          Name this device
          <input
            value={name}
            maxLength={60}
            placeholder="Ada's laptop"
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p className="warning">
          The passkey of this device is the only key to your account: if you lose it before you add
          a second device, the money is lost, and nobody can get it back.
        </p>
        <div className="buttons">
          <button disabled={busy || !named}>Create an account</button>
          <button
            type="button"
            disabled={busy || !named}
            onClick={() => start(create(named, true))}
          >
            Join the account of another device
          </button>
        </div>
      </form>
      <p>
        You have been here before, on this device?{" "}
        <button className="link" disabled={busy} onClick={() => start(comeBack)}>
          Open my account
        </button>
      </p>
      {busy && <p role="status">Look at the prompt of your device…</p>}
      {problem && <p role="alert">{problem}</p>}
    </>
  );
}

/** This browser keeps an account that the page cannot read: the passkey opens it. */
export function Unreadable() {
  const { busy, problem, start } = useAction();
  return (
    <>
      <p role="alert" className="notice">
        This browser keeps an account that this page cannot read. Its passkey is still on your
        device, and opens it.
      </p>
      <div className="buttons">
        <button disabled={busy} onClick={() => start(comeBack)}>
          Open my account
        </button>
        <button disabled={busy} onClick={() => run(leave)}>
          Start over
        </button>
      </div>
      <p>Start over only if you never saw the address of your account.</p>
      {busy && <p role="status">Look at the prompt of your device…</p>}
      {problem && <p role="alert">{problem}</p>}
    </>
  );
}

/** The passkey is made, and the server does not have it yet: no address is shown before it does. */
export function Saving({ device }: { readonly device: Mine }) {
  const { busy, problem, start } = useAction();
  return (
    <>
      <p role="status">Your passkey is made. Your account is not saved yet.</p>
      <div className="buttons">
        <button disabled={busy} onClick={() => start(register(device))}>
          Save my account
        </button>
        <button disabled={busy} onClick={() => run(leave)}>
          Start over
        </button>
      </div>
      {problem && <p role="alert">{problem}</p>}
    </>
  );
}
