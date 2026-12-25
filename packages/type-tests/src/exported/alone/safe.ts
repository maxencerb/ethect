/** A program of Safes alone: it imports `@ethect/core/safe`, and never `@ethect/core`. */
import { Safe, SafeApp, SafeQueue } from "@ethect/core/safe";

export const layer = SafeApp.layer();
export const wallets = SafeApp.wallets;
export const info = SafeApp.info;
export const status = SafeApp.status;
export const changes = SafeApp.changes;
export const signedTypedData = SafeApp.signedTypedData;
export const mistake = (error: SafeApp.Error) => error.reason;

export const queue = SafeQueue.hosted();
export const signer = Safe.signer;
export const account = Safe.info;
export const waiting = Safe.waiting;
export const get = Safe.get;
export const sign = Safe.sign;
export const propose = Safe.propose;
export const execute = Safe.execute;
export const contract = Safe.Contract;
export const deploy = Safe.deploy;
export const unsent = (error: Safe.Error) => error.reason;
export const unqueued = (error: SafeQueue.Error) => error.reason;
