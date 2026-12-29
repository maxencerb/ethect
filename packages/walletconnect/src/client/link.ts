const at = (wallet: string, query: string): string =>
  `${wallet.endsWith("/") ? wallet : `${wallet}/`}wc?${query}`;

/**
 * The link that opens a wallet's app on a code: `link("https://wallet.example", uri)`. On a phone
 * there is nothing to scan with: the app shows this link in place of the code. `wallet` is the
 * wallet's own address, `"https://wallet.example"` or `"wallet://"`, which its site gives.
 */
export const link = (wallet: string, uri: string): string =>
  at(wallet, `uri=${encodeURIComponent(uri)}`);

/** The link that opens it on a request that waits there, as the published SDK writes it. */
export const requestLink = (wallet: string, id: number, topic: string): string =>
  at(wallet, `requestId=${id}&sessionTopic=${topic}`);
