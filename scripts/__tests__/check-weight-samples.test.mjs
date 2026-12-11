import { createServer } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { checkWeightSamples, weightSamplePaths } from '../check-weight-samples.mjs';

/**
 * The samples are a promise (#2356): the matrix may not name a path the
 * deployed origin answers with anything but a document. The cases below are
 * the two halves of that promise — a covered matrix passes, and a sample the
 * route cannot serve is named by path rather than silently priced as a 404.
 */

let server;
let origin;

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/ok') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<h1>ok</h1>');
      return;
    }
    // Every other path is a real answer, not a transient one.
    response.writeHead(404, { 'content-type': 'text/html' });
    response.end('<h1>not found</h1>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('weightSamplePaths', () => {
  it('resolves every pattern through the matrix and dedupes a literal route', () => {
    const matrix = {
      surfaces: [{ id: 'sample', routes: ['/ok', '/thing/[id]'] }],
      weightSamples: { '/thing/[id]': '/ok' },
    };

    expect(weightSamplePaths(matrix)).toEqual([{ path: '/ok', surface: 'sample', pattern: '/ok' }]);
  });

  it('refuses a pattern with no sample instead of dropping it', () => {
    const matrix = { surfaces: [{ id: 'sample', routes: ['/thing/[id]'] }], weightSamples: {} };

    expect(() => weightSamplePaths(matrix)).toThrow(/no weight sample/);
  });
});

describe('checkWeightSamples', () => {
  it('passes when every sample is a 200 document', async () => {
    const matrix = { surfaces: [{ id: 'sample', routes: ['/ok'] }], weightSamples: {} };

    await expect(checkWeightSamples({ matrix, origin })).resolves.toEqual({
      origin,
      checked: 1,
      failures: [],
    });
  });

  it('names a token sample that can never resolve, and leaves the covered route alone', async () => {
    const matrix = {
      surfaces: [{ id: 'shared', routes: ['/ok', '/cards/shared/[token]'] }],
      weightSamples: { '/cards/shared/[token]': '/cards/shared/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    };

    const report = await checkWeightSamples({ matrix, origin });

    expect(report.checked).toBe(2);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toMatchObject({
      path: '/cards/shared/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      surface: 'shared',
      pattern: '/cards/shared/[token]',
    });
    expect(report.failures[0].message).toContain('404');
  });
});
