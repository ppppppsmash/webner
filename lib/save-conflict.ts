/**
 * Detecting that somebody else saved the same record while a form was open.
 * Constants and helpers only (no server imports): the forms and the server actions both use them.
 *
 * A form remembers `updated_at` of the record it loaded and sends it back with the save. If the record has
 * been saved since, the action refuses with `CONFLICT_FIELD`, and the form asks: reload, or save anyway (`force`).
 */

/** `field` of the failed ActionResult that means "saved by somebody else in the meantime". */
export const CONFLICT_FIELD = "_conflict";

export type SaveGuard = {
  /** ISO time of `updated_at` when the form loaded the record ("" = the record did not exist yet) */
  expectedUpdatedAt?: string;
  /** The person chose "save anyway": skip the check */
  force?: boolean;
};

/** True when the record was saved after the form loaded it. Without an expected time there is nothing to compare. */
export function isStale(current: Date | null | undefined, guard: SaveGuard | undefined): boolean {
  if (!guard || guard.force || guard.expectedUpdatedAt === undefined) return false;
  const expected = guard.expectedUpdatedAt ? new Date(guard.expectedUpdatedAt).getTime() : null;
  return (current?.getTime() ?? null) !== expected;
}
