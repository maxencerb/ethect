import { addressOf } from "./icons.ts";

/**
 * Networks that people know, by their chain id, with their mark: the body of an SVG in a square of
 * 24. All but the flask of Sepolia come from Web3Icons, whose licence is in `NOTICE.md`.
 */
const marks: Record<number, readonly [name: string, svg: string]> = {
  1: [
    "Ethereum",
    '<path fill="#000" d="M24 0H0v24h24z"/><path fill="#8FFCF3" d="M12 4v5.912l5 2.237z"/><path fill="#CABCF8" d="m12 4-5 8.148 5-2.235z"/><path fill="#CBA7F5" d="M12 15.98V20l5-6.92z"/><path fill="#74A0F3" d="M12 20v-4.02l-5-2.9z"/><path fill="#CBA7F5" d="m12 15.049 5-2.9-5-2.236z"/><path fill="#74A0F3" d="m7 12.149 5 2.9V9.913z"/><path fill="#202699" fill-rule="evenodd" d="m12 15.048-5-2.9L12 4l5 8.148zm-4.67-3.136 4.588-7.475v5.435zm-.068.204 4.656-2.068v4.768zm4.816-2.068v4.768l4.653-2.7zm0-.176 4.588 2.04-4.588-7.475z"/><path fill="#202699" fill-rule="evenodd" d="m12 15.917-5-2.84L12 20l5-6.924zm-4.44-2.341 4.36 2.48v3.56zm4.519 2.48v3.56l4.36-6.04z"/>',
  ],
  10: [
    "OP Mainnet",
    '<path fill="#FE0420" d="M24 0H0v24h24z"/><path fill="#fff" fill-rule="evenodd" d="M4.859 15.378q.87.622 2.233.622 1.647 0 2.633-.745.984-.754 1.385-2.277.24-.933.413-1.923.056-.353.056-.59 0-.776-.4-1.331a2.4 2.4 0 0 0-1.1-.845Q9.381 7.999 8.5 8q-3.238 0-4.018 3.055a36 36 0 0 0-.423 1.923 4 4 0 0 0-.058.6q0 1.166.859 1.8m4.133-2.467c-.22.851-.824 1.405-1.74 1.405-.907 0-1.216-.613-1.053-1.405q.206-1.078.412-1.822c.236-.919.792-1.405 1.74-1.405.903 0 1.198.605 1.042 1.405a26 26 0 0 1-.401 1.822m3.469 3.01a.24.24 0 0 0 .19.078h1.514a.33.33 0 0 0 .212-.079.33.33 0 0 0 .122-.206l.479-2.24h1.54c.973 0 1.733-.471 2.29-.891q.848-.63 1.125-1.943.068-.309.067-.595 0-.992-.756-1.52Q18.496 8 17.26 8h-2.962a.33.33 0 0 0-.212.08.33.33 0 0 0-.122.206l-1.538 7.428a.28.28 0 0 0 .034.206m5.413-5.304c-.14.612-.673 1.172-1.3 1.172h-1.28l.441-2.105h1.336c.455 0 .835.09.835.59q0 .148-.032.343"/>',
  ],
  137: [
    "Polygon",
    '<path fill="url(#a)" d="M24 0H0v24h24z"/><path fill="#fff" d="m15.88 14.86 3.794-2.165a.64.64 0 0 0 .326-.558v-4.33a.64.64 0 0 0-.326-.556L15.88 5.086a.66.66 0 0 0-.65 0L11.432 7.25a.64.64 0 0 0-.325.557v7.737l-2.662 1.517-2.661-1.517v-3.036l2.661-1.517 1.755 1.001V9.958l-1.43-.816a.66.66 0 0 0-.65 0l-3.796 2.165a.64.64 0 0 0-.325.557v4.33c0 .229.124.442.325.557l3.796 2.165c.2.114.45.114.65 0l3.796-2.165a.64.64 0 0 0 .325-.557V8.455l.048-.026 2.613-1.49 2.661 1.516v3.036l-2.661 1.517-1.753-.999v2.037l1.427.814a.66.66 0 0 0 .651 0z"/><defs><linearGradient id="a" x1="3.948" x2="19.217" y1="16.617" y2="7.645" gradientUnits="userSpaceOnUse"><stop stop-color="#A726C1"/><stop offset=".88" stop-color="#803BDF"/><stop offset="1" stop-color="#7B3FE4"/></linearGradient></defs>',
  ],
  8453: [
    "Base",
    '<path fill="#fff" d="M-2-2h28v28H-2z"/><path fill="#00F" d="M3 4.706c0-.585 0-.877.11-1.101.106-.215.28-.39.496-.495C3.83 3 4.122 3 4.706 3h14.588c.585 0 .876 0 1.101.11.215.105.389.28.494.495.111.225.111.517.111 1.101v14.588c0 .585 0 .876-.11 1.101-.106.215-.28.389-.495.494-.225.111-.517.111-1.101.111H4.706c-.585 0-.876 0-1.101-.11a1.08 1.08 0 0 1-.494-.495C3 20.17 3 19.878 3 19.294z"/>',
  ],
  42161: [
    "Arbitrum One",
    '<path fill="#213147" d="M24 0H0v24h24z"/><path fill="#fff" d="m13.203 13.216-.787 2.124a.27.27 0 0 0 0 .183l1.354 3.655 1.565-.89-1.879-5.072c-.042-.117-.21-.117-.253 0m1.577-3.573a.135.135 0 0 0-.253 0l-.787 2.124a.27.27 0 0 0 0 .183l2.217 5.985 1.565-.89z"/><path fill="#fff" d="M11.999 4.991a.24.24 0 0 1 .111.03l5.969 3.393a.22.22 0 0 1 .112.19v6.787a.22.22 0 0 1-.112.19l-5.969 3.395a.2.2 0 0 1-.111.029.24.24 0 0 1-.113-.03l-5.968-3.39a.22.22 0 0 1-.112-.19v-6.79a.22.22 0 0 1 .112-.19l5.969-3.393a.23.23 0 0 1 .111-.03m0-.991c-.213 0-.426.054-.616.163L5.416 7.556a1.21 1.21 0 0 0-.616 1.05v6.787c0 .433.234.834.616 1.05l5.968 3.394a1.25 1.25 0 0 0 1.232 0l5.968-3.394a1.21 1.21 0 0 0 .616-1.05V8.606a1.21 1.21 0 0 0-.616-1.05l-5.97-3.393A1.24 1.24 0 0 0 11.998 4"/><path fill="#fff" d="m8.052 17.943.55-1.482 1.105.905-1.034.93zm3.445-9.823H9.984a.27.27 0 0 0-.254.175l-3.243 8.757 1.565.89L11.623 8.3a.132.132 0 0 0-.127-.179"/><path fill="#fff" d="M14.144 8.12h-1.513a.27.27 0 0 0-.253.175l-3.704 10 1.565.89 4.032-10.886a.133.133 0 0 0-.127-.179"/>',
  ],
  11155111: [
    "Sepolia",
    '<circle cx="12" cy="12" r="12" fill="#7455dc"/><path stroke="white" fill="none" stroke-width="1.6" d="M9 5h6m-5 0v5l-4 7q-.5 2 2 2h8q2.5 0 2-2l-4-7V5m-6 9h8"/>',
  ],
};

