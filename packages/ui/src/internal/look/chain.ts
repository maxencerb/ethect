import type { Html } from "effect/ui/html";
import type { Network } from "../data.ts";
import type { Language } from "../text/language.ts";
import { tell } from "../text/say.ts";
import { addressOf, Icon, pictureOf } from "./icons.ts";
import { known } from "./marks.ts";
import { Picture } from "./picture.ts";

const noName = pictureOf("network");

/**
 * The picture of a network that has none: the first letter of its name, so that two of them are not
 * the same. Its grey is read on light and on dark.
 */
const letterOf = (name: string): string => {
  const letter = /[\p{L}\p{N}]/u.exec(name)?.[0].toUpperCase();
  return letter === undefined
    ? noName
    : addressOf(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><text x="12" y="16.7" fill="#8584a0" font-family="system-ui,sans-serif" font-size="13" font-weight="700" text-anchor="middle">${letter}</text></svg>`,
      );
};

/** What is shown of a network. */
export interface Labelled {
  readonly name: string;
  readonly icon?: string | undefined;
  /** What takes the place of an icon that is not there, or does not load. */
  readonly instead: string;
}

/** The network of a chain, as the app calls it. The wallet may be on one that the app does not have. */
export const labelled = (
  language: Language,
  networks: ReadonlyArray<Network>,
  id: number,
): Labelled => {
  const network = networks.find((network) => network.id === id);
  const mark = known(id);
  const name = network?.name ?? mark?.name;
  return {
    name: name ?? tell(language, "network.unnamed", { network: String(id) }),
    icon: network?.icon ?? mark?.icon,
    instead: name === undefined ? noName : letterOf(name),
  };
};

/** Whether a wallet is on a chain that the app does not have. An app that names none takes them all. */
export const hasLeft = (networks: ReadonlyArray<Network>, id: number): boolean =>
  networks.length > 0 && !networks.some((network) => network.id === id);

/** View: the icon of a network. */
export const ChainIcon = <M>(h: Html.H<M>, { icon, instead }: Labelled) =>
  Picture(h, { src: icon, instead }).class("ethect-chain");

/** View: a network, its icon and its name. */
export const Chain = <M>(h: Html.H<M>, network: Labelled) =>
  h.span
    .class("ethect-network-label")
    .children(ChainIcon(h, network), h.bdi.class("ethect-name").children(network.name));

/** View: the mark of a network that the site does not use, with its words for a screen reader. */
export const Unsupported = <M>(h: Html.H<M>, words: string) =>
  h.span
    .class("ethect-warning")
    .children(Icon(h, "warning"), h.span.class("ethect-sr").children(words));
