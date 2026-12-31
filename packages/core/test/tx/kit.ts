/** What the tests of sending share: a token and a vault on a fresh anvil, and a few calls. */
import { Clock, Effect, Fiber, Schedule } from "effect";
import { type Address, Block, Call, Signer, Transport, type Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { eventually } from "../harness/waits.ts";

export { eventually } from "../harness/waits.ts";

/** The chain id of an anvil started with no option. */
export const ANVIL = 31337;

/** The most the vault takes. */
export const CAP = 100n;

/** Over HTTP the blocks are polled: a test does not wait for the pace of a chain. */
export const quickly = Effect.provideService(Block.Interval, "10 millis");

/** Sends a call from an account the node has unlocked, and waits for its block. */
export const sendNow = (from: Address.Address, call: Call.Call<any, any>) =>
  Effect.flatMap(Call.encode(call), ({ to, data, value }) =>
    Eth.sendTransactionSync({ from, data, value, ...(to !== undefined && { to }) }),
  );

/**
 * A token and a vault over it that takes `CAP` at most, by their addresses: the calls are
 * `{ to: token, data: Token.transfer(…) }`. The first account of the node holds a thousand
 * tokens, and the vault may take none of them yet.
 */
export const setup = Effect.gen(function* () {
  const [alice, bob] = (yield* Eth.accounts()) as [Address.Address, Address.Address];
  const token = yield* deploy(TokenCode);
  const vault = yield* deploy(VaultCode, token, CAP);
  yield* sendNow(alice, { to: token, data: Token.mint(alice, 1000n) });
  return { alice, bob, token, vault };
});

type Service = Signer.Sender["Service"];

/** What was asked of a scripted signer. */
export interface Asked {
  readonly capabilities: Array<readonly [account: Address.Address, chainId: number]>;
  readonly submits: Array<Parameters<Service["submit"]>[0]>;
}

const unscripted = (what: string) => Effect.die(new Error(`The scripted signer has no ${what}`));

/**
 * A signer that sends, and answers what a test says, and keeps what it was asked. What the test does not
 * say dies: a test that reaches it is wrong.
 */
export const scripted = (answers: Partial<Service> & { readonly account?: Address.Address }) => {
  const asked: Asked = { capabilities: [], submits: [] };
  const { account = `0x${"a1".repeat(20)}` as Address.Address } = answers;
  const service: Service = {
    accounts: Effect.succeed([account]),
    replace: () => unscripted("replace"),
    status: () => unscripted("status"),
    signTransaction: () => unscripted("signTransaction"),
    ...answers,
    capabilities: (account, chainId) =>
      Effect.suspend(() => {
        asked.capabilities.push([account, chainId]);
        return answers.capabilities?.(account, chainId) ?? unscripted("capabilities");
      }),
    submit: (request) =>
      Effect.suspend(() => {
        asked.submits.push(request);
        return answers.submit?.(request) ?? unscripted("submit");
      }),
  };
  return { asked, account, service, provide: Effect.provideService(Signer.Sender, service) };
};

/**
 * A node that says its chain, that no account is a contract (asked at the latest block), that
 * there is one at every address a call goes to (at the pending one), and that it has no
 * transaction: what planning and submitting ask of a transport.
 */
export const onChain = (chainId: number) =>
  Effect.provideService(
    Transport.Transport,
    Transport.Transport.of({
      request: (method, params) =>
        method === "eth_chainId"
          ? Effect.succeed(`0x${chainId.toString(16)}`)
          : method === "eth_getCode"
            ? Effect.succeed((params as ReadonlyArray<unknown>)[1] === "pending" ? "0xfe" : "0x")
            : method === "eth_getTransactionByHash"
              ? Effect.succeed(null)
              : Effect.die(new Error(`The node was asked ${method}`)),
    }),
  );

/**
 * Lets a wait look at the chain: over HTTP its head is asked for every 10 ms. Only for what
 * must not have happened after it. What must have happened is waited for with `eventually`. It is
 * a few looks: longer makes the tests slower, and shorter lets a wait that ends too early pass.
 */
export const aLook = Effect.sleep("50 millis");

/**
 * A wait that begins once a nonce is taken: it sees it at the head the chain is at, and looks for
 * what took it at the next one, which is mined here, ten seconds later.
 */
export const afterwards = <A, E, R>(wait: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const requests = Counting.make();
    const clock = aheadOfTime();
    const waiting = yield* Effect.forkChild(wait.pipe(quickly, requests.provide, clock.provide));
    yield* eventually(() => requests.count("eth_getTransactionCount") > 0);
    yield* clock.skip(TEN_SECONDS);
    yield* Chain.mine();
    return yield* Fiber.join(waiting);
  });

