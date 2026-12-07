import { TokenGate } from './tokenGate';

/**
 * `TokenGate` is where the access token lives, and it is the only place it lives: memory for the
 * lifetime of the process, never storage, never an `AuthSession` field (ADR-0004, SECURITY.md
 * §4.2 M6). It had no unit test, which is a lot of trust for one class, so these four cases are
 * the custody rules stated as assertions.
 */
describe('TokenGate', () => {
  it('starts empty and cannot rotate until something attaches a refresh', async () => {
    const gate = new TokenGate();

    expect(gate.accessToken).toBeNull();
    expect(gate.canRefresh).toBe(false);
    await expect(gate.rotate()).resolves.toBeNull();
  });

  it('clear() leaves no readable token behind', () => {
    const gate = new TokenGate();
    gate.setAccessToken('access-1');
    expect(gate.accessToken).toBe('access-1');

    gate.clear();

    expect(gate.accessToken).toBeNull();
    // Nothing serialisable holds it either: the token is gone, not merely unreachable through
    // the getter.
    expect(JSON.stringify(gate)).not.toContain('access-1');
  });

  it('rotate() delegates to the attached refresh once per call', async () => {
    const gate = new TokenGate();
    const rotate = jest.fn(async () => 'access-2');
    gate.attach(rotate);

    expect(gate.canRefresh).toBe(true);
    await expect(gate.rotate()).resolves.toBe('access-2');
    expect(rotate).toHaveBeenCalledTimes(1);

    // The gate does not memoise: single-flight is the repository's job, so a second call is a
    // second delegation.
    await expect(gate.rotate()).resolves.toBe('access-2');
    expect(rotate).toHaveBeenCalledTimes(2);
  });

  it('detach() disables rotation without touching the current token', async () => {
    const gate = new TokenGate();
    const rotate = jest.fn(async () => 'access-2');
    gate.attach(rotate);
    gate.setAccessToken('access-1');

    gate.detach();

    expect(gate.canRefresh).toBe(false);
    await expect(gate.rotate()).resolves.toBeNull();
    expect(rotate).not.toHaveBeenCalled();
    // Detaching stops refresh; it is not a sign-out. `clear()` is.
    expect(gate.accessToken).toBe('access-1');
  });
});