/** Test networks of those: the mark of the network that each one tries, with a flask on it. */
const tests: Record<number, readonly [name: string, tries: number]> = {
  80002: ["Polygon Amoy", 137],
  84532: ["Base Sepolia", 8453],
  421614: ["Arbitrum Sepolia", 42161],
  11155420: ["OP Sepolia", 10],
};
const flask =
  '<circle cx="15.6" cy="15.6" r="6.4" fill="#fff"/><circle cx="15.6" cy="15.6" r="5.4" fill="#7455dc"/><path fill="#fff" d="M13.9 12.2h3.4v1.1h-.5v1.5l1.7 2.9q.5 1.2-.7 1.2h-4.4q-1.2 0-.7-1.2l1.7-2.9v-1.5h-.5z"/>';

const drawn = (box: string, svg: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="${box}">${svg}</svg>`;

/** What a network that people know is called and how it looks, where the app does not say. */
export const known = (id: number): { readonly name: string; readonly icon: string } | undefined => {
  const test = tests[id];
  const real = test?.[1] ?? id;
  const mark = marks[real];
  if (mark === undefined) return undefined;
  const [name, svg] = mark;
  // The square of Base has white around it, as its owner asks.
  const whole = drawn(real === 8453 ? "-1.7 -1.7 27.4 27.4" : "0 0 24 24", svg);
  return {
    name: test?.[0] ?? name,
    icon: addressOf(test === undefined ? whole : drawn("0 0 24 24", whole + flask)),
  };
};
