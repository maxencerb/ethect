import { Data, Effect, Schema } from "effect";
import type { Address } from "@ethect/core";
import { Device, Invitation, Joining, NewDevice } from "./shared.ts";

/** What the server refused, in its own words, or that it did not answer. */
export class ServerError extends Data.TaggedError("ServerError")<{
  readonly message: string;
  readonly status?: number;
}> {}

const away = () =>
  new ServerError({ message: "The server does not answer. Try again in a moment" });

/** A request to the server of the app. */
const ask = <A, I>(answer: Schema.Codec<A, I>, path: string, body?: unknown) =>
  Effect.gen(function* () {
    const { response, json } = yield* Effect.tryPromise({
      try: async (signal) => {
        const post = { method: "POST", body: JSON.stringify(body) };
        const response = await fetch(`/api/${path}`, { signal, ...(body !== undefined && post) });
        return { response, json: await response.json() };
      },
      catch: away,
    });
    if (!response.ok) return yield* new ServerError({ ...json, status: response.status });
    return yield* Effect.mapError(Schema.decodeUnknownEffect(answer)(json), away);
  }).pipe(Effect.timeoutOrElse({ duration: "10 seconds", orElse: () => Effect.fail(away()) }));

export const addDevice = (device: NewDevice) =>
  ask(Device, "devices", Schema.encodeSync(NewDevice)(device));
export const readDevice = (id: string) => ask(Device, `devices/${encodeURIComponent(id)}`);

/** The device that shows a code. */
export const readJoining = (code: string) => ask(Joining, `joining/${encodeURIComponent(code)}`);
export const invite = (code: string, address: Address.Address) =>
  ask(
    Schema.Struct({}),
    `joining/${encodeURIComponent(code)}`,
    Schema.encodeSync(Invitation)({ address }),
  );
