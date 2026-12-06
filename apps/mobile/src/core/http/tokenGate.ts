/**
 * The access token lives here and only here: in memory, for the lifetime of the process.
 * It is never written to storage, never part of an auth session object, and never serialised.
 *
 * `attach` wires the single-flight refresh owned by the auth repository. The gate does not
 * implement the refresh itself, so there is exactly one implementation of "rotate the refresh
 * token and retry once" in the client (ADR-0004).
 */
export type RotateAccessToken = () => Promise<string | null>;

export class TokenGate {
  private access: string | null = null;
  private rotateAccessToken: RotateAccessToken | null = null;

  get accessToken(): string | null {
    return this.access;
  }

  get canRefresh(): boolean {
    return this.rotateAccessToken !== null;
  }

  attach(rotate: RotateAccessToken): void {
    this.rotateAccessToken = rotate;
  }

  detach(): void {
    this.rotateAccessToken = null;
  }

  setAccessToken(token: string): void {
    this.access = token;
  }

  clear(): void {
    this.access = null;
  }

  async rotate(): Promise<string | null> {
    if (!this.rotateAccessToken) return null;
    return this.rotateAccessToken();
  }
}
