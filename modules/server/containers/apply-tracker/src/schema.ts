export type Parser<T> = {
  parse: (value: unknown, path: string) => T;
  signature: string;
  optional?: true;
};

type Infer<P> = P extends Parser<infer T> ? T : never;

const reject = (path: string, expected: string): never => {
  throw new Error(`${path} must be ${expected}.`);
};

export const text = (max = 4000): Parser<string> => ({
  signature: "string",
  parse(value, path) {
    if (typeof value !== "string") return reject(path, "a string");
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > max) return reject(path, `1–${max} characters`);
    return trimmed;
  },
});

export const integer = (min: number, max: number): Parser<number> => ({
  signature: "number",
  parse(value, path) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      return reject(path, `an integer from ${min} to ${max}`);
    }
    return value;
  },
});

export const flag: Parser<boolean> = {
  signature: "boolean",
  parse: (value, path) => (typeof value === "boolean" ? value : reject(path, "a boolean")),
};

export const list = <T>(item: Parser<T>, max: number): Parser<T[]> => ({
  signature: `Array<${item.signature}>`,
  parse(value, path) {
    if (!Array.isArray(value) || value.length > max) return reject(path, `a list of at most ${max}`);
    return value.map((entry, index) => item.parse(entry, `${path}[${index}]`));
  },
});

export const record: Parser<Record<string, unknown>> = {
  signature: "object",
  parse: (value, path) =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : reject(path, "an object"),
};

export const optional = <T>(inner: Parser<T>): Parser<T | undefined> => ({
  signature: inner.signature,
  optional: true,
  parse: (value, path) => (value === undefined || value === null ? undefined : inner.parse(value, path)),
});

export const object = <S extends Record<string, Parser<unknown>>>(shape: S): Parser<{ [K in keyof S]: Infer<S[K]> }> => ({
  signature: `{ ${Object.entries(shape)
    .map(([key, parser]) => `${key}${parser.optional ? "?" : ""}: ${parser.signature}`)
    .join(", ")} }`,
  parse(value, path) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return reject(path, "an object");
    const input = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, parser] of Object.entries(shape)) result[key] = parser.parse(input[key], `${path}.${key}`);
    return result as { [K in keyof S]: Infer<S[K]> };
  },
});
