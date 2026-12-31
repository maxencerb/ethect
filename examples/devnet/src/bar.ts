/**
 * Runs in the page under `vp dev`: the row for what a person does beside the app, such as the next
 * account of a wallet. It comes after the page and not over it, so it hides nothing of the app.
 */
export const addToBar = (...nodes: ReadonlyArray<Node>) => {
  let bar = document.querySelector<HTMLElement>("[data-devnet]");
  if (bar === null) {
    // no element that an app has a style for
    bar = document.createElement("div");
    bar.dataset["devnet"] = "";
    bar.style.cssText =
      "display: flex; flex-wrap: wrap; gap: .5rem; justify-content: center; padding: 1rem; margin-top: 2rem; border-top: 1px dashed #8888; font-size: .875rem";
    // Beside the body: an app may lay out what is in it as it likes.
    document.documentElement.append(bar);
  }
  bar.append(...nodes);
};
