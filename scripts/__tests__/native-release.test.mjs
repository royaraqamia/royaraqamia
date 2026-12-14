import { describe, expect, it } from 'vitest';

import { isReleaseBuild, releaseRefusals } from '../lib/native-release.mjs';

function manifest(documents) {
  return { version: 1, documents, bundled: [], remote: [] };
}

const door = { path: '/', entry: 'door', kind: 'app', why: 'the door' };
const instrument = {
  path: '/diagnostics',
  entry: 'diagnostics',
  kind: 'instrument',
  why: 'the instrument',
};

describe('isReleaseBuild', () => {
  it('is the production build and nothing else', () => {
    expect(isReleaseBuild({ NODE_ENV: 'production' })).toBe(true);
    expect(isReleaseBuild({ NODE_ENV: 'development' })).toBe(false);
    expect(isReleaseBuild({})).toBe(false);
  });
});

describe('releaseRefusals', () => {
  it('refuses a release whose door is the instrument', () => {
    const instrumentDoor = { ...instrument, path: '/' };
    const refusals = releaseRefusals({ manifest: manifest([instrumentDoor]) });
    expect(refusals.join('\n')).toContain('the document answering / is instrument, not the app');
  });

  it('passes a release whose door is the app and whose instrument rides behind the gesture', () => {
    expect(releaseRefusals({ manifest: manifest([door, instrument]) })).toEqual([]);
  });

  it('refuses a bundle that lost the instrument the phone gates read', () => {
    const refusals = releaseRefusals({ manifest: manifest([door]) });
    expect(refusals.join('\n')).toContain('the bundle carries no instrument');
  });

  it('refuses a bundle that answers nothing at /', () => {
    const news = { path: '/news', entry: 'news', kind: 'app', why: 'a route' };
    const refusals = releaseRefusals({ manifest: manifest([news, instrument]) });
    expect(refusals.join('\n')).toContain('no document answers /');
  });

  it('refuses a document that names no kind', () => {
    const refusals = releaseRefusals({
      manifest: manifest([{ path: '/', entry: 'door', why: 'no kind' }, instrument]),
    });
    expect(refusals.join('\n')).toContain('names kind undefined, expected app or instrument');
  });

  it('judges the documents it is given when a test names them', () => {
    const refusals = releaseRefusals({
      manifest: manifest([door, instrument]),
      documents: [door],
    });
    expect(refusals.join('\n')).toContain('the bundle carries no instrument');
  });
});
