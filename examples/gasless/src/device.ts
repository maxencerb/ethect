import { Effect, Option, Schema } from "effect";
import { useSyncExternalStore } from "react";
import { Passkey, SmartAccount } from "@ethect/core/erc4337";
import { addDevice, readDevice } from "./ask.ts";
import { NewDevice, Owner } from "./shared.ts";

/**
 * This device: its passkey, and the account it opens. Without `owner`, the server does not have the
 * passkey yet, or the account has not let it in. Nothing in it is secret.
 */
const Mine = Schema.Struct({ ...NewDevice.fields, owner: Schema.optionalKey(Owner) });
export type Mine = typeof Mine.Type;
export type Opened = Mine & { readonly owner: Owner };

// Kept for the next visit. Another tab reads the same.
const KEY = "device";
const Text = Schema.fromJsonString(Schema.toCodecJson(Mine));
const listeners = new Set<() => void>();
/** `unreadable`: a text is there, as of a later version of the page, and nothing is written over it. */
type Kept = Mine | "unreadable" | undefined;
let read: { readonly text: string | null; readonly kept: Kept } = { text: null, kept: undefined };
const kept = () => {
  const text = localStorage.getItem(KEY);
  if (read.text !== text) {
    const mine = Option.getOrUndefined(Schema.decodeUnknownOption(Text)(text));
    read = { text, kept: text === null ? undefined : (mine ?? "unreadable") };
  }
  return read.kept;
};
const keep = (device: Mine | undefined) =>
  Effect.sync(() => {
    if (device === undefined) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, Schema.encodeSync(Text)(device));
    for (const listener of listeners) listener();
  });
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};
export const useDevice = () => useSyncExternalStore(subscribe, kept);

/** Forgets the account here. The passkey stays on the device, and opens it again. */
export const leave = keep(undefined);

export const open = ({ passkey, name, joins }: Mine, owner: Owner) =>
  keep({ passkey, name, joins, owner });

/** Gives the passkey to the server. A new account is shown once this is done, and not before. */
export const register = ({ passkey, name, joins }: Mine) =>
  Effect.gen(function* () {
    const { owner } = yield* addDevice({ passkey, name, joins });
    if (owner && !joins) yield* keep({ passkey, name, joins, owner });
  });

/** Makes a passkey on this device: for a new account, or to ask to join one. Run it from a click. */
export const create = (name: string, joins: boolean) =>
  Effect.gen(function* () {
    const passkey = yield* Passkey.create({ name, app: "Passkey vault" });
    const device = { passkey, name, joins };
    // The browser says the public key once. It is kept before the server is asked.
    yield* keep(device);
    yield* register(device);
  });

/** Opens the account of a passkey this device has: after "Leave", or in another browser. */
export const comeBack = Effect.gen(function* () {
  const { id } = yield* Passkey.pick();
  const { passkey, name, joins, owner } = yield* readDevice(id);
  yield* keep({ passkey, name, joins, ...(owner && !joins && { owner }) });
});

/** What the server knows of this device. The first one can say it again to a server that lost it. */
export const known = ({ passkey, name, owner }: Opened) =>
  readDevice(passkey.id).pipe(
    Effect.catchIf(
      ({ status }) => status === 404 && owner.ownerIndex === 0,
      () => addDevice({ passkey, name, joins: false }),
    ),
  );

/** The account of a device, which signs with its passkey. */
export const accountOf = ({ passkey, owner }: Opened) =>
  SmartAccount.coinbasePasskey(
    passkey,
    // The first device makes the account: its address comes from the passkey.
    owner.ownerIndex === 0 ? {} : { existing: owner },
  );
