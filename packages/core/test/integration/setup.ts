/** Run once before the integration tests: says how to enable them when they are about to be skipped. */
export default function setup(): void {
  if (process.env["ETHECT_RPC_URL"]) return;
  console.log(
    [
      "The integration tests are skipped: they need a node to talk to.",
      "They are read-only and make a few dozen calls. To run them:",
      "  ETHECT_RPC_URL=<http url> [ETHECT_WS_URL=<ws url>] vp run test:integration",
      "ETHECT_RPC_PAUSE=<milliseconds> spaces the calls for an endpoint that limits its rate (100 by default).",
    ].join("\n"),
  );
}
