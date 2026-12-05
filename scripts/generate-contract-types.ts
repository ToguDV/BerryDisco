import { writeFile } from 'node:fs/promises';
import openapiTS, { astToString } from 'openapi-typescript';

const spec = new URL('../docs/api/openapi.yaml', import.meta.url);
const output = new URL('../packages/contracts/src/generated/openapi.d.ts', import.meta.url);

const ast = await openapiTS(spec);
const body = astToString(ast);
const header = `/**
 * AUTO-GENERATED from docs/api/openapi.yaml. Do not edit by hand.
 * Regenerate with: pnpm contract:types
 */

`;
await writeFile(output, header + body, 'utf8');
console.log(`Wrote ${output.pathname}`);
