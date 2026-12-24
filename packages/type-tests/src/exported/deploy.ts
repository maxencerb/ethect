/**
 * Contracts to deploy, in a program that emits its declarations: from a JSON ABI, from signatures
 * and by hand, the deployments they give, and functions of one's own around them.
 */
import { Abi, type Address, type Call, Deploy, Err, type Hex, Tx, type _ } from "@ethect/core";
import { Effect } from "effect";

declare const owner: Address.Address;
declare const salt: Hex.Hex;

const vault = [
  {
    type: "constructor",
    stateMutability: "payable",
    inputs: [
      { name: "owner", type: "address" },
      { name: "caps", type: "tuple", components: [{ name: "most", type: "uint256" }] },
    ],
  },
  { type: "error", name: "CapIsZero", inputs: [] },
] as const;

export const deployVault = Deploy.fromJson(vault, "0x6001");
export const deployToken = Deploy.parse(
  ["constructor(string name, uint8 decimals)", "error NoName()"],
  "0x6001",
);
export const NoCap = Err.make("NoCap", { cap: Abi.uint256 });
export const deployPot = Deploy.make<[cap: _]>()("0x6001", {
  inputs: [Abi.uint256],
  errors: [NoCap],
});

// a deployment, with ether, and at an address known before
export const plain = deployVault(owner, { most: 1n });
export const paid = plain.pipe(Tx.value(1n));
export const there = paid.pipe(Deploy.deterministic(salt));
export const at = Deploy.address(there);
export const code = Deploy.initCode(plain);

// sent: the address, or the contract that was there
export const deployed = deployToken("USD Coin", 6).pipe(Tx.send, Effect.flatMap(Deploy.deployed));
export const ensured = there.pipe(
  Tx.send,
  Effect.andThen(at),
  Effect.catchReason("TxReverted", "AlreadyDeployed", (error) => Effect.succeed(error.at)),
);
export const found = Deploy.find(there);

// functions of one's own, over any contract
export const load = <const Json extends ReadonlyArray<unknown>>(abi: Json, bytecode: string) =>
  Deploy.fromJson(abi, bytecode);
export const loaded = load(vault, "0x6001");
export const address = <E, M extends "payable" | "nonpayable", F>(
  deployment: Call.Creation<E, M, F>,
) => Deploy.address(deployment.pipe(Deploy.deterministic(salt)));
export const deploying = <E>(deployment: Call.Creation<E>) =>
  deployment.pipe(Tx.send, Effect.flatMap(Deploy.deployed));
// of an ABI imported as JSON, whose types are lost: through each verb
declare const imported: Array<{ readonly type: string; readonly name?: string }>;
export const deployImported = Deploy.fromJson(imported, "0x6001");
export const importedOne = deployImported("Main", 1n);
export const importedSent = importedOne.pipe(Tx.send, Effect.flatMap(Deploy.deployed));
export const importedList = Tx.send([paid, importedOne]);
export const importedPlan = Tx.plan([paid, importedOne]);
export const importedPending = Tx.submit(importedOne);
export const importedRun = Tx.simulate([paid, importedOne]);
export const importedPaid = importedOne.pipe(Tx.value(1n));
export const importedThere = importedPaid.pipe(Deploy.deterministic(salt));
export const importedFound = Deploy.find(importedThere);

// over a deployment that takes ether or not
export const sending = <E, M extends "payable" | "nonpayable">(deployment: Call.Creation<E, M>) =>
  deployment.pipe(Tx.send);
export const all = (deployments: ReadonlyArray<Call.Creation<unknown, "payable" | "nonpayable">>) =>
  Effect.flatMap(Tx.send(deployments), Effect.forEach(Deploy.deployed));

export const named: Deploy.FromJson<typeof vault> = deployVault;
export const texts: Deploy.Parsed<["constructor(uint256 cap)"]> = Deploy.parse(
  ["constructor(uint256 cap)"],
  "0x6001",
);
