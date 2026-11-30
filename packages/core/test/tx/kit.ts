/** What the tests of sending share: a token and a vault on a fresh anvil, and a few calls. */
import { Clock, Effect } from "effect";
import { type Address, Block, Call, Signer, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Token, Vault } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { deploy } from "../harness/deploy.ts";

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
 * A token and a vault over it that takes `CAP` at most. The first account of the node holds a
 * thousand tokens, and the vault may take none of them yet.
 */
export const setup = Effect.gen(function* () {
  const [alice, bob] = (yield* Eth.accounts()) as [Address.Address, Address.Address];
  const token = Token.at(yield* deploy(TokenCode));
  const vaultAt = yield* deploy(VaultCode, token.name().to!, CAP);
  yield* sendNow(alice, token.mint(alice, 1000n));
  return { alice, bob, token, vault: Vault.at(vaultAt), vaultAt };
});

type Service = Signer.Signer["Service"];

/** What was asked of a scripted signer. */
export interface Asked {
  readonly capabilities: Array<readonly [account: Address.Address, chainId: number]>;
  readonly submits: Array<Parameters<Service["submit"]>[0]>;
}

const unscripted = (what: string) => Effect.die(new Error(`The scripted signer has no ${what}`));

/**
 * A signer that answers what a test says, and keeps what it was asked. What the test does not
 * say dies: a test that reaches it is wrong.
 */
export const scripted = (answers: Partial<Service> & { readonly account?: Address.Address }) => {
  const asked: Asked = { capabilities: [], submits: [] };
  const { account = `0x${"a1".repeat(20)}` as Address.Address } = answers;
  const service: Service = {
    accounts: Effect.succeed([account]),
    status: () => unscripted("status"),
    signMessage: () => unscripted("signMessage"),
    signTypedData: () => unscripted("signTypedData"),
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
  return { asked, account, provide: Effect.provideService(Signer.Signer, service) };
};

/** A node that says its chain and nothing else: what planning asks of a transport. */
export const onChain = (chainId: number) =>
  Effect.provideService(
    Transport.Transport,
    Transport.Transport.of({
      request: (method) =>
        method === "eth_chainId"
          ? Effect.succeed(`0x${chainId.toString(16)}`)
          : Effect.die(new Error(`The node was asked ${method}`)),
    }),
  );

/**
 * Lets a wait look at the chain: over HTTP its head is asked for every 10 ms. Only for what
 * must not have happened after it. What must have happened is waited for with `eventually`.
 */
export const aLook = Effect.sleep("150 millis");

/** Waits for something to hold, however busy the machine is. */
export const eventually = (condition: () => boolean) =>
  Effect.repeat(Effect.sleep("5 millis"), { until: () => condition() });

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
          monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
          monotonicTimeNanos: real.monotonicTimeNanos,
          sleep: (duration) => real.sleep(duration),
        }),
      ),
  };
};

/** How long a hash the node knows nothing of is waited for, whatever the heads: two minutes. */
export const TWO_MINUTES = 120_000;
