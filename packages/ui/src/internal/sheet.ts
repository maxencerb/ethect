// The examples read this source with a configuration of their own, which knows no CSS.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../styles/css.d.ts" />
import styles from "../styles.css?inline";

/**
 * The styles of every part, as the shadow root of `<ethect-wallet>` takes them. In a header that is a
 * row, the tag may be smaller than what is in it: the name of a network is cut then.
 */
export const sheet: string = `:host{min-inline-size:0}${styles}`;
