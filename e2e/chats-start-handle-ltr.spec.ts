import { expect, test } from '@playwright/test';

/**
 * #2700: a member handle is a left-to-right token inside an RTL document.
 *
 * Before the shared `MemberHandle`, the new-chat picker drew `@{username}`
 * with no bidi isolation, so on `/chats/start` the neutral `@` was placed at
 * the visual right edge and every row read `royaraqamia@`. This measures the
 * first row at the phone the audit used: the `@` must sit at the left edge of
 * the handle's run, and the element must carry the LTR/isolate byte order.
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  colorScheme: 'dark',
  locale: 'ar',
});

test('the first handle on /chats/start reads @username left to right', async ({ page }) => {
  await page.goto('/chats/start');

  const handle = page
    .locator('main [dir="ltr"]')
    .filter({ hasText: /^@[A-Za-z0-9._-]+$/ })
    .first();
  const count = await handle.count();
  test.skip(count === 0, 'the visible directory has no members to measure');

  await expect(handle).toBeVisible();

  const measured = await handle.evaluate((element) => {
    const text = element.textContent ?? '';
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      nodes.push(node as Text);
    }
    const locate = (offset: number) => {
      let seen = 0;
      for (const node of nodes) {
        const length = node.data.length;
        if (offset <= seen + length) return { node, offset: offset - seen };
        seen += length;
      }
      const last = nodes[nodes.length - 1]!;
      return { node: last, offset: last.data.length };
    };
    const rectFor = (start: number, end: number) => {
      const from = locate(start);
      const to = locate(end);
      const range = document.createRange();
      range.setStart(from.node, from.offset);
      range.setEnd(to.node, to.offset);
      const rect = range.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    };
    const style = getComputedStyle(element);
    return {
      text,
      direction: style.direction,
      unicodeBidi: style.unicodeBidi,
      at: rectFor(0, 1),
      rest: rectFor(1, text.length),
    };
  });

  expect(measured).not.toBeNull();
  expect(measured!.text.startsWith('@')).toBe(true);
  expect(measured!.direction).toBe('ltr');
  expect(measured!.unicodeBidi).toBe('isolate');
  // Left to right the visual order is `@` then the username: the old defect
  // put the `@` after the username on the right edge.
  expect(measured!.at.left).toBeLessThan(measured!.rest.left);
  expect(measured!.at.right).toBeLessThanOrEqual(measured!.rest.left + 1);
});
