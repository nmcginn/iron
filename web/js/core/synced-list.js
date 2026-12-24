// The rules for a list that is kept on the phone and on the server: exercises people make, and
// routines. An item is on the phone, and usable, before the server hears of it (PLAN § Custom
// exercises), so the phone also keeps which of its items the server doesn't have yet.

/** @typedef {{id: string}} Item */

/**
 * @template {Item} T
 * @typedef {{items: T[], unsavedIds: string[]}} SyncedList `unsavedIds`: the
 *   items the server doesn't have yet as they are here
 */

/** Relies on every copy of an item having its fields in the same order. @param {Item} a @param {Item} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Each kind of list is stored under its own field names, so the rules are made for a kind by
 * saying how to read and write its stored shape. They never change the object they are given.
 * @template {Item} T
 * @template S the stored shape
 * @param {{read: (stored: S) => SyncedList<T>, write: (stored: S, items: T[], unsavedIds: string[]) => S}} shape
 */
export function syncedList({ read, write }) {
  return {
    /** @param {S} stored @returns {T[]} the same array until an item changes */
    items: (stored) => read(stored).items,

    /**
     * @param {S} stored
     * @param {ReadonlySet<string>} refused ids not worth sending
     * @returns {T | undefined} the next item the server has to hear about
     */
    nextUnsaved(stored, refused) {
      const { items, unsavedIds } = read(stored);
      return items.find((e) => unsavedIds.includes(e.id) && !refused.has(e.id));
    },

    /** @param {S} stored @param {T} item new, or a new version of one already there @returns {S} */
    add(stored, item) {
      const { items, unsavedIds } = read(stored);
      return write(
        stored,
        [...items.filter((e) => e.id !== item.id), item],
        [...unsavedIds.filter((id) => id !== item.id), item.id],
      );
    },

    /** @param {S} stored @param {string} id @returns {S} */
    remove(stored, id) {
      const { items, unsavedIds } = read(stored);
      return write(
        stored,
        items.filter((e) => e.id !== id),
        unsavedIds.filter((u) => u !== id),
      );
    },

    /**
     * The server accepted `sent`. If it was changed again while that was on its way, the newer
     * version still has to go.
     * @param {S} stored
     * @param {T} sent
     * @returns {S}
     */
    markSaved(stored, sent) {
      const { items, unsavedIds } = read(stored);
      const now = items.find((e) => e.id === sent.id);
      if (now && !same(now, sent)) return stored;
      return write(
        stored,
        items,
        unsavedIds.filter((id) => id !== sent.id),
      );
    },

    /**
     * The server's list replaces ours, except for what it hasn't been told yet.
     * @param {S} stored
     * @param {readonly T[]} fetched
     * @returns {S} the same object when nothing changed, so nobody redraws for nothing
     */
    withFetched(stored, fetched) {
      const { items, unsavedIds } = read(stored);
      const unsaved = new Set(unsavedIds);
      const next = [
        ...fetched.filter((e) => !unsaved.has(e.id)),
        ...items.filter((e) => unsaved.has(e.id)),
      ];
      const before = new Map(items.map((e) => [e.id, e]));
      const unchanged =
        next.length === before.size &&
        next.every((e) => {
          const old = before.get(e.id);
          return old !== undefined && same(old, e);
        });
      return unchanged ? stored : write(stored, next, unsavedIds);
    },
  };
}

/**
 * Why deleting didn't work, and what to do about it.
 * @param {{kind: string}} error
 * @returns {string}
 */
export function deleteErrorText(error) {
  const failed = "Couldn't delete it.";
  switch (error.kind) {
    case "offline":
      return `${failed} You're offline. Try again when you have a signal.`;
    case "auth":
      return `${failed} You're signed out. Sign in, then try again.`;
    case "storage":
      return `${failed} This phone's storage is full or blocked. Free some space, then try again.`;
    default:
      return `${failed} The server had a problem. Try again in a moment.`;
  }
}
