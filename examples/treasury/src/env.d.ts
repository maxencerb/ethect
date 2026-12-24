interface ImportMetaEnv {
  /** Your own node. The public one of the chain when absent. */
  readonly VITE_RPC_URL?: string;
  /** Another site than https://app.safe.global that shows the page in a Safe. */
  readonly VITE_SAFE_ORIGIN?: `https://${string}` | `http://${string}`;
  /** Another service than the one of Safe that keeps the queue. */
  readonly VITE_SAFE_SERVICE?: string;
}
