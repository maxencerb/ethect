/** The pictures of networks: the marks that people know, and what stands for one that has none. */
import { describe, expect, it } from "vite-plus/test";
import {
  mainnet,
  base,
  arbitrumSepolia,
  baseSepolia,
  optimismSepolia,
  polygonAmoy,
  sepolia,
} from "@ethect/core/chains";
import type { Network } from "../src/internal/data.ts";
import { labelled } from "../src/internal/look/chain.ts";
import { known } from "../src/internal/look/marks.ts";
import { en } from "../src/locales.ts";

const network = (id: number, name: string, icon?: string): Network => ({
  id,
  name,
  symbol: "ETH",
  decimals: 18,
  isTest: false,
  ...(icon !== undefined && { icon }),
});
const drawn = (address: string) => decodeURIComponent(address.slice(address.indexOf(",") + 1));

it("a test network has a mark of its own, and the name that the core gives it", () => {
  for (const chain of [arbitrumSepolia, baseSepolia, optimismSepolia, polygonAmoy, sepolia]) {
    expect(known(chain.id)?.name).toBe(chain.name);
  }
  const icons = [mainnet, base, baseSepolia, sepolia].map(({ id }) => known(id)?.icon);
  expect(new Set(icons).size).toBe(4);
  // the mark of the network that it tries is in it, whole
  expect(drawn(known(baseSepolia.id)!.icon)).toContain(drawn(known(base.id)!.icon));
});

describe("what stands for an icon", () => {
  const insteadOf = (name: string) => drawn(labelled(en, [network(7, name)], 7).instead);

  it("is the first letter of the name", () => {
    expect(insteadOf("First chain")).toContain(">F</text>");
    expect(insteadOf("écologie")).toContain(">É</text>");
    expect(insteadOf("日本")).toContain(">日</text>");
    expect(insteadOf("0G")).toContain(">0</text>");
  });

  it("is never what the name writes in the picture", () => {
    expect(insteadOf('</text><script href="//a">')).toContain(">T</text>");
    expect(insteadOf("<&>")).not.toContain("<text");
  });

  it("is a globe for a network that nobody named", () => {
    expect(labelled(en, [], 7)).toEqual({
      name: "Network 7",
      icon: undefined,
      instead: labelled(en, [network(7, "…")], 7).instead,
    });
  });

  it("is there for an icon that does not load, and the icon of the app comes before ours", () => {
    const { icon, instead } = labelled(en, [network(1, "Mine", "https://a.example/1.svg")], 1);
    expect(icon).toBe("https://a.example/1.svg");
    expect(drawn(instead)).toContain(">M</text>");
  });
});
