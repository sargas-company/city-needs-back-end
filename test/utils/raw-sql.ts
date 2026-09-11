/**
 * Helpers for asserting on `$queryRaw` calls.
 *
 * Shared SQL fragments reach `$queryRaw` as interpolated `Prisma.Sql` values,
 * not as template text, so both helpers below have to walk into them.
 */
interface SqlFragment {
  strings: readonly string[];
  values: unknown[];
}

const isSqlFragment = (value: unknown): value is SqlFragment =>
  typeof value === 'object' &&
  value !== null &&
  Array.isArray((value as { strings?: unknown }).strings);

const render = (strings: readonly string[], values: unknown[]): string =>
  strings.reduce((acc, part, i) => {
    if (i === 0) return part;
    const value = values[i - 1];
    return acc + (isSqlFragment(value) ? render(value.strings, value.values) : ' ') + part;
  }, '');

/** Flattens the tagged-template call into a single string of SQL. */
export const sqlOf = (mock: jest.Mock, call = 0): string => {
  const [strings, ...values] = mock.mock.calls[call] as [TemplateStringsArray, ...unknown[]];
  return render(strings, values);
};

/** The values interpolated into the tagged template, in order. */
export const paramsOf = (mock: jest.Mock, call = 0): unknown[] => {
  const flatten = (values: unknown[]): unknown[] =>
    values.flatMap((value) => (isSqlFragment(value) ? flatten(value.values) : [value]));

  return flatten((mock.mock.calls[call] as unknown[]).slice(1));
};
