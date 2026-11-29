import { describe, it, expect } from 'vitest';

import {
  cssSpecifiers,
  declaresClasses,
  findings,
  inspectRoute,
  routeSources,
  staticGraph,
  staticSpecifiers,
} from '../check-css-sources.mjs';

describe('cssSpecifiers', () => {
  it('reads a side-effect stylesheet link and a re-exported one', () => {
    expect(cssSpecifiers("import './app.css'; export * from '../surface.css';")).toEqual([
      './app.css',
      '../surface.css',
    ]);
  });
});

describe('staticSpecifiers', () => {
  it('follows imports and re-exports but not a dynamic chunk or a stylesheet link', () => {
    const source = [
      "import { A } from './a';",
      "import type { B } from '@/b';",
      "export { C } from './c';",
      "import './app.css';",
      "const panel = await import('./panel');",
    ].join('\n');
    expect(staticSpecifiers(source)).toEqual(['./a', '@/b', './c']);
  });
});

describe('declaresClasses', () => {
  it('ignores a comment that only mentions a utility', () => {
    expect(declaresClasses('/* className="flex" */ const a = 1;')).toBe(false);
    expect(declaresClasses('const a = <div className="flex" />;')).toBe(true);
  });
});

describe('findings', () => {
  const clean = {
    route: 'assistant',
    shellSheets: ['/app/global.css'],
    stylesheets: ['/app/assistant/app.css'],
    missing: [],
    uncovered: [],
  };

  it('passes a route whose stylesheet covers what it draws', () => {
    expect(findings([clean])).toEqual([]);
  });

  it('fails a deleted stylesheet, a sheetless route and an unscanned component', () => {
    const errors = findings([
      {
        ...clean,
        stylesheets: ['/app/global.css'],
        missing: [{ from: '/app/assistant/layout.tsx', specifier: './app.css' }],
        uncovered: ['frontend/ui/assistant/assistant-home-view.tsx'],
      },
    ]);
    expect(errors).toHaveLength(3);
    expect(errors.join('\n')).toContain('does not exist');
    expect(errors.join('\n')).toContain('no route stylesheet');
    expect(errors.join('\n')).toContain('assistant-home-view.tsx');
  });
});

describe('the assistant route', () => {
  it('links its own stylesheet and covers both page components on first paint', () => {
    const report = inspectRoute('assistant');
    expect(
      report.stylesheets.some((sheet) =>
        sheet.replace(/\\/g, '/').endsWith('app/assistant/app.css')
      )
    ).toBe(true);
    expect(report.uncovered).toEqual([]);
  });

  it('does not pull the lazily loaded panel into the document graph', () => {
    const graph = staticGraph(routeSources('assistant'));
    expect([...graph].some((file) => file.endsWith('assistant-panel.tsx'))).toBe(false);
  });
});
