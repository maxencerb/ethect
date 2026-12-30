// What a page of the docs imports, in one line:
//
//   import { Files, Requests, Phase, Request, Case, SendPlan } from '~/components/docs';
export { default as Case } from "./docs/Case.astro";
export { default as Files } from "./docs/Files.astro";
export { default as Phase } from "./docs/Phase.astro";
export { default as Request } from "./docs/Request.astro";
export { default as Requests } from "./docs/Requests.astro";
export { default as CacheScene } from "./motion/CacheScene.astro";
export { default as Trace } from "./motion/Trace.astro";
export { default as WalletDemo } from "./wallet-demo/WalletDemo.astro";

// The diagrams. Each has its caption in `diagrams/captions.ts`.
export { default as AccountCallers } from "./diagrams/AccountCallers.astro";
export { default as IndexerPages } from "./diagrams/IndexerPages.astro";
export { default as HydratedCard } from "./diagrams/HydratedCard.astro";
export { default as MergedReads } from "./diagrams/MergedReads.astro";
export { default as OneSocket } from "./diagrams/OneSocket.astro";
export { default as OwnWallet } from "./diagrams/OwnWallet.astro";
export { default as OperationPath } from "./diagrams/OperationPath.astro";
export { default as ReaderLookup } from "./diagrams/ReaderLookup.astro";
export { default as NonceLock } from "./diagrams/NonceLock.astro";
export { default as SealedRelay } from "./diagrams/SealedRelay.astro";
export { default as SendPlan } from "./diagrams/SendPlan.astro";
export { default as ThreeLayers } from "./diagrams/ThreeLayers.astro";
export { default as TwoServices } from "./diagrams/TwoServices.astro";
export { default as WithdrawalDays } from "./diagrams/WithdrawalDays.astro";
