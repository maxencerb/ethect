/** A program of an app in a Safe alone: it imports `@ethect/core/safe`, and never `@ethect/core`. */
import { SafeApp } from "@ethect/core/safe";

export const layer = SafeApp.layer();
export const wallets = SafeApp.wallets;
export const info = SafeApp.info;
export const status = SafeApp.status;
export const changes = SafeApp.changes;
export const signedTypedData = SafeApp.signedTypedData;
export const mistake = (error: SafeApp.Error) => error.reason;
