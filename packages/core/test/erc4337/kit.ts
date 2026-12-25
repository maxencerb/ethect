/** An anvil with what smart accounts need: an entry point, the contracts of an account, a bundler. */
import { Clock, Duration, Effect, Layer, Redacted, Schedule } from "effect";
import { Bundler, type EntryPoint, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import {
  type Address,
  type Hash,
  Signer,
  Transport,
  TransportError,
  type Tx,
} from "../../src/index.ts";
import { chainOf, register } from "../../src/internal/chain.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { accounts } from "../crypto/keys.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as Coinbase from "../fixtures/erc4337/coinbase.ts";
import { mined } from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";
import { initCode } from "../harness/entryPoints.ts";
import { eventually } from "../tx/kit.ts";

/** The key of anvil's account number `index`, which owns the smart accounts of these tests. */
export const key = (index: number) => Redacted.make(accounts[index]!.hex);

/** Somebody who is given tokens. */
export const bob = accounts[5]!.address;

export const ether = 10n ** 18n;

/** Entry point 0.6, with the factories and the accounts of Coinbase Smart Wallet, and a token. */
export const setup = Effect.gen(function* () {
  yield* TestBundler.deployEntryPoint("0.6", initCode("0.6"));
  for (const [address, code] of Object.entries(Coinbase.code)) {
    yield* Anvil.setCode(address as Address.Address, code);
  }
  const token = yield* deploy(TokenCode);
  return { token };
});

/** Gives ether to an account of its own signer. */
export const funded = Effect.tap(Signer.address, (me) => Anvil.setBalance(me, ether));

/** Mints ten tokens to an account, and gives some of them: the second call needs the first. */
export const giving = (token: Address.Address, me: Address.Address, amount = 4n) =>
  [
    { to: token, data: Token.mint(me, 10n) },
    { to: token, data: Token.transfer(bob, amount) },
  ] as const;

/** The Coinbase account of a key, as the signer of a program. The bundler is given with it. */
export const Mine = (index = 0, options?: SmartAccount.CoinbaseOptions) =>
  SmartAccount.signer(SmartAccount.coinbase(options)).pipe(
    Layer.provide(Signer.privateKey(key(index))),
  );

/** The same, with a bundler that sends each operation at once. */
export const Owned = (index = 0, options?: SmartAccount.CoinbaseOptions) =>
  Mine(index, options).pipe(Layer.provide(TestBundler.layer()));

/** Gives a signed operation to the bundler, and has its hash. */
export const sentTo = (entryPoint: EntryPoint.EntryPoint, operation: UserOperation.UserOperation) =>
  Bundler.Bundler.pipe(
    Effect.flatMap(({ chainId }) => UserOperation.pending(operation, { entryPoint, chainId })),
    Effect.flatMap(UserOperation.send),
    Effect.map(({ id }) => id as Hash.Hash),
  );

/** Deploys the Coinbase account of a key with no operation: anybody can call its factory. */
export const deployed = (index = 0) =>
  Effect.gen(function* () {
    const { deployment } = yield* SmartAccount.coinbase();
    const { factory, factoryData } = deployment!;
    yield* Eth.sendTransactionSync({ from: bob, to: factory, data: factoryData });
  }).pipe(Effect.provide(Signer.privateKey(key(index))));

type Request = Transport.Transport["Service"]["request"];

/**
 * Has a manual bundler send what it keeps, and waits for the block. Anvil answers a send before it
 * mines it: what is asked right after {@link TestBundler.bundle} may be of the block before.
 */
export const bundled = Effect.tap(TestBundler.bundle, mined);

/**
 * Until Bob holds what an operation gave him. A bundler that sends at once answers before the block
 * too, and a test that looks for what is in it waits for that.
 */
export const arrived = (token: Address.Address, amount = 4n) =>
  Effect.repeat(Token(token).balanceOf(bob), {
    until: (held) => held === amount,
    schedule: Schedule.spaced("10 millis"),
  });

/** Puts something between a program and its bundler: a record, a lost answer. */
export const between = (change: (request: Request) => Request) =>
  Effect.updateService(Bundler.Bundler, (bundler) => {
    const transport = Transport.Transport.of({ request: change(bundler.transport.request) });
    const chain = chainOf(bundler.transport);
    if (chain !== undefined) register(transport, chain);
    return { ...bundler, transport };
  });

/** The operations a program gives its bundler, as they are on the wire, and what it asks of them. */
export const recorded = () => {
  const operations: Array<{ readonly nonce: string } & Record<string, string>> = [];
  const taken = new Set<unknown>();
  const looked = new Set<unknown>();
  return {
    operations,
    /** Until the bundler took the operation of a handle: it has it, and may bundle it. */
    given: ({ id }: Tx.Handle) => eventually(() => taken.has(id)),
    /** Until somebody asks what became of an operation: before any wait, a send behind it. */
    lookedFor: ({ id }: Tx.Handle) => eventually(() => looked.has(id)),
    provide: between((request) => (method, params) => {
      const [first] = params as ReadonlyArray<never>;
      if (method === "eth_getUserOperationReceipt") looked.add(first);
      if (method !== "eth_sendUserOperation") return request(method, params);
      operations.push(first!);
      return Effect.tap(request(method, params), (hash) => Effect.sync(() => taken.add(hash)));
    }),
  };
};

/** The same between a program and its node. */
export const betweenNode = (change: (request: Request) => Request) =>
  Effect.updateService(Transport.Transport, (node) => {
    const changed = { ...node, request: change(node.request) };
    const chain = chainOf(node);
    if (chain !== undefined) register(changed, chain);
    return changed;
  });

/** No answer: what was sent may have arrived, or not. */
export const silence = Effect.fail(
  new TransportError.TransportError({
    reason: { _tag: "ConnectionLost" },
    message: "The connection was lost before the answer",
  }),
);

/** The shortest time that is a limit on something, and no pause between two tries. */
const LIMIT = 30_000;

/**
 * A clock on which a pause is over at once: minutes of patience take no time in a test. A limit
 * is over after three seconds, since what it is put on is a real process that has to answer.
 */
export const hurried = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Clock.clockWith((real) => {
    let now = Date.now();
    const nanos = () => BigInt(now) * 1_000_000n;
    return Effect.provideService(effect, Clock.Clock, {
      currentTimeMillisUnsafe: () => now,
      currentTimeMillis: Effect.sync(() => now),
      currentTimeNanosUnsafe: nanos,
      currentTimeNanos: Effect.sync(nanos),
      monotonicTimeNanosUnsafe: nanos,
      monotonicTimeNanos: Effect.sync(nanos),
      sleep: (duration) => {
        const until = now + Duration.toMillis(duration);
        const over = Effect.sync(() => {
          now = Math.max(now, until);
        });
        return until - now < LIMIT
          ? Effect.andThen(over, Effect.yieldNow)
          : Effect.andThen(real.sleep(Duration.seconds(3)), over);
      },
    } as Clock.Clock);
  });

/**
 * A clock on which the `timeout` of a send, an hour, is over as soon as something happened. The
 * rest of the time is the real one: however slow the machine is, the send gets that far.
 */
export const overOnce =
  (happened: () => boolean) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Clock.clockWith((real) =>
      Effect.provideService(effect, Clock.Clock, {
        currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe(),
        currentTimeMillis: real.currentTimeMillis,
        currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
        currentTimeNanos: real.currentTimeNanos,
        monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: real.monotonicTimeNanos,
        sleep: (duration) =>
          Duration.toMillis(duration) === Duration.toMillis("1 hour")
            ? Effect.asVoid(Effect.provideService(eventually(happened), Clock.Clock, real))
            : real.sleep(duration),
      } as Clock.Clock),
    );

/** The clock of a machine whose date somebody moved: the time that goes by is the same. */
export const dated =
  (millis: number) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Clock.clockWith((real) => {
      const now = () => real.currentTimeMillisUnsafe() + millis;
      const nanos = () => real.currentTimeNanosUnsafe() + BigInt(millis) * 1_000_000n;
      return Effect.provideService(effect, Clock.Clock, {
        currentTimeMillisUnsafe: now,
        currentTimeMillis: Effect.sync(now),
        currentTimeNanosUnsafe: nanos,
        currentTimeNanos: Effect.sync(nanos),
        monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: real.monotonicTimeNanos,
        sleep: (duration) => real.sleep(duration),
      } as Clock.Clock);
    });
