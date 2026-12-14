type Sprite = HTMLElement | SVGSVGElement;

const arc = (value: number) => Math.sin(Math.PI * value);

function show(sprite: Sprite, visible: boolean) {
  sprite.toggleAttribute(sprite instanceof SVGSVGElement ? "data-hidden" : "hidden", !visible);
}

function text(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

function move(sprite: Sprite, left: number, top: number, scale = 1, angle = 0, flip = 1) {
  sprite.style.left = `${left}%`;
  sprite.style.top = `${top}%`;
  sprite.style.transform = `translate(-50%, -50%) rotate(${angle}deg) scale(${scale},${scale * flip})`;
}

export function guideScene(host: HTMLElement) {
  const scene = host.querySelector<HTMLElement>("[data-guide]")!;
  const find = (selector: string) => scene.querySelector<HTMLElement>(selector)!;
  const hero = scene.querySelector<SVGSVGElement>(".hero")!;
  const sparks = scene.querySelector<SVGSVGElement>(".sparks")!;
  const blocks = Array.from(scene.querySelectorAll<HTMLElement>(".block"));
  const lanes = Array.from(scene.querySelectorAll(".lane"), (lane) => ({
    slot: lane.querySelector<HTMLElement>(".socket")!,
    parcel: lane.querySelector<HTMLElement>(".parcel")!,
    value: lane.querySelector(".parcel span")!,
  }));
  const key = scene.querySelector<SVGSVGElement>(".key")!;
  const amount = find(".amount span");
  const chain = find(".chain");
  const paper = find(".paper");
  const note = find(".note");
  const signal = find(".signal");
  const records = Array.from(scene.querySelectorAll<HTMLElement>(".record"));

  return (index: number, time: number) => {
    const glide = (start: number, duration: number) => {
      const progress = Math.min(1, Math.max(0, (time - start) / duration));
      return progress * progress * (3 - 2 * progress);
    };
    const hop = (start: number, duration = 0.6) => arc(glide(start, duration));
    const turn = (start: number) => Math.abs(Math.cos(Math.PI * glide(start, 0.46)));
    const burst = (left: number, top: number, start: number) => {
      const pulse = glide(start, 0.84);
      show(sparks, pulse > 0 && pulse < 1);
      move(sparks, left, top, pulse + 0.2, pulse * 26);
      sparks.style.opacity = `${1 - pulse}`;
    };

    if (lanes.length) {
      const waiting = index === 1;
      const failed = index === 2;
      const signing = index === 0 && time >= 3 && time < 9;
      const stamp = time < 6 ? 4.1 : 7.1;
      const press = signing ? hop(stamp - 0.48, 0.96) : 0;
      text(amount, failed ? "Over cap" : waiting ? "Tx.wait" : "100 USDC");
      show(key, signing);
      move(key, 53 + 4 * press, 31 + (time < 6 ? 12 : 38) * press, hop(stamp - 1, 2), 28 * press);
      hero.style.setProperty("--oh", failed && time > 2.2 ? "1" : "0");
      hero.style.setProperty("--happy", !failed && time >= 13.8 ? "1" : "0");
      move(hero, 50 - 5 * hop(stamp - 1, 2) * Number(signing), 31 + 2 * press, 1, press * 12);
      blocks.forEach((block, position) => {
        const start = 6.1 + position * 1.15;
        const progress = glide(start, 0.55);
        show(block, waiting && time >= start && time < 10.3);
        move(
          block,
          39 + position * 11 + 22 * glide(9.4, 0.9),
          77 - hop(start) * 5,
          progress * (1 - glide(9.55, 0.75)),
        );
        block.style.setProperty("--face", position === 2 ? "var(--mint)" : "var(--violet)");
      });
      lanes.forEach(({ slot, parcel, value }, row) => {
        const top = 51 + row * 26;
        const signed = 3 + row * 3;
        const checked = (waiting ? 3 : 9) + 0.45 + row * 0.6;
        const mined = waiting && row === 1 ? 10.45 : checked;
        const simulated = 1.8 + row * 0.55;
        const ready = time >= mined && !failed;
        const sent = waiting || (!failed && time >= signed + 2.6);
        const hash = row ? "0xD…" : "0xA…";
        let status = "···";
        let tone = "white";
        if (time >= simulated) status = failed ? ["OK", "Revert"][row] : "Gas";
        if (failed && row) tone = "rose";
        if (sent) status = hash;
        if (ready) {
          status = "✓ Mined";
          tone = "mint";
        } else if (waiting && row === 1 && time >= checked) {
          status = "null";
          tone = "gold";
        }
        text(slot, status);
        slot.toggleAttribute("data-tone", status !== "···");
        slot.style.setProperty("--tone", `var(--${tone})`);
        move(slot, 83.5, top, 1 + 0.08 * (hop(waiting ? checked : simulated) + hop(mined)));
        const seal = signing && time >= signed + 1.1 && time < signed + 2.7;
        parcel.toggleAttribute("data-sealed", seal);
        parcel.toggleAttribute("data-pair", !waiting && time < 3);
        parcel.style.setProperty(
          "--ink",
          failed && time >= 3 ? "var(--rose)" : row ? "var(--mint)" : "var(--gold)",
        );
        show(parcel, true);
        if (!waiting && time < 3) {
          const travel = glide(0.15, 1.65);
          text(value, row ? "deposit" : "approve");
          move(parcel, 16.5 + 67 * travel, top + (row ? -7 : 7) * arc(travel), 0.65 * arc(travel));
        } else if (failed) {
          show(parcel, row === 1);
          const back = glide(3, 1.2);
          text(value, time < 6.4 ? "TxReverted" : "reason.max");
          move(parcel, 83.5 - 33.5 * back, top - 4 * arc(back), back, -8 * arc(back), turn(6.17));
        } else if (time >= 12) {
          const back = glide(12.1 + row * 0.5, 1.25);
          text(value, `[${row}] ${hash}`);
          move(parcel, 83.5 - 33.5 * back, top - 5 * arc(back), back, -10 * arc(back));
        } else if (waiting || time >= 9) {
          const query = glide(waiting ? 0.6 : 9, waiting ? 2.35 : 0.45);
          text(value, hash);
          move(parcel, 50 + 33.5 * query, top, 1 - query);
        } else {
          const take = glide(signed, 0.8);
          const send = glide(signed + 1.5, 1.1);
          text(value, row ? "n + 1" : "nonce n");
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
      else burst(50, 64, 13.8);
      return;
    }

    const receipt = index === 1;
    const live = index >= 2;
    const push = index === 3;
    const scan = index === 0 ? glide(3, 2.4) : 0;
    show(paper, receipt);
    paper.style.transform = `scaleX(${0.18 + 0.82 * glide(3, 1)})`;
    show(chain, !receipt);
    chain.style.setProperty("--scan", `${scan * 100}%`);
    chain.style.transform = `scaleX(${live ? (glide(1, 1) + glide(4, 1) + glide(9, 1)) / 3 : 1})`;
    show(note, !live && (!receipt || time < 3.6));
    text(note, receipt ? "0x…" : time < 9 ? "Deposit" : "past");
    const request = receipt ? glide(0.4, 2.2) : 0;
    move(note, 38 - 5 * request, 78 - 38 * request, receipt ? 1 - glide(3, 0.6) : 1);
    blocks.forEach((block, position) => {
      const log = receipt && position > 0;
      const start = log ? 3.35 + position * 0.46 : [0, 1, 4, 9][position];
      const enter = (live || log) && position ? glide(start, 0.75) : 1;
      const match = position >= 2 && time >= 6 + (position - 2) * 0.8;
      let face = position >= 3 - 3 * scan ? "gold" : "violet";
      let name = position === 3 ? "head" : "";
      if (position === 0 && scan === 1) name = "−1000";
      if (match) face = "mint";
      if (receipt) {
        name = log ? `log ${position}` : "Mined";
        face = "mint";
      } else if (live) {
        name = position ? `+${position}` : "head";
        face = ["violet", "mint", "mint", "gold"][position];
      }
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
      const start = live ? [6.2, 7.3, push ? 9.8 : 10.4][row] : 6 + row * 0.76;
      const travel = glide(start, 1.15);
      const decode = live ? start + 0.63 : 9.25 + row * 0.6;
      const decoded = time >= decode + 0.23;
      show(record, travel > 0 && (receipt || live || row > 0));
      const transfer = receipt && row < 2;
      const title = receipt || live ? (transfer ? "Transfer" : "Deposit") : `past[${row - 1}]`;
      let field = "Deposit";
      if (receipt) field = transfer ? "value" : "assets";
      if (live) field = row < 2 ? "Backfill" : push ? "Pushed" : "Polled";
      text(record.firstElementChild!, receipt || decoded ? title : "0x…");
      text(record.lastElementChild!, decoded ? field : "");
      record.style.setProperty(
        "--ink",
        transfer ? "var(--violet)" : live && row === 2 ? "var(--gold)" : "var(--mint)",
      );
      move(
        record,
        38 + 24 * row - 4 * arc(travel),
        39 + 39 * travel,
        travel,
        -12 * arc(travel),
        turn(decode),
      );
    });
    const poll = !push && time >= 9;
    const duplicate = time >= (push ? 9 : 10);
    const probe = glide(poll ? 9 : 3, 0.95);
    const skip = glide(push ? 9 : 10, 0.75);
    show(signal, live && time >= 3 && skip < 1);
    const delivery = push ? (time < 6 ? "Subscribe" : "Queued") : "Filter";
    text(signal, duplicate ? "Repeat ×" : poll ? "Poll" : delivery);
    signal.style.setProperty(
      "--tone",
      duplicate ? "var(--rose)" : push ? "var(--gold)" : "var(--violet)",
    );
    move(
      signal,
      14 + 72 * probe - 24 * skip,
      78 - 13 * arc(probe) - 13 * skip,
      Math.min(1, probe * 3, 2 * (1 - skip)),
    );
    hero.style.setProperty("--happy", time >= 11.4 ? "1" : "0");
    move(hero, 14, 78 - 5 * (hop(3) + hop(6) + hop(9)), 1, 9 * hop(9));
    burst(86, 78, 11.12);
  };
}
