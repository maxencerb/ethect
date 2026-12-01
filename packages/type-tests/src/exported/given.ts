/**
 * What the programs of this folder are given: addresses, bytes, logs, a key and a provider.
 *
 * It is a file of its own so that the others import no module for the type of a value they are
 * handed: each of them imports what it calls, and nothing else.
 */
import type { Address, Eip1193, Hex } from "@ethect/core";
import type { Log } from "@ethect/core/rpc";
import type { Redacted } from "effect";

export declare const VAULT: Address.Address;
export declare const user: Address.Address;
export declare const data: Hex.Hex;
export declare const logs: ReadonlyArray<Log.Log>;
export declare const key: Redacted.Redacted<string>;
export declare const provider: Eip1193.Provider;
