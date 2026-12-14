interface TreeState {
  scroll: number;
  groups: Record<string, boolean>;
}

function trackTree(tree: HTMLElement) {
  const key = `ethect:${tree.id}`;
  const groups = Array.from(tree.querySelectorAll<HTMLDetailsElement>("details[data-group]"));
  const current = tree.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
  let scroll = 0;

  function rememberScroll() {
    if (tree.clientHeight) scroll = tree.scrollTop;
  }

  tree.addEventListener("scroll", rememberScroll);

  function save() {
    rememberScroll();
    const state: TreeState = {
      scroll,
      groups: Object.fromEntries(groups.map((group) => [group.dataset.group, group.open])),
    };
    try {
      sessionStorage.setItem(key, JSON.stringify(state));
    } catch {}
  }

  function position(reveal = false) {
    if (!tree.clientHeight) return;
    tree.scrollTop = scroll;
    if (!reveal || !current?.clientHeight) return;
    const frame = tree.getBoundingClientRect();
    const row = current.getBoundingClientRect();
    if (row.top < frame.top || row.bottom > frame.bottom) {
      tree.scrollTop += row.top - frame.top - frame.height / 3;
    }
    rememberScroll();
  }

  function restore() {
    try {
      const state: TreeState = JSON.parse(sessionStorage.getItem(key) || "{}");
      if (Number.isFinite(state.scroll)) scroll = state.scroll;
      for (const group of groups) {
        const open = state.groups?.[group.dataset.group!];
        if (typeof open === "boolean") group.open = open;
      }
    } catch {}
    for (const group of groups) {
      if (current && group.contains(current)) group.open = true;
    }
    position(true);
  }

  return { save, rememberScroll, position, restore };
}

function setupMenu(pane: HTMLElement, trigger: HTMLButtonElement) {
  const trees = Array.from(pane.querySelectorAll<HTMLElement>(".menu-tree"), trackTree);
  const picker = pane.querySelector<HTMLFieldSetElement>(".tree-switch")!;
  const selected = () => picker.querySelector<HTMLInputElement>("input:checked")!;
  const route = picker.querySelector<HTMLInputElement>("input[checked]")!;
  const sections = document.querySelectorAll<HTMLAnchorElement>(".site-sections a[aria-controls]");
  const splash = pane.classList.contains("splash-menu");
  const desktop = matchMedia("(min-width: 50rem)");

  function select(input: HTMLInputElement) {
    input.checked = true;
    for (const link of sections) {
      if (link.getAttribute("aria-controls") === input.getAttribute("aria-controls")) {
        link.setAttribute("aria-current", "true");
      } else {
        link.removeAttribute("aria-current");
      }
    }
  }

  function switchTree(input: HTMLInputElement) {
    if (!input.checked) {
      for (const tree of trees) tree.rememberScroll();
    }
    select(input);
    for (const tree of trees) tree.position();
  }

  function restoreRoute() {
    select(route);
    for (const tree of trees) tree.restore();
  }

  function save() {
    for (const tree of trees) tree.save();
  }

  function close() {
    if (pane.matches(":popover-open")) pane.hidePopover();
  }

  restoreRoute();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) restoreRoute();
  });
  window.addEventListener("pagehide", () => {
    save();
    close();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) save();
  });
  window.addEventListener("hashchange", () => {
    save();
    restoreRoute();
  });
  picker.addEventListener("change", () => switchTree(selected()));
  for (const link of sections) {
    const input = picker.querySelector<HTMLInputElement>(
      `input[aria-controls="${link.getAttribute("aria-controls")}"]`,
    );
    if (!input) continue;
    link.addEventListener("click", (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      switchTree(input);
    });
  }
  desktop.addEventListener("change", () => {
    close();
    for (const tree of trees) tree.position(true);
  });

  pane.addEventListener("toggle", () => {
    const open = pane.matches(":popover-open");
    if (splash) {
      for (const element of document.querySelectorAll<HTMLElement>(".main-frame, .sl-skip-link")) {
        element.inert = open;
      }
    }
    if (!open) return;
    selected().focus({ preventScroll: true });
    for (const tree of trees) tree.position(true);
  });
  pane.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a")) close();
  });
  document.addEventListener("keydown", (event) => {
    if (!pane.matches(":popover-open") || document.querySelector("dialog[open]")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      trigger.focus();
    } else if (event.key === "Tab") {
      const first = pane.querySelector<HTMLAnchorElement>(".menu-links a")!;
      const last = pane.querySelector<HTMLButtonElement>(".menu-footer button:last-child")!;
      if (document.activeElement === trigger) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        trigger.focus();
      }
    }
  });
}

const pane = document.getElementById("starlight__sidebar");
const trigger = document.querySelector<HTMLButtonElement>(".sl-menu-button");
if (pane && trigger) setupMenu(pane, trigger);
