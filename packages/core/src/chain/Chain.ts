/** A chain as plain data that an application writes. There is no registry of chains. */

/** What a wallet or a page needs to know about a chain. */
export interface Chain {
  readonly id: number;
  readonly name: string;
  readonly nativeCurrency: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: number;
  };
  readonly rpcUrls: ReadonlyArray<string>;
  readonly explorer?: string;
}
