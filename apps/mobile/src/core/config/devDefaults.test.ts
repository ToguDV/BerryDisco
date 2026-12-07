/**
 * The dev-defaults gate: a release build and an incomplete environment are both silent.
 *
 * The whole value of this module is that it does nothing when it should not, so every case here
 * is a "no": no dev flag, missing address, missing account, missing password, an address that is
 * not a URL. The one "yes" normalises the address the same way the connect screen does, so the
 * inlined value and a typed one are the same string.
 */

import { readDevDefaults, type DevDefaultsEnv } from './devDefaults';

const env: DevDefaultsEnv = {
  EXPO_PUBLIC_BERRYDISCO_DEV_SERVER: 'http://192.168.1.20:8080/',
  EXPO_PUBLIC_BERRYDISCO_DEV_EMAIL: ' owner@example.com ',
  EXPO_PUBLIC_BERRYDISCO_DEV_PASSWORD: 'correct-horse-battery',
};

describe('readDevDefaults', () => {
  it('answers the three values from a dev build, with the address normalised', () => {
    expect(readDevDefaults(env, true)).toEqual({
      // No trailing slash and no path: `serverStore` compares origins as strings (AC-02).
      server: 'http://192.168.1.20:8080',
      email: 'owner@example.com',
      password: 'correct-horse-battery',
    });
  });

  it('answers nothing in a release build, even with a complete environment', () => {
    expect(readDevDefaults(env, false)).toBeNull();
  });

  it('answers nothing when the password is missing: the forms stay manual', () => {
    const { EXPO_PUBLIC_BERRYDISCO_DEV_PASSWORD: _password, ...withoutPassword } = env;
    expect(readDevDefaults(withoutPassword, true)).toBeNull();
  });

  it('answers nothing when the address is missing or is not a URL', () => {
    expect(
      readDevDefaults({ ...env, EXPO_PUBLIC_BERRYDISCO_DEV_SERVER: undefined }, true),
    ).toBeNull();
    expect(readDevDefaults({ ...env, EXPO_PUBLIC_BERRYDISCO_DEV_SERVER: 'pi5.lan' }, true)).toBeNull();
    expect(readDevDefaults({ ...env, EXPO_PUBLIC_BERRYDISCO_DEV_SERVER: '' }, true)).toBeNull();
  });

  it('answers nothing when the email is blank or only whitespace', () => {
    expect(readDevDefaults({ ...env, EXPO_PUBLIC_BERRYDISCO_DEV_EMAIL: '   ' }, true)).toBeNull();
  });
});
