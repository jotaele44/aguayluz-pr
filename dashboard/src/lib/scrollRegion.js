// Keyboard access for scrolling containers.
//
// A container that scrolls and holds nothing focusable cannot be scrolled from
// the keyboard unless it is itself a tab stop. Making every such container a
// permanent tab stop adds stops that do nothing, so `scrollRegion` adds the
// stop only while the container has content to scroll and nothing inside it
// can take focus (a table of links is scrolled by moving through the links).
//
// Usage: <div className="overflow-x-auto" {...scrollRegion("Airports table")}>
//
// The label names the container for assistive technology; pass none for an
// element that already has a role and a name of its own, such as <main>.
// An element that already has a ref object passes it as the second argument:
//   <div {...scrollRegion("Alerts", scrollRef)}>
//
// App-local on purpose. The shared design system has the same behaviour as
// FederationScrollRegion (@pr-federation/react, unreleased at the time of
// writing); replace this with it when the package pin moves.

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// The map view stays mounted in <main>, hidden and inert, while other pages are shown
// (WorkspaceHost.jsx). Its buttons cannot take focus then, so they do not count: they would
// cost <main> its tab stop, and those pages their keyboard scrolling. What makes the region
// itself inert (the open navigation of a phone) says nothing about its content.
function canTakeFocus(node, element) {
  const inert = element.closest("[inert]");
  return !inert || inert === node || !node.contains(inert);
}

export function needsTabStop(node) {
  const scrolls = node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1;
  if (!scrolls) return false;
  // The first one settles it for almost every page; a long table has hundreds more.
  const first = node.querySelector(FOCUSABLE);
  if (first && canTakeFocus(node, first)) return false;
  return ![...node.querySelectorAll(FOCUSABLE)].some((element) => canTakeFocus(node, element));
}

export function scrollRegion(label, existingRef) {
  let observers = [];
  const ref = (node) => {
    if (existingRef) existingRef.current = node;
    for (const observer of observers) observer.disconnect();
    observers = [];
    if (!node) return;
    const measure = () => {
      if (needsTabStop(node)) node.setAttribute("tabindex", "0");
      else node.removeAttribute("tabindex");
    };
    measure();
    let resize = null;
    if (typeof ResizeObserver === "function") {
      resize = new ResizeObserver(measure);
      resize.observe(node);
      for (const child of node.children) resize.observe(child);
      observers.push(resize);
    }
    if (typeof MutationObserver === "function") {
      const mutation = new MutationObserver((records) => {
        // A page that arrives in <main> later is watched like one that was there from the start.
        for (const { target, addedNodes } of records) {
          if (target !== node) continue;
          for (const child of addedNodes) if (child.nodeType === Node.ELEMENT_NODE) resize?.observe(child);
        }
        measure();
      });
      mutation.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ["inert"] });
      observers.push(mutation);
    }
  };
  return label ? { ref, role: "group", "aria-label": label } : { ref };
}
