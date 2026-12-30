import { ByteSize, Data, Effect, Layer, Schema } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import type { Address } from "@ethect/core";
import { Passkey, SmartAccount } from "@ethect/core/erc4337";
import { Account } from "../contracts.ts";
import { Device, Invitation, Joining, NewDevice } from "../shared.ts";
import { gas } from "./gas.ts";
import { type Known, Store } from "./Store.ts";

/** What the page cannot have, in words. */
class Refused extends Data.TaggedError("Refused")<{
  readonly status: number;
  readonly message: string;
}> {}
const refuse = (status: number, message: string) => new Refused({ status, message });

/** The owners that are read of an account: its contract says how many it has, and can say anything. */
const MOST = 100;

/** Which owner of an account a passkey is. The chain says it: nobody is taken at their word. */
const ownerIndexOf = (publicKey: string, address: Address.Address) =>
  Effect.gen(function* () {
    const account = Account(address);
    const count = Math.min(Number(yield* account.nextOwnerIndex()), MOST);
    const owners = yield* Effect.forEach(
      Array.from({ length: count }, (_, index) => BigInt(index)),
      (index) => account.ownerAtIndex(index),
      { concurrency: "unbounded" },
    );
    const index = owners.indexOf(publicKey as (typeof owners)[number]);
    return index === -1 ? undefined : index;
    // The account is not there yet, or the node does not answer: the device asks again.
  }).pipe(Effect.orElseSucceed(() => undefined));

const answer = (known: Known) =>
  Effect.gen(function* () {
    const { namesOf } = yield* Store;
    const { account, ownerIndex, ...device } = known;
    const owner = account && ownerIndex !== null ? { address: account, ownerIndex } : null;
    const devices = owner ? yield* namesOf(owner.address) : [];
    return yield* HttpServerResponse.schemaJson(Device)({ ...device, owner, devices });
  });

const found = (known: Known | undefined, message: string) =>
  known ? Effect.succeed(known) : refuse(404, message);

const code = Effect.map(HttpRouter.params, ({ code = "" }) => code);
const NO_CODE = "No device shows this code. Look at it again: it has 15 letters";

/**
 * Keeps the passkey of a device, before anybody sees the address that comes from it. Anybody can make
 * accounts here: online, limit how many a visitor makes, with `HttpMiddleware.rateLimit`.
 */
const add = Effect.gen(function* () {
  const store = yield* Store;
  const device = yield* HttpServerRequest.schemaBodyJson(NewDevice);
  const { passkey, joins } = device;
  const account = yield* Effect.mapError(
    SmartAccount.coinbasePasskey(passkey).pipe(Effect.provide(Passkey.browser)), // it asks nobody
    () => refuse(400, "This is no passkey"),
  );
  // The address is made from this passkey as the first owner: there is nothing to ask the chain.
  yield* store.add(device, joins ? null : { address: account.address, ownerIndex: 0 });
  const kept = yield* found(yield* store.byId(passkey.id), "This passkey is known already");
  if (kept.passkey.publicKey !== passkey.publicKey) {
    return yield* refuse(409, "This passkey is known already");
  }
  return yield* answer(kept);
});

/** What is known of a device, by the id that only its passkey gives. */
const read = Effect.gen(function* () {
  const store = yield* Store;
  const { id = "" } = yield* HttpRouter.params;
  const device = yield* found(yield* store.byId(id), "This passkey opens no account here");
  const { account, ownerIndex, passkey } = device;
  if (account === null || ownerIndex !== null) return yield* answer(device);
  const index = yield* ownerIndexOf(passkey.publicKey, account);
  if (index === undefined) return yield* answer(device);
  yield* store.letIn(id, index);
  return yield* answer({ ...device, ownerIndex: index });
});

const joining = Effect.gen(function* () {
  const store = yield* Store;
  const { name, passkey } = yield* found(yield* store.byCode(yield* code), NO_CODE);
  return yield* HttpServerResponse.schemaJson(Joining)({ name, publicKey: passkey.publicKey });
});

/**
 * Says which account is about to let a device in. It counts once the chain says so too, and the chain
 * is asked of the accounts made here alone: another contract would say what it likes.
 */
const invite = Effect.gen(function* () {
  const store = yield* Store;
  const { address } = yield* HttpServerRequest.schemaBodyJson(Invitation);
  yield* found(yield* store.byCode(yield* code), NO_CODE);
  if (!(yield* store.isAccount(address))) {
    return yield* refuse(404, "This account was not made here");
  }
  yield* store.invite(yield* code, address);
  return yield* HttpServerResponse.json({});
});

/** What each answer has, the page too: a failure in words, and no other site around it. */
const InWords = HttpRouter.middleware<{ handles: Refused | Schema.SchemaError }>()(
  (route) =>
    route.pipe(
      Effect.catchTag("Refused", ({ status, message }) =>
        HttpServerResponse.json({ message }, { status }),
      ),
      Effect.catchTag("SchemaError", () =>
        HttpServerResponse.json({ message: "This is not what the page sends" }, { status: 400 }),
      ),
      // Another site could show the page under its own, and have the person click through.
      Effect.map(HttpServerResponse.setHeader("content-security-policy", "frame-ancestors 'none'")),
      // The longest body: an operation, with its calls and its signature.
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.kilobytes(100)),
    ),
  { global: true },
);

/** The routes. The page is on the same site. */
export const Api = Layer.mergeAll(
  HttpRouter.add("POST", "/api/devices", add),
  HttpRouter.add("GET", "/api/devices/:id", read),
  HttpRouter.add("GET", "/api/joining/:code", joining),
  HttpRouter.add("POST", "/api/joining/:code", invite),
  HttpRouter.add("POST", "/api/gas", gas),
  InWords,
);
