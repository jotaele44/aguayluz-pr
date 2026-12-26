import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import { needsTabStop, scrollRegion } from '@/lib/scrollRegion';

// jsdom does no layout, so a box's scroll and client sizes are stubbed. What
// is under test is the decision and the attributes, not the browser's layout;
// the Chromium runtime pass covers the real thing.
function sized(node, { scrollWidth = 0, clientWidth = 0, scrollHeight = 0, clientHeight = 0 }) {
  for (const [name, value] of Object.entries({ scrollWidth, clientWidth, scrollHeight, clientHeight })) {
    Object.defineProperty(node, name, { configurable: true, value });
  }
  return node;
}

describe('needsTabStop', () => {
  it('is true for a box that overflows and holds nothing focusable', () => {
    const box = sized(document.createElement('div'), { scrollWidth: 800, clientWidth: 300 });
    box.innerHTML = '<table><tbody><tr><td>cell</td></tr></tbody></table>';

    expect(needsTabStop(box)).toBe(true);
  });

  it('is false when nothing overflows', () => {
    const box = sized(document.createElement('div'), { scrollWidth: 300, clientWidth: 300 });

    expect(needsTabStop(box)).toBe(false);
  });

  it('is false when the content can already take focus', () => {
    const box = sized(document.createElement('div'), { scrollHeight: 900, clientHeight: 200 });
    box.innerHTML = '<a href="/aircraft">Aircraft</a>';

    expect(needsTabStop(box)).toBe(false);
  });

  it('ignores content that is removed from the tab order', () => {
    const box = sized(document.createElement('div'), { scrollHeight: 900, clientHeight: 200 });
    box.innerHTML = '<button disabled>Off</button><span tabindex="-1">skip</span>';

    expect(needsTabStop(box)).toBe(true);
  });

  // The map view stays mounted behind the other pages (WorkspaceHost.jsx).
  it('ignores what is inert inside it, whether it comes before or after the content that is not', () => {
    const box = sized(document.createElement('main'), { scrollHeight: 900, clientHeight: 200 });
    box.innerHTML = '<p>page</p><section inert><button>on the hidden map</button></section>';
    expect(needsTabStop(box)).toBe(true);

    box.innerHTML = '<section inert><button>on the hidden map</button></section><p>page <a href="/x">link</a></p>';
    expect(needsTabStop(box)).toBe(false);
  });

  it('looks at the content as usual when it is inert itself, or lies in something inert', () => {
    const outer = document.createElement('div');
    outer.innerHTML = '<main><a href="/aircraft">Aircraft</a></main>';
    const box = sized(outer.firstChild, { scrollHeight: 900, clientHeight: 200 });
    outer.setAttribute('inert', '');
    expect(needsTabStop(box)).toBe(false);
    box.setAttribute('inert', '');
    expect(needsTabStop(box)).toBe(false);
  });
});

describe('scrollRegion', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('names the container as a group', () => {
    render(<div data-testid="box" {...scrollRegion('Airports table')} />);

    const box = screen.getByRole('group', { name: 'Airports table' });
    expect(box).toBe(screen.getByTestId('box'));
  });

  it('adds no role or name when no label is given', () => {
    render(<main data-testid="main" {...scrollRegion()} />);

    const main = screen.getByTestId('main');
    expect(main).not.toHaveAttribute('role');
    expect(main).not.toHaveAttribute('aria-label');
  });

  it('makes an overflowing box a tab stop and removes the stop when it no longer overflows', () => {
    const box = sized(document.createElement('div'), { scrollWidth: 800, clientWidth: 300 });
    const { ref } = scrollRegion('Wide table');

    ref(box);
    expect(box).toHaveAttribute('tabindex', '0');

    sized(box, { scrollWidth: 300, clientWidth: 300 });
    ref(box);
    expect(box).not.toHaveAttribute('tabindex');
  });

  it('leaves a box that does not overflow out of the tab order', () => {
    render(<div data-testid="box" {...scrollRegion('Short list')} />);

    expect(screen.getByTestId('box')).not.toHaveAttribute('tabindex');
  });

  it('gives <main> its tab stop when the map behind the page becomes inert, and takes it away again', async () => {
    const box = sized(document.createElement('main'), { scrollHeight: 900, clientHeight: 200 });
    box.innerHTML = '<p>page</p><section><button>on the map</button></section>';
    scrollRegion().ref(box);
    expect(box).not.toHaveAttribute('tabindex');

    box.querySelector('section').setAttribute('inert', '');
    await vi.waitFor(() => expect(box).toHaveAttribute('tabindex', '0'));

    box.querySelector('section').removeAttribute('inert');
    await vi.waitFor(() => expect(box).not.toHaveAttribute('tabindex'));
  });

  it('watches the size of a page that arrives after it', async () => {
    const watched = new Set();
    let report;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback) { report = callback; }
      observe(element) { watched.add(element); }
      disconnect() { watched.clear(); }
    });
    const box = sized(document.createElement('main'), { scrollHeight: 200, clientHeight: 200 });
    box.innerHTML = '<p>loading</p>';
    scrollRegion().ref(box);

    const page = document.createElement('article');
    box.append('text', page);
    await vi.waitFor(() => expect(watched).toContain(page));

    sized(box, { scrollHeight: 900, clientHeight: 200 });
    report();
    expect(box).toHaveAttribute('tabindex', '0');
  });
});
