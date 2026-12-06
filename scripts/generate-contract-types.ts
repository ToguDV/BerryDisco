import { writeFile } from 'node:fs/promises';
import openapiTS, { astToString } from 'openapi-typescript';

const spec = new URL('../docs/api/openapi.yaml', import.meta.url);

/**
 * Two consumers, one document (ADR-0014):
 *  - `packages/contracts` for the API, worker and Electron renderer;
 *  - `apps/mobile/src/api/schema.g.ts` for the React Native client, which is installed outside
 *    the pnpm workspace and therefore cannot import the contracts package. Both files are
 *    generated from the same run, committed, and diffed by `pnpm verify`.
 */
const outputs = [
  new URL('../packages/contracts/src/generated/openapi.d.ts', import.meta.url),
  new URL('../apps/mobile/src/api/schema.g.ts', import.meta.url),
];

const ast = await openapiTS(spec);
const body = astToString(ast);

for (const output of outputs) {
  const header = `/**
 * AUTO-GENERATED from docs/api/openapi.yaml. Do not edit by hand.
 * Regenerate with: pnpm contract:types
 */

`;
  await writeFile(output, header + body, 'utf8');
  console.log(`Wrote ${output.pathname}`);
}
