/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Written by `vp run dev`: the local chain, as JSON. */
  readonly VITE_LOCAL?: string;
  /** A node of Ethereum. Without it, the public one of the chain. */
  readonly VITE_RPC_URL?: string;
}
