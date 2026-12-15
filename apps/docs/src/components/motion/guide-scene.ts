/**
 * The painters of the two guide illustrations (`GuideScene.astro`): the transactions guide, whose
 * approve and deposit are simulated, signed, sent and mined in two lanes, and the events guide,
 * which scans past blocks for logs and decodes the logs of a receipt.
 */
import { text } from "../../client/dom.ts";
import { arc, ease, placeCentered, progress, show } from "./kit.ts";

type Sprite = HTMLElement | SVGSVGElement;

/** Puts `sprite` on the stage; a `flip` between -1 and 1 squashes it, as `turn` does. */
const move = (sprite: Sprite, left: number, top: number, scale = 1, angle = 0, flip = 1) =>
  placeCentered(sprite, left, top, scale, angle, scale * flip);

export function guideScene(host: HTMLElement) {
  const scene = host.querySelector<HTMLElement>("[data-guide]")!;
  const hero = scene.querySelector<SVGSVGElement>(".hero")!;
  const sparks = scene.querySelector<SVGSVGElement>(".sparks")!;
  const blocks = Array.from(scene.querySelectorAll<HTMLElement>(".block"));

  // The time of the frame being drawn, and its motions, each given by its start and duration.
  let time = 0;
  const glide = (start: number, duration: number) => ease(progress(time, start, duration));
  const hop = (start: number, duration = 0.6) => arc(glide(start, duration));
  /** A card's height while it flips over: 1, then 0 edge-on, then 1 again. */
  const turn = (start: number) => Math.abs(Math.cos(Math.PI * glide(start, 0.46)));

  /** Fires the sparks at `left`% and `top`% from `start`. */
  function burst(left: number, top: number, start: number) {
    const pulse = glide(start, 0.84);
    show(sparks, pulse > 0 && pulse < 1);
    move(sparks, left, top, pulse + 0.2, pulse * 26);
    sparks.style.opacity = `${1 - pulse}`;
  }

  /**
   * The transactions guide. Case 0 simulates, signs and sends both transactions, then waits for
   * them; case 1 starts from two sent hashes and waits; case 2 fails the deposit's simulation.
   */
  function transactions() {
    const lanes = Array.from(scene.querySelectorAll(".lane"), (lane) => ({
      slot: lane.querySelector<HTMLElement>(".socket")!,
      parcel: lane.querySelector<HTMLElement>(".parcel")!,
      value: lane.querySelector(".parcel span")!,
    }));
    const key = scene.querySelector<SVGSVGElement>(".key")!;
    const amount = scene.querySelector<HTMLElement>(".amount span")!;

    return (index: number) => {
      const waiting = index === 1;
      const failed = index === 2;
      const signing = index === 0 && time >= 3 && time < 9;
      // The key stamps the approve at 4.1 seconds and the deposit at 7.1.
      const stamp = time < 6 ? 4.1 : 7.1;
      const press = signing ? hop(stamp - 0.48, 0.96) : 0;
      const watch = waiting && time >= 6 && time < 9.6;
      const pose = signing ? hop(stamp - 0.9, 1.8) : 0;
      text(amount, failed && time >= 6 ? "Max 80" : waiting ? "Tx.wait" : "100 USDC");
      show(key, signing);
      move(key, 53 + 7 * press, 31 + (time < 6 ? 14 : 40) * press, pose, 28 * press);
      hero.style.setProperty("--oh", failed && time > 2.2 ? "1" : "0");
      hero.style.setProperty("--happy", !failed && time >= 13.4 ? "1" : "0");
      hero.style.setProperty("--blink", Math.sin(time * 3.6) > 0.98 ? "1" : "0");
      const dispatch = signing ? hop(stamp + 0.18, 1.42) : 0;
      const celebrate = failed ? 0 : hop(13.3, 0.85);
      move(
        hero,
        50 - 5 * pose + 11 * dispatch,
        31 + 2 * press - 4 * celebrate + Math.sin(time * 4),
        1 + 0.06 * press,
        press * 12 + dispatch * 9 - 8 * celebrate,
      );
      // While waiting, new blocks come in one by one; the third holds the deposit.
      blocks.forEach((block, position) => {
        const start = 6.05 + position * 1.02;
        const progress = glide(start, 0.5);
        show(block, watch && time >= start);
        text(block.querySelector("span")!, `#${104 + position}`);
        move(block, 37.5 + position * 12.5, 74 - hop(start) * 5, progress * (1 - glide(9, 0.6)));
        block.style.setProperty("--face", position === 2 ? "var(--mint)" : "var(--violet)");
      });

      lanes.forEach(({ slot, parcel, value }, row) => {
        const top = 51 + row * 26;
        // When each step of this lane's transaction happens. When waiting, the deposit is
        // still pending at its first check, and mined after a retry.
        const sign = 3 + row * 3;
        const sent = sign + 2.25;
        const simulated = 1.65 + row * 0.58;
        const checked = (waiting ? 3 : 10) + row * 0.55;
        const mined = waiting && row === 1 ? 10.4 : checked;
        const hash = row ? "0xd8…4b" : "0xa1…7e";
        let status = "Ready";
        let tone = "white";
        if (time >= simulated) status = "Gas ✓";
        if (waiting || time >= sent) status = "Accepted";
        if (time >= mined) {
          status = "✓ Mined";
          tone = "mint";
        } else if (waiting && row === 1 && time >= checked) {
          status = "Pending";
          tone = "gold";
        }
        if (failed && time >= simulated) {
          status = row ? "Revert" : "OK";
          tone = row ? "rose" : "white";
        }
        text(slot, status);
        slot.toggleAttribute("data-tone", status !== "Ready");
        slot.style.setProperty("--tone", `var(--${tone})`);
        move(slot, 83.5, top, 1 + 0.07 * (hop(waiting ? checked : simulated) + hop(mined)));
        show(parcel, true);
        parcel.toggleAttribute("data-sealed", signing && time >= sign + 1.3 && time < sent);
        parcel.style.setProperty(
          "--ink",
          failed && time >= 3 ? "var(--rose)" : row ? "var(--mint)" : "var(--gold)",
        );
        if (!waiting && time < 3) {
          // Simulation: each call travels to the node.
          const travel = glide(0.1, 1.55);
          text(value, row ? "deposit" : "approve");
          move(parcel, 16.5 + 67 * travel, top, 0.85 * arc(travel), 6 * arc(travel));
        } else if (failed) {
          // The deposit's revert comes back, and the approve is never signed.
          const back = glide(3, 1.1);
          show(parcel, row === 1 || time >= 6);
          text(value, !row ? "0 signed" : time < 6.23 ? "TxReverted" : "100 > 80");
          move(
            parcel,
            83.5 - 33.5 * back,
            top - 4 * arc(back),
            row ? back : glide(6, 0.5),
            -8 * arc(back),
            row ? turn(6) : 1,
          );
        } else if (time >= 12) {
          // The hashes line up in the order of the calls.
          const order = 12.1 + row * 0.55;
          text(value, time < order + 0.23 ? hash : `[${row}] ${hash}`);
          move(parcel, 50, top - 3 * hop(order), 1, 0, turn(order));
        } else if (waiting || time >= 9) {
          // Follow the same hash on the way out and its receipt on the way back.
          const check = waiting ? 0.5 + row * 0.42 : 9 + row * 0.4;
          const query = glide(check, waiting ? 1.65 : 0.95);
          const back = glide(checked, 1);
          const retry = waiting && row === 1 && time >= 9.6;
          const trip = retry ? glide(9.6, 0.8) - glide(mined, 1) : query - back;
          show(parcel, !(row && watch));
          text(value, waiting && row && time >= checked && time < 6 ? "null" : hash);
          move(parcel, 50 + 33.5 * trip, top - 3 * arc(trip), 1 - trip);
        } else if (time >= sent) {
          // The node accepted the transaction: its hash comes back.
          const back = glide(sent, 0.7);
          text(value, hash);
          move(parcel, 83.5 - 33.5 * back, top - 3 * arc(back), back);
        } else {
          // The transaction is signed with its nonce, sealed and sent.
          const take = glide(sign, 0.6);
          const send = glide(sign + 1.3, 0.95);
          text(value, `nonce ${7 + row}`);
          move(
            parcel,
            16.5 + 33.5 * (take + send),
            top - 4 * arc(send),
            take * (1 - send),
            10 * arc(send),
          );
        }
      });
      if (failed) burst(83.5, 77, 2.3);
      else if (signing) burst(50, time < 6 ? 51 : 77, stamp);
      else burst(50, 64, 13.25);
    };
  }

  /**
   * The events guide. Case 0 scans the chain back from its head and decodes the matching logs;
   * case 1 fetches a receipt and decodes its logs. The guide has no picture for its other cases.
   */
  function events() {
    const find = (selector: string) => scene.querySelector<HTMLElement>(selector)!;
    const chain = find(".chain");
    const paper = find(".paper");
    const note = find(".note");
    const records = Array.from(scene.querySelectorAll<HTMLElement>(".record"));

    return (index: number) => {
      scene.hidden = index >= 2;
      if (scene.hidden) return;
      const receipt = index === 1;
      const scan = receipt ? 0 : glide(3, 2.4);
      show(paper, receipt);
      paper.style.transform = `scaleX(${0.18 + 0.82 * glide(3, 1)})`;
      show(chain, !receipt);
      chain.style.setProperty("--scan", `${scan * 100}%`);
      show(note, !receipt || time < 3.6);
      text(note, receipt ? "0x9f…1a" : time < 9 ? "Deposit" : "2 logs");
      const request = receipt ? glide(0.4, 2.2) : 0;
      move(note, 38 - 5 * request, 78 - 38 * request, receipt ? 1 - glide(3, 0.6) : 1);
      blocks.forEach((block, position) => {
        const log = receipt && position > 0;
        const enter = log ? glide(3.35 + position * 0.46, 0.75) : 1;
        const match = position >= 2 && time >= 6 + (position - 2) * 0.8;
        let face = position >= 3 - 3 * scan ? "gold" : "violet";
        let name = position === 3 ? (time > 1 ? "#2100" : "head") : "";
        if (position === 0 && scan === 1) name = "#1100";
        if (position === 2 && match) name = "#2097";
        if (match || receipt) face = "mint";
        if (receipt) name = log ? `log ${position}` : "Mined";
        block.toggleAttribute("data-log", log);
        block.style.setProperty("--face", `var(--${face})`);
        text(block.querySelector("span")!, name);
        move(
          block,
          14 + 24 * position,
          35 - 2 * arc(enter),
          enter * (1 + 0.08 * hop(name === "head" ? 0.4 : 6 + (position - 2) * 0.8)),
        );
      });
      records.forEach((record, row) => {
        const travel = glide(6 + row * 0.76, 1.15);
        const decode = 9.25 + row * 0.6;
        const decoded = time >= decode + 0.23;
        show(record, travel > 0 && (receipt || row > 0));
        const transfer = receipt && row < 2;
        const title = receipt ? (transfer ? "Transfer" : "Deposit") : `past[${row - 1}]`;
        const field = receipt ? ["100n", "90n", "100n"][row] : row === 1 ? "50n" : "100n";
        text(record.firstElementChild!, receipt || decoded ? title : row === 1 ? "0x…32" : "0x…64");
        text(record.lastElementChild!, decoded ? field : "");
        record.style.setProperty("--ink", transfer ? "var(--violet)" : "var(--mint)");
        move(
          record,
          38 + 24 * row - 4 * arc(travel),
          39 + 39 * travel,
          travel,
          -12 * arc(travel),
          turn(decode),
        );
      });
      hero.style.setProperty("--blink", Math.sin(time * 4) > 0.98 ? "1" : "0");
      hero.style.setProperty("--happy", time >= 11.4 ? "1" : "0");
      move(hero, 14, 78 - 5 * (hop(3) + hop(6) + hop(9)), 1, 9 * hop(9));
      burst(86, 78, 11.12);
    };
  }

  const draw = scene.dataset.guide === "transactions" ? transactions() : events();
  return (index: number, frame: number) => {
    time = frame;
    draw(index);
  };
}
