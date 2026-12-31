// A copy of `lib/skill-safe/errorTable.ts`: edit that, then run `npm run sync`.

type Messages = Record<string, (details: never) => string>;

type DetailsOf<T> = T extends (details: infer Details) => string ? Details : never;

export type ErrorIn<Table extends Messages> = {
  [Reason in keyof Table]: { reason: Reason } & DetailsOf<Table[Reason]>;
}[keyof Table];

export function describerFor<T extends Messages>(messages: T): (error: ErrorIn<T>) => string {
  return (error) => (messages[error.reason] as (details: ErrorIn<T>) => string)(error);
}
