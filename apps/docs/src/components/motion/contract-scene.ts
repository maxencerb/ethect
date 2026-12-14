type Beat = [
  start: number,
  flow: "local" | "send" | "receive" | "result",
  key: string,
  value: string,
];

const sequences: Beat[][] = [
  [
    [0, "local", "Erc20", "balanceOf(me)"],
    [3, "local", "Selector", "0x70a08231"],
    [4.5, "local", "Calldata", "selector + me"],
    [6, "send", "TOKEN", "data · latest"],
    [7.6, "receive", "Result", "32 bytes"],
    [9, "local", "ABI decode", "uint256"],
    [10.5, "result", "balance", "bigint"],
  ],
  [
    [0, "local", "Selector", "0xa9059cbb"],
    [1.5, "local", "Arguments", "TO, balance/2n"],
    [3, "send", "Prepare", "RPC requests"],
    [4.4, "receive", "Fees + gas", "pending nonce"],
    [6, "local", "Private key", "Sign digest"],
    [7.5, "local", "Signature", "Signed bytes"],
    [9, "send", "Broadcast", "Signed bytes"],
    [10, "receive", "Pending", "Tx hash"],
    [11, "receive", "Mined", "Tx receipt"],
    [12, "local", "receipt.logs", "Ev.decode"],
    [13.5, "result", "Transfer", "from, to, value"],
  ],
];

export function contractScene(host: HTMLElement) {
  const scene = host.querySelector<HTMLElement>("[data-contract]")!;
  const card = scene.querySelector<HTMLElement>(".payload")!;
  const peak = host.querySelector<HTMLElement>(".traveller")!;
  const key = card.querySelector(".key")!;
  const value = card.querySelector(".value")!;
  const packet = scene.querySelector<HTMLElement>(".bits")!;
  const bytes = card.querySelectorAll("i");
  let current: Beat | undefined;

  return (index: number, time: number) => {
    const sequence = sequences[index];
    const position = sequence.findLastIndex(([start]) => time >= start);
    const beat = sequence[position];
    const [start, flow, label, content] = beat;
    if (beat !== current) {
      current = beat;
      scene.dataset.flow = flow;
      peak.style.setProperty("--happy", flow === "result" ? "1" : "0");
      peak.style.setProperty("--oh", flow === "receive" ? "1" : "0");
      key.textContent = label;
      value.textContent = content;
    }
    const end = sequence[position + 1]?.[0] ?? start + 1.5;
    const progress = (time - start) / (end - start);
    const reveal = Math.min(1, progress * 1.5);
    card.style.transform = `translateY(${-Math.sin(Math.PI * reveal) * 7}%)`;
    packet.style.left = `${19 + 55 * progress}%`;
    bytes.forEach((unit, offset) => {
      const fill = Math.max(0, Math.min(1, reveal * bytes.length - offset));
      unit.style.setProperty("--fill", `${fill * 100}%`);
    });
  };
}
