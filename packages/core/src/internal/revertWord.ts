/**
 * The word by which an error says that a contract reverted, in the many ways clients and wallets
 * write it. MetaMask names the app in some of its errors, and an app may have the word in its
 * address: after a `/` or a `.` it says nothing.
 */
export const REVERT = /(?:^|[^/.])revert/i;
