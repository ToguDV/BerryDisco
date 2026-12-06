/**
 * Jest setup for the React Native app.
 *
 * Only two things are mocked globally, both because they are native modules with no headless
 * implementation: the keystore and the audio engine's plugin. Everything else — the SQLite
 * queue included — runs against a real implementation (`expo-sqlite` provides an in-memory
 * driver for tests) so the tests assert the code that ships.
 */
jest.mock('expo-secure-store', () => {
  const memory = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK: 'afterFirstUnlock',
    getItemAsync: jest.fn(async (key: string) => memory.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      memory.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      memory.delete(key);
    }),
  };
});