/**
 * A wait whose signer says that something took the place of the calls: it has to say so again fifteen
 * seconds later, when that has a block on top of its own. Both are mined here.
 */
export const onceReplaced = <A, E, R>(wait: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const clock = aheadOfTime();
    let looks = 0;
    const counted = Effect.updateService(Signer.Sender, (sender) => ({
      ...sender,
      status: (handle: Tx.Handle) =>
        Effect.ensuring(
          sender.status(handle),
          Effect.sync(() => {
            looks += 1;
          }),
        ),
    }));
    const waiting = yield* Effect.forkChild(wait.pipe(quickly, counted, clock.provide));
    yield* eventually(() => looks > 0);
    yield* clock.skip(FIFTEEN_SECONDS);
    yield* Chain.mine(2);
    return yield* Fiber.join(waiting);
  });

/** Fees a test sets, far above what an idle anvil asks, and a replacement's: twice as much. */
export const fees = { maxFeePerGas: 20n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
export const more = { maxFeePerGas: 40n * 10n ** 9n, maxPriorityFeePerGas: 2n * 10n ** 9n };

/**
 * A clock a test moves ahead. It runs as the real one does, since a node is a real process,
 * and says a time that much later: for what a wait decides by how long it has gone on.
 */
export const aheadOfTime = () => {
  let ahead = 0;
  return {
    /** From now on, the clock says a time this many milliseconds later. */
    skip: (millis: number) =>
      Effect.sync(() => {
        ahead += millis;
      }),
    /** Runs an effect on that clock. */
    provide: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Clock.clockWith((real) =>
        Effect.provideService(effect, Clock.Clock, {
          currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe() + ahead,
          currentTimeMillis: Effect.sync(() => real.currentTimeMillisUnsafe() + ahead),
          currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe() + BigInt(ahead) * 1_000_000n,
          currentTimeNanos: Effect.sync(
            () => real.currentTimeNanosUnsafe() + BigInt(ahead) * 1_000_000n,
          ),
          monotonicTimeNanosUnsafe: () =>
            real.monotonicTimeNanosUnsafe() + BigInt(ahead) * 1_000_000n,
          monotonicTimeNanos: Effect.sync(
            () => real.monotonicTimeNanosUnsafe() + BigInt(ahead) * 1_000_000n,
          ),
          sleep: (duration) => real.sleep(duration),
        }),
      ),
  };
};

/** How long a nonce is seen taken, with no receipt, before what took it is looked for. */
export const TEN_SECONDS = 10_000;

/** How long a signer says that something took the place of calls, before it is believed. */
export const FIFTEEN_SECONDS = 15_000;

/** How long a hash the node knows nothing of is waited for, whatever the heads: two minutes. */
export const TWO_MINUTES = 120_000;

/** Mines a block every 30 ms beside the test, on a node that mines none by itself. */
export const mining = Effect.gen(function* () {
  yield* Chain.automine(false);
  yield* Effect.forkScoped(Effect.repeat(Chain.mine(), Schedule.spaced("30 millis")));
});

/** Whether a fiber has ended, however it did. */
export const isDone = (fiber: Fiber.Fiber<unknown, unknown>) => fiber.pollUnsafe() !== undefined;
