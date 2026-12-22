const env = process.env;
const useColor =
  !env.NO_COLOR &&
  (Boolean(env.FORCE_COLOR) ||
    (process.stdout.isTTY === true && env.TERM !== 'dumb'));

function ansi(open: number, close: number): (text: string) => string {
  return (text) =>
    useColor ? `\x1b[${open}m${text}\x1b[${close}m` : String(text);
}

export const colors = {
  red: ansi(31, 39),
  green: ansi(32, 39),
  yellow: ansi(33, 39),
  blue: ansi(34, 39),
  cyan: ansi(36, 39),
  gray: ansi(90, 39),
  bold: ansi(1, 22),
};

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function deepClone<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  if (obj instanceof Date) return new Date(obj.getTime()) as unknown as T;
  if (Array.isArray(obj)) return obj.map(deepClone) as unknown as T;
  if (typeof obj === 'object') {
    const cloned = {} as Record<string, unknown>;
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        // defineProperty, so a "__proto__" key stays data instead of
        // replacing the prototype.
        Object.defineProperty(cloned, key, {
          value: deepClone(obj[key]),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
    return cloned as T;
  }
  return obj;
}

export function countNestedKey(obj: unknown, key: string): number {
  let count = 0;

  if (isObject(obj)) {
    if (key in obj) count++;
    for (const value of Object.values(obj)) {
      count += countNestedKey(value, key);
    }
  } else if (Array.isArray(obj)) {
    for (const item of obj) {
      count += countNestedKey(item, key);
    }
  }

  return count;
}
