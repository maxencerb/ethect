import { useEffect, useMemo, useState } from "react";
import { Address } from "@ethect/core";
import { close, confirm, isBusy, letGo, review, useActivity } from "./activity.ts";
import { leave, type Opened } from "./device.ts";
import { Devices } from "./Devices.tsx";
import { run } from "./ethect.ts";
import { usdc } from "./intents.ts";
import { useLive } from "./live.ts";
import { MoveForm } from "./MoveForm.tsx";
import type { Review } from "./operation.ts";
import { positionOf } from "./vault.ts";

export function AccountPage({ device }: { readonly device: Opened }) {
  const { address } = device.owner;
  const { value: held, offline } = useLive(useMemo(() => positionOf(address), [address]));
  const activity = useActivity(device);
  const busy = isBusy(activity) || activity.status === "review";
  return (
    <>
      <section aria-label="Account">
        <p>
          Your account. Send USDC here, on Ethereum: <code>{Address.checksum(address)}</code>
        </p>
        <dl>
          <div>
            <dt>In the vault</dt>
            <dd>{held ? usdc(held.deposited) : "…"}</dd>
          </div>
          <div>
            <dt>Ready to deposit</dt>
            <dd>{held ? usdc(held.wallet) : "…"}</dd>
          </div>
        </dl>
      </section>
      {offline && <p role="alert">The network does not answer. Trying again…</p>}

      {activity.status === "preparing" && <p role="status">Working out what this takes…</p>}
      {(activity.status === "review" || activity.status === "signing") && (
        <Agreement
          device={device}
          review={activity.review}
          signing={activity.status === "signing"}
          problem={activity.status === "review" ? activity.problem : undefined}
        />
      )}
      {activity.status === "unreadable" && (
        <div role="alert" className="notice">
          <p>
            You signed something here that this page cannot read. It may have run. Load the page
            again, or look at your balance before you do it a second time.
          </p>
          <button onClick={() => letGo(device)}>I looked. Go on</button>
        </div>
      )}
      {activity.status === "pending" && <Pending doing={activity.doing} />}
      {activity.status === "done" && (
        <p role="status" className="done">
          {activity.text}
        </p>
      )}
      {activity.status === "failed" && (
        <div role="status" className="failed">
          <p>{activity.text}</p>
          {activity.unpaid && (
            <button onClick={() => review(device, activity.unpaid!, "usdc")}>
              Pay the gas with my USDC
            </button>
          )}
        </div>
      )}

      <MoveForm device={device} position={held} busy={busy} />
      <Devices device={device} busy={busy} />
      <footer>
        <button className="link" disabled={isBusy(activity)} onClick={() => run(leave)}>
          Leave
        </button>{" "}
        The passkey stays on this device, and opens the account again.
      </footer>
    </>
  );
}

/** What was signed, on its way. Nobody says why it takes long: the page says that it does. */
function Pending({ doing }: { readonly doing: string }) {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), 10_000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p role="status">
      {doing}…
      {isSlow && " This takes longer than usual. What you signed is kept: you can close this page."}
    </p>
  );
}

type AgreementProps = {
  readonly device: Opened;
  readonly review: Review;
  readonly signing: boolean;
  readonly problem: string | undefined;
};

/** What the passkey is about to sign. Its own prompt says nothing of it. */
function Agreement({ device, review, signing, problem }: AgreementProps) {
  return (
    <section aria-label="Confirm" className="review">
      <h2>{review.intent.title}</h2>
      <dl>
        <div>
          <dt>Gas</dt>
          <dd>{review.payer === "app" ? "Paid by the app" : `Up to ${usdc(review.most)}`}</dd>
        </div>
        <div>
          <dt>Signed by</dt>
          <dd>{device.name}, this device</dd>
        </div>
      </dl>
      {problem && <p role="alert">{problem}</p>}
      <div className="buttons">
        <button disabled={signing} onClick={() => confirm(device, review)}>
          {signing ? "Look at the prompt of your device…" : "Confirm with my passkey"}
        </button>
        <button disabled={signing} onClick={close}>
          Cancel
        </button>
      </div>
    </section>
  );
}
