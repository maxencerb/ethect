/**
 * Real Safes of the three versions this library works with, on a test node: Safe's own contracts,
 * at the addresses they have on every chain. Their bytecode is read from the packages Safe
 * publishes, which are dependencies of the tests alone: nothing of it is kept here.
 *
 * | Version | Package                           | Licence  |
 * | ------- | --------------------------------- | -------- |
 * | 1.3.0   | `@gnosis.pm/safe-contracts`       | GPL-3.0  |
 * | 1.4.1   | `@safe-global/safe-contracts`     | LGPL-3.0 |
 * | 1.5.0   | `@safe-global/safe-smart-account` | LGPL-3.0 |
 */
import { Effect } from "effect";
import { createRequire } from "node:module";
import { concat, encodeFunctionData, getContractAddress, pad, parseAbi } from "viem";
import type { Address, Hex } from "../../src/index.ts";
import { Safe } from "../../src/safe.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { accounts } from "../crypto/keys.ts";

const require = createRequire(import.meta.url);
const zero = `0x${"00".repeat(20)}` as const;

const abi = parseAbi([
  "function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)",
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) returns (bool)",
  "function signMessage(bytes data)",
  "function createProxyWithNonce(address singleton, bytes initializer, uint256 saltNonce) returns (address)",
]);

/** An account of the node that owns no Safe of these tests, and pays for what it sends. */
export const stranger = accounts[9]!;

export const versions = ["1.3.0", "1.4.1", "1.5.0"] as const;
export type Version = (typeof versions)[number];

/** Where the contracts of a version are in its package, by the name they have here. */
const packages = {
  "1.3.0": {
    name: "@gnosis.pm/safe-contracts",
    singleton: "GnosisSafe",
    singletonL2: "GnosisSafeL2",
    factory: "proxies/GnosisSafeProxyFactory",
    signMessageLib: "examples/libraries/SignMessage",
  },
  "1.4.1": {
    name: "@safe-global/safe-contracts",
    singleton: "Safe",
    singletonL2: "SafeL2",
    factory: "proxies/SafeProxyFactory",
    toL2: "libraries/SafeToL2Setup",
    signMessageLib: "libraries/SignMessageLib",
  },
  "1.5.0": {
    name: "@safe-global/safe-smart-account",
    singleton: "Safe",
    singletonL2: "SafeL2",
    factory: "proxies/SafeProxyFactory",
    toL2: "libraries/SafeToL2Setup",
    signMessageLib: "libraries/SignMessageLib",
  },
} as const;
const shared = {
  handler: "handler/CompatibilityFallbackHandler",
  multiSend: "libraries/MultiSend",
  multiSendCallOnly: "libraries/MultiSendCallOnly",
};

/** The creation code of a contract of a package, by its path without `.sol`. */
const creationOf = (name: string, path: string): Hex.Hex => {
  const file = path.slice(path.lastIndexOf("/") + 1).replace(/^SignMessage$/, "SignMessageLib");
  return require(`${name}/build/artifacts/contracts/${path}.sol/${file}.json`).bytecode;
};

/** The factory Safe publishes its contracts with. */
const PUBLISHER = "0x914d7fec6aac8cd542e72bca78b30650d45643d7" as Address.Address;
/** Another of the same code, which every anvil starts with. */
const DEPLOYER = "0x4e59b44847b379578588920ca78fbf26c0b4956c" as Address.Address;

const publish = Effect.fnUntraced(function* (from: Address.Address, creation: Hex.Hex) {
  const at = getContractAddress({
    opcode: "CREATE2",
    from: PUBLISHER,
    salt: pad("0x"),
    bytecode: creation,
  }).toLowerCase() as Address.Address;
  if ((yield* Eth.getCode(at, "latest")) === "0x") {
    yield* Eth.sendTransactionSync({ from, to: PUBLISHER, data: concat([pad("0x"), creation]) });
  }
  return at;
});

