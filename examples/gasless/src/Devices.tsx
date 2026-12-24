import { Effect } from "effect";
import { useMemo, useState } from "react";
import { review } from "./activity.ts";
import { invite, readJoining, ServerError } from "./ask.ts";
import { known, type Opened } from "./device.ts";
import { useLive } from "./ethect.ts";
import { letIn } from "./intents.ts";
import { codeOf } from "./shared.ts";
import { useAction } from "./useAction.ts";

type Props = { readonly device: Opened; readonly busy: boolean };

/** The devices that open the account, and a way to let another one in. */
export function Devices({ device, busy }: Props) {
  const { address } = device.owner;
  const { value, offline } = useLive(useMemo(() => known(device), [device]));
  const [typed, setTyped] = useState("");
  const action = useAction();
  const letters = typed.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const code = `${letters.slice(0, 5)}-${letters.slice(5)}`;

  const find = Effect.gen(function* () {
    const { name, publicKey } = yield* readJoining(code);
    // The code comes from the passkey: another passkey under it is not the one on the other screen.
    if (codeOf(publicKey) !== code) {
      return yield* new ServerError({
        message: "This is another passkey than the one of the code",
      });
    }
    yield* invite(code, address);
    review(device, letIn(address, name, publicKey), "app");
    setTyped("");
  });

  return (
    <section aria-label="Devices">
      <h2>Devices</h2>
      <ul>
        {(value?.devices ?? [device.name]).map((name, index) => (
          <li key={index}>{name}</li>
        ))}
      </ul>
      {offline && <p role="alert">The server does not answer. Trying again…</p>}
      {value?.devices.length === 1 && (
        <p className="warning">
          Only one device opens this account. If you lose its passkey, what is here is lost.
        </p>
      )}
      <form
        aria-label="Add a device"
        onSubmit={(event) => {
          event.preventDefault();
          action.start(find);
        }}
      >
        <label>
          Add a device: open this page there, choose “Join the account of another device”, and type
          its code here
          <input
            placeholder="ABCDE-FGHJK"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
        <p>Type only a code you see on a device of yours. Who gets in can take everything.</p>
        <button disabled={busy || action.busy || letters.length !== 10}>Add a device</button>
        {action.problem && <p role="alert">{action.problem}</p>}
      </form>
    </section>
  );
}
