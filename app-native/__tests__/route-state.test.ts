import { describe, expect, it } from 'vitest';

import { readRouteStates, recordRouteState } from '../route-state';

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => void values.delete(key),
    setItem: (key: string, value: string) => void values.set(key, value),
  } as Storage;
}

describe('route state', () => {
  it('records the latest state for one pattern', () => {
    const storage = memoryStorage();
    recordRouteState('/news', 'needs-connection', 10, storage);
    recordRouteState('/news', 'painted', 20, storage);

    expect(readRouteStates(storage)).toEqual({
      '/news': { pattern: '/news', state: 'painted', at: 20 },
    });
  });

  it('refuses a pattern or state the app does not have', () => {
    const storage = memoryStorage();
    recordRouteState('news', 'painted', 10, storage);
    recordRouteState('/news', 'invented' as never, 10, storage);
    expect(readRouteStates(storage)).toEqual({});
  });

  it('reads an empty record for absent or corrupt storage', () => {
    const storage = memoryStorage();
    expect(readRouteStates(storage)).toEqual({});
    storage.setItem('roya:route-state', '{not json');
    expect(readRouteStates(storage)).toEqual({});
    storage.setItem('roya:route-state', '{"a":{"pattern":"/x","state":"nope","at":1}}');
    expect(readRouteStates(storage)).toEqual({});
  });

  it('drops the oldest records past its bound instead of growing forever', () => {
    const storage = memoryStorage();
    for (let index = 0; index < 70; index += 1) {
      recordRouteState(`/route-${index}`, 'painted', index, storage);
    }
    const states = readRouteStates(storage);
    expect(Object.keys(states)).toHaveLength(64);
    expect(states['/route-0']).toBeUndefined();
    expect(states['/route-69']).toBeDefined();
  });

  it('does not throw when the store refuses the write', () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new Error('quota');
    };
    expect(() => recordRouteState('/news', 'painted', 1, storage)).not.toThrow();
  });
});
