/**
 * What the settings screen needs to know about the server it is connected to.
 *
 * A projection of `GET /server/info` (`API.md` §9), not the wire shape: the generated contract
 * type stops in `data/`, so a contract change is a compile error there and nowhere else.
 */
export type ServerDescription = {
  /** Instance display name, configurable per install. */
  name: string;
  /** Server semantic version. Shown as data; behaviour is never gated on it (`API.md` §9). */
  version: string;
  /** Contract version served under `/api/v1` (`v1`). */
  apiVersion: string;
  /** Stable capability strings, including ones this client does not know. */
  capabilities: readonly string[];
};

/**
 * The one secondary line of the server row: `{name} · {version} · api {apiVersion}`.
 *
 * Three values, and the copy budget allows two (`DESIGN.md` §7) — the Flutter screen shipped the
 * same line and it is data, not prose, so the budget is about sentences and the line stands.
 */
export function serverDescriptionLine(description: ServerDescription): string {
  return `${description.name} · ${description.version} · api ${description.apiVersion}`;
}
