/** Stable semantic equality; money, quantities and rates remain exact integers. */
export function canonicalJson(value: unknown): string {
  const seen = new Set<object>();
  function normalize(input: unknown, depth: number, key?: string): unknown {
    if (depth > 32) throw new Error('Command nesting exceeds the supported limit.');
    if (input === null || typeof input === 'string' || typeof input === 'boolean') return input;
    if (typeof input === 'number') {
      if (!Number.isSafeInteger(input)) throw new Error(key === 'amountMinor' ? 'Amount must be a positive safe integer in minor units.' : 'Command numbers must be safe integers.');
      return input;
    }
    if (!input || typeof input !== 'object' || seen.has(input)) throw new Error('Command must contain plain JSON values.');
    seen.add(input);
    let result: unknown;
    if (Array.isArray(input)) result = input.map(item => normalize(item, depth + 1));
    else {
      if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) throw new Error('Command must contain plain JSON objects.');
      result = Object.fromEntries(Object.keys(input).sort().filter(key => (input as Record<string, unknown>)[key] !== undefined).map(key => {
        if (/^(password|access_?token|refresh_?token|authorization|service_?role_?key)$/i.test(key)) throw new Error('Credentials cannot be stored in commands.');
        return [key, normalize((input as Record<string, unknown>)[key], depth + 1, key)];
      }));
    }
    seen.delete(input);
    return result;
  }
  return JSON.stringify(normalize(value, 0));
}

export function utf8Bytes(text: string): number {
  // TextEncoder is not required by every native JS runtime.
  let size = 0;
  for (const char of text) { const point = char.codePointAt(0)!; size += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4; }
  return size;
}
