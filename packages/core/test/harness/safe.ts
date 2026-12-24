/**
 * A real Safe on a test node: Safe's own contracts, deployed from the bytecode its published
 * package has (`@safe-global/safe-smart-account`, LGPL-3.0). Nothing of it is kept here.
 */
import { Effect } from "effect";
import { createRequire } from "node:module";
import { concat, encodeFunctionData, pad, parseAbi } from "viem";
import type { Address, Hex } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { deploy } from "./deploy.ts";

const require = createRequire(import.meta.url);
const zero = `0x${"00".repeat(20)}` as const;

/** The creation code of one of the package's contracts, by its path without `.sol`. */
const creationOf = (path: string): { readonly creation: Hex.Hex } => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const file = `@safe-global/safe-smart-account/build/artifacts/contracts/${path}.sol/${name}.json`;
  return { creation: require(file).bytecode };
};

export const abi = parseAbi([
  "function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)",
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) returns (bool)",
  "function signMessage(bytes data)",
  "function createProxyWithNonce(address singleton, bytes initializer, uint256 saltNonce) returns (address)",
]);

const send = (from: Address.Address, to: Address.Address, data: Hex.Hex) =>
  Eth.sendTransactionSync({ from, to, data });

/** Deploys a Safe of one owner, who is the node's first account, and gives what a test does with it. */
export const make = Effect.gen(function* () {
  const [owner] = (yield* Eth.accounts()) as [Address.Address];
  const singleton = yield* deploy(creationOf("Safe"));
  const handler = yield* deploy(creationOf("handler/CompatibilityFallbackHandler"));
  const signMessageLib = yield* deploy(creationOf("libraries/SignMessageLib"));
  const factory = yield* deploy(creationOf("proxies/SafeProxyFactory"));
  const initializer = encodeFunctionData({
    abi,
    functionName: "setup",
    args: [[owner], 1n, zero, "0x", handler, zero, 0n, zero],
  });
  const receipt = yield* send(
    owner,
    factory,
    encodeFunctionData({
      abi,
      functionName: "createProxyWithNonce",
      args: [singleton, initializer, 0n],
    }),
  );
  // `SafeSetup` is the proxy's: the first log of the transaction that made it
  const address = receipt.logs[0]!.address;

  /** Runs a call as the Safe, by its owner: who sends has approved (a signature of `v` 1). */
  const execute = (to: Address.Address, data: Hex.Hex, operation: "call" | "delegatecall") =>
    send(
      owner,
      address,
      encodeFunctionData({
        abi,
        functionName: "execTransaction",
        args: [
          to,
          0n,
          data,
          operation === "call" ? 0 : 1,
          0n,
          0n,
          0n,
          zero,
          zero,
          concat([pad(owner), pad("0x"), "0x01"]),
        ],
      }),
    );

  return {
    address,
    owner,
    execute,
    /** Signs a digest on chain, as the owners do with `SignMessageLib`. */
    approve: (digest: Hex.Hex) =>
      execute(
        signMessageLib,
        encodeFunctionData({ abi, functionName: "signMessage", args: [digest] }),
        "delegatecall",
      ),
  };
});
