import type {Locator} from 'playwright';

// A resize can move both elements between separate Playwright measurements.
export async function layoutPair(first: Locator, second: Locator) {
  const other = await second.elementHandle();
  try {
    return await first.evaluate((one, two) => {
      function box(element: Element) {
        if (!element.getClientRects().length || getComputedStyle(element).visibility !== 'visible') {
          throw new Error('Expected a visible element for layout comparison');
        }
        const {x, y, width, height} = element.getBoundingClientRect();
        return {x, y, width, height};
      }
      return [box(one), box(two)] as const;
    }, other);
  } finally {
    await other.dispose();
  }
}
