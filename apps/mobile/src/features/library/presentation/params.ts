/** A dynamic segment as expo-router hands it over: one value, a list, or nothing. */
export function routeParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === 'string' && value.length > 0 ? value : null;
}
