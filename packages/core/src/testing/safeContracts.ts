/**
 * Safe's contracts on anvil, where they are on every public chain. A fresh anvil has no contract at
 * all, and a Safe is made by one.
 *
 * Their code is under the LGPL-3.0, so it is not here: a test reads it from the package Safe
 * publishes, a dependency of the tests alone.
 *
 * ```text
 * anvil_setCode(Safe's factory of deterministic deployments, the code of the one anvil has)
 * eth_getCode, then eth_sendTransactionSync to it, for each contract
 * ```
 */
import { Effect, Result } from "effect";
import { ask } from "../internal/ask.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import { setCode } from "../rpc/namespaces/anvil/state.ts";
import { accounts } from "../rpc/namespaces/eth/client.ts";
import { sendTransactionSync } from "../rpc/namespaces/eth/sending.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import { factory as DEPLOYER } from "../deploy/explain.ts";
import { deployments, multiSendCallOnly } from "../safe/deployments.ts";
import type { Error, Transport } from "../transport/service.ts";
import { AnvilError } from "./anvilError.ts";

/** Which contracts are placed. */
export interface PlaceSafeOptions {
  /** The version of Safe whose code is read. Default `"1.4.1"`, as `Safe.deploy`. */
  readonly version?: "1.4.1" | "1.5.0";
}

/** The factory Safe publishes its contracts with, which has the code of anvil's own. */
const PUBLISHER = "0x914d7fec6aac8cd542e72bca78b30650d45643d7" as Address.Address;
const SALT = `0x${"00".repeat(32)}` as Hex.Hex;

/** The contracts of a version: where Safe published each, and where its package has it. */
const contractsOf = (version: "1.4.1" | "1.5.0") => {
  const { factory, singleton, singletonL2, toL2, fallbackHandler, multiSend } =
    deployments[version];
  return [
    [singleton, "Safe.sol/Safe"],
    [singletonL2, "SafeL2.sol/SafeL2"],
    [factory, "proxies/SafeProxyFactory.sol/SafeProxyFactory"],
    [toL2, "libraries/SafeToL2Setup.sol/SafeToL2Setup"],
    [fallbackHandler, "handler/CompatibilityFallbackHandler.sol/CompatibilityFallbackHandler"],
    [multiSend, "libraries/MultiSend.sol/MultiSend"],
    [multiSendCallOnly[version][0]!, "libraries/MultiSendCallOnly.sol/MultiSendCallOnly"],
  ] as const;
};

const wrong = (message: string, cause?: unknown) =>
  new AnvilError({ message, output: "", ...(cause !== undefined && { cause }) });

/**
 * Publishes the contracts a Safe is made of, at the addresses Safe has them on every chain, so that
 * `Safe.deploy` and a batch of a Safe work on a fresh anvil. One that is there already is left.
 *
 * `read` gives the creation code of a contract by its name in Safe's package, which holds the only
 * copy: `"proxies/SafeProxyFactory.sol/SafeProxyFactory"`. Code that is not what Safe published
 * fails, and nothing is sent.
 *
 * The last account of the node sends one transaction for each contract that is missing. One that
 * reverts fails: on a node that runs Glamsterdam, a block needs more than anvil's 30,000,000 gas.
 */
export const placeSafe = Effect.fnUntraced(function* (
  read: (contract: string) => string,
  { version = "1.4.1" }: PlaceSafeOptions = {},
) {
  const creations = yield* Effect.forEach(contractsOf(version), ([at, contract]) =>
    Effect.gen(function* () {
      const text = yield* Effect.try({
        try: () => read(contract),
        catch: (cause) => wrong(`The code of ${contract} could not be read`, cause),
      });
      const code = Hex.makeResult(text);
      const bytes = Result.flatMap(code, Hex.toBytesResult);
      const published = Result.isFailure(bytes)
        ? undefined
        : yield* Effect.orDie(
            Address.fromCreate2({
              from: PUBLISHER,
              salt: SALT,
              initCodeHash: Hash.keccak256(bytes.success),
            }),
          );
      if (Result.isFailure(code) || published !== at) {
        return yield* wrong(`The code of ${contract} is not that of Safe ${version}`);
      }
      return { at, contract, code: code.success };
    }),
  );
  const from = (yield* ask(accounts())).at(-1);
  if (from === undefined) return yield* wrong("The node has no unlocked account");
  yield* ask(setCode(PUBLISHER, yield* ask(getCode(DEPLOYER, "latest"))));
  for (const { at, contract, code } of creations) {
    if ((yield* ask(getCode(at, "latest"))) !== "0x") continue;
    const data = Hex.concat([SALT, code]);
    const { status } = yield* ask(sendTransactionSync({ from, to: PUBLISHER, data }));
    if (status === "reverted") {
      return yield* wrong(
        `${contract} could not be published: its transaction reverted. Since Glamsterdam, a contract this large takes more gas than a block of anvil has. Start the node with \`--gas-limit 200000000\``,
      );
    }
  }
}) as (
  read: (contract: string) => string,
  options?: PlaceSafeOptions,
) => Effect.Effect<void, AnvilError | Error, Transport>;
