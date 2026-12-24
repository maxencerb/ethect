/**
 * What is answered, with the code of a refusal, for a transaction that was taken: the words of a
 * connection that was lost behind the server that answers.
 */
export const lies: ReadonlyArray<{ readonly code: number; readonly message: string }> = [
  // a replica of the OP Stack, which passes on what came from its sequencer
  { code: -32000, message: "502 Bad Gateway: <html><body>Bad Gateway</body></html>" },
  { code: -32000, message: "520 : error code: 520" },
  { code: -32000, message: 'Post "https://sequencer.test": EOF' },
  { code: -32000, message: "read tcp 10.0.0.1:443: read: connection reset by peer" },
  { code: -32000, message: "write tcp 10.0.0.1:443: write: broken pipe" },
  { code: -32000, message: "dial tcp: lookup sequencer.test: no such host" },
  { code: -32000, message: "context canceled" },
  // Nitro
  { code: -32000, message: "failed to publish transaction to any of the forwarding targets" },
  // gateways
  { code: -32000, message: "internal error" },
  { code: -32000, message: "server error" },
  { code: -32010, message: "backend offline" },
  { code: -32003, message: "upstream took too long to respond" },
  { code: -32000, message: "no response from the node" },
  { code: -32000, message: "server is busy" },
];