/** The contracts of a version, at the addresses Safe published them. */
export type Published = Readonly<
  Record<
    "singleton" | "singletonL2" | "factory" | "signMessageLib" | keyof typeof shared,
    Address.Address
  >
>;

/** Publishes the contracts of a version, all but those said to be missing on the chain. */
export const published = Effect.fnUntraced(function* (
  version: Version,
  missing: ReadonlyArray<string> = [],
) {
  const [from] = (yield* Eth.accounts()) as [Address.Address];
  const { name, ...paths } = packages[version];
  // Safe 1.3.0 is only published here, and so is a chain that lacks a contract
  if (version !== "1.3.0" && missing.length === 0) {
    yield* AnvilNode.placeSafe(
      (contract) => require(`${name}/build/artifacts/contracts/${contract}.json`).bytecode,
      { version },
    );
  }
  yield* Anvil.setCode(PUBLISHER, yield* Eth.getCode(DEPLOYER, "latest"));
  const at: Record<string, Address.Address> = {};
  for (const [key, path] of Object.entries({ ...paths, ...shared })) {
    if (!missing.includes(key)) at[key] = yield* publish(from, creationOf(name, path));
  }
  return at as unknown as Published;
});

/** What a Safe of a test is made of. */
export interface Options {
  readonly version?: Version;
  readonly owners: ReadonlyArray<Address.Address>;
  readonly threshold?: number;
  /** Another Safe of the same owners. */
  readonly salt?: bigint;
  /** Wei it holds from the start. */
  readonly balance?: bigint;
  /** Contracts the chain does not have, by their name in {@link Published}. */
  readonly missing?: ReadonlyArray<string>;
}

/** Puts a Safe on the node, with the contracts of its version, and gives their addresses. */
export const make = Effect.fnUntraced(function* ({
  version = "1.4.1",
  owners,
  threshold = 1,
  salt = 0n,
  balance = 10n ** 18n,
  missing,
}: Options) {
  const [from] = (yield* Eth.accounts()) as [Address.Address];
  const contracts = yield* published(version, missing);
  const initializer = encodeFunctionData({
    abi,
    functionName: "setup",
    args: [owners, BigInt(threshold), zero, "0x", contracts.handler, zero, 0n, zero],
  });
  const receipt = yield* Eth.sendTransactionSync({
    from,
    to: contracts.factory,
    data: encodeFunctionData({
      abi,
      functionName: "createProxyWithNonce",
      args: [contracts.singleton, initializer, salt],
    }),
  });
  // `SafeSetup` is the proxy's: the first log of the transaction that made it
  const safe = receipt.logs[0]!.address;
  yield* Anvil.setBalance(safe, balance);
  return { safe, contracts };
});

/** Has a Safe of one owner sign a digest on chain, as the owners do with `SignMessageLib`. */
export const signOnChain = (
  { safe, contracts }: Effect.Success<ReturnType<typeof make>>,
  owner: Address.Address,
  digest: Hex.Hex,
) => {
  const data = encodeFunctionData({ abi, functionName: "signMessage", args: [digest] });
  // who sends has approved: a signature of `v` 1
  const approved = concat([pad(owner), pad("0x"), "0x01"]);
  return Eth.sendTransactionSync({
    from: owner,
    to: safe,
    data: encodeFunctionData({
      abi,
      functionName: "execTransaction",
      // a delegatecall: it writes in the storage of the Safe
      args: [contracts.signMessageLib, 0n, data, 1, 0n, 0n, 0n, zero, zero, approved],
    }),
  });
};

/** A transaction with other fields, under the hash they have. */
export const having = Effect.fnUntraced(function* (
  transaction: Safe.Transaction,
  fields: Partial<Safe.Fields>,
) {
  const changed = { ...transaction, fields: { ...transaction.fields, ...fields } };
  return { ...changed, safeTxHash: yield* Safe.hash(changed) };
});
