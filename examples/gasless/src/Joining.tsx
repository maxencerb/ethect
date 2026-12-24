import { Effect, Schedule } from "effect";
import { useMemo, useState } from "react";
import { Address } from "@ethect/core";
import { readDevice } from "./ask.ts";
import { leave, type Mine, open, register } from "./device.ts";
import { run } from "./ethect.ts";
import { useRun } from "./hooks.ts";
import { useLive } from "./live.ts";
import { codeOf, type Owner } from "./shared.ts";
import { positionOf } from "./vault.ts";
import { usdc } from "./intents.ts";

/** A second device that waits for the first one to let it in. */
export function Joining({ device }: { readonly device: Mine }) {
  const [owner, setOwner] = useState<Owner>();
  const [away, setAway] = useState(false);
  useRun(
    useMemo(
      () =>
        Effect.gen(function* () {
          const known = yield* readDevice(device.passkey.id).pipe(
            Effect.tapError(({ status }) =>
              // The server was away when the passkey was made.
              status === 404 ? register(device) : Effect.sync(() => setAway(true)),
            ),
          );
          setAway(false);
          if (known.owner) setOwner(known.owner);
          return known.owner !== null;
        }).pipe(
          Effect.orElseSucceed(() => false),
          Effect.repeat({ until: (isIn: boolean) => isIn, schedule: Schedule.spaced("2 seconds") }),
          Effect.asVoid,
        ),
      [device],
    ),
  );
  if (owner) return <LetIn device={device} owner={owner} />;
  return (
    <>
      <p>On a device that has the account, choose “Add a device” and type this code:</p>
      <p className="code" aria-label="Code">
        {codeOf(device.passkey.publicKey)}
      </p>
      <p role="status">Waiting for the other device…</p>
      {away && <p role="alert">The server does not answer. Trying again…</p>}
      <button onClick={() => run(leave)}>Cancel</button>
    </>
  );
}

/** Any account can let a device in: the person says whether it is theirs, before they use it. */
function LetIn({ device, owner }: { readonly device: Mine; readonly owner: Owner }) {
  const held = useLive(useMemo(() => positionOf(owner.address), [owner.address]));
  return (
    <>
      <p>This account let your device in. Is it yours? Compare it with your other device.</p>
      <p>
        <code>{Address.checksum(owner.address)}</code>
      </p>
      {held.value && <p>It has {usdc(held.value.wallet + held.value.deposited)}.</p>}
      <div className="buttons">
        <button onClick={() => run(open(device, owner))}>Yes, open it</button>
        <button onClick={() => run(leave)}>No</button>
      </div>
    </>
  );
}
