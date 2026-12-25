// The localStorage adapter (PLAN § local-first). This is the only place the in-progress
// workout and the pending-save queue touch storage, and it is where "never lose a set" is
// enforced:
//  - Reads never throw. Unreadable data gives the empty value and a console warning.
//  - Unreadable active/pending data is copied to a `-corrupt` key before anything can
//    overwrite it, so a person (or the maintainer) can still recover the sets by hand.
//  - Writes report failure instead of swallowing it (a full or blocked storage), so the UI
//    can tell the person their workout is NOT safe on this phone.
//
// Keys are `tetsu.<name>.v<N>`. A change to a stored shape means a new version and a
// migration function in core.

import { isSettings } from "../core/custom-exercises.js";
import { prefsFrom } from "../core/prefs.js";
import { isRest } from "../core/rest.js";
import { isRoutines } from "../core/routines.js";
import { isSummaryView } from "../core/summary-view.js";
import { isActiveWorkout, isEditDraft } from "../core/workout.js";

export const KEYS = {
  active: "tetsu.active.v1",
  editing: "tetsu.editing.v1", // changes to a past workout that haven't been saved yet
  pending: "tetsu.pending.v1",
  stats: "tetsu.stats.v1",
  settings: "tetsu.settings.v1", // the exercises this person made
  prefs: "tetsu.prefs.v1", // what is chosen on the Settings screen
  rest: "tetsu.rest.v1", // the rest being counted between sets
  routines: "tetsu.routines.v1",
  owner: "tetsu.owner.v1", // whose the things in PERSONAL are
  parked: "tetsu.parked.v1", // the same things of anyone else who signs in on this phone
  // sessionStorage: the last summary shown, so a reload needs no network. v2 added the exercise
  // ids for the muscle map. A v1 copy has no migration: it is ignored and fetched again.
  summary: "tetsu.summary.v2",
  activeCorrupt: "tetsu.active-corrupt.v1",
  editingCorrupt: "tetsu.editing-corrupt.v1",
  pendingCorrupt: "tetsu.pending-corrupt.v1",
};

/** What belongs to a person and not to the phone, so it must not follow someone else's sign-in. */
const PERSONAL = [
  KEYS.active,
  KEYS.editing,
  KEYS.pending,
  KEYS.stats,
  KEYS.settings,
  KEYS.rest,
  KEYS.routines,
];

/**
 * @typedef {import("../core/workout.js").ActiveWorkout} ActiveWorkout
 * @typedef {import("../core/workout.js").EditDraft} EditDraft
 * @typedef {import("../core/workout.js").Workout} Workout
 * @typedef {{status: number, message: string}} PendingFailure
 * @typedef {{id: string, workout: Workout, failed?: PendingFailure | null}} PendingItem
 *   A finished workout waiting for a 2xx. `failed` is set on an unrecoverable 4xx (PLAN): the
 *   item stays queued so its data is never dropped.
 * @typedef {{ok: true} | {ok: false, error: {kind: "storage", message: string}}} WriteResult
 * @typedef {import("../core/workout.js").StatsLike & import("../core/search.js").StatsLike & {workouts?: number}} CachedStats
 *   what the UI reads from the cached GET /api/stats: pre-fill, Recent, and the Home count
 */

const WRITE_FAILED = {
  ok: false,
  error: {
    kind: /** @type {const} */ ("storage"),
    message:
      "Couldn't save on this phone. Its storage is full or blocked, so don't close this tab. Free some space, then tap a set again.",
  },
};

/** @param {unknown} value @returns {value is PendingItem} */
function isPendingItem(value) {
  const item = /** @type {Record<string, any> | null} */ (value);
  return (
    !!item &&
    typeof item === "object" &&
    typeof item.id === "string" &&
    !!item.workout &&
    typeof item.workout === "object" &&
    item.workout.id === item.id &&
    Array.isArray(item.workout.exercises)
  );
}

/**
 * @param {PendingItem} item
 * @param {string} id
 * @param {Workout} [sent]
 * @returns {boolean} is this the entry for `id`, still holding `sent` (when given)?
 */
function holds(item, id, sent) {
  if (item.id !== id) return false;
  return sent === undefined || JSON.stringify(item.workout) === JSON.stringify(sent);
}

/**
 * @param {unknown} value
 * @returns {boolean} does the parsed JSON look like a GET /api/stats response?
 */
function isStats(value) {
  const stats = /** @type {Record<string, any> | null} */ (value);
  return (
    !!stats && typeof stats === "object" && !!stats.exercises && typeof stats.exercises === "object"
  );
}

/**
 * @param {Pick<Storage, "getItem" | "setItem" | "removeItem"> | null | undefined} storage
 *   `localStorage` in the app, an in-memory stub in tests. Null means unavailable.
 * @param {{warn: (...args: unknown[]) => void}} [log]
 * @param {Pick<Storage, "getItem" | "setItem" | "removeItem"> | null} [session]
 *   `sessionStorage`: only the summary view cache lives there. It is a convenience, never the
 *   only copy of anything, so its failures are quiet.
 */
export function createStore(storage, log = console, session = null) {
  /**
   * @param {string} key
   * @param {(value: unknown) => boolean} isValid
   * @param {string | null} quarantineKey where to copy unreadable data, or null to drop it
   * @returns {unknown} the parsed value, or undefined when absent or unreadable
   */
  function read(key, isValid, quarantineKey) {
    let raw;
    try {
      raw = storage?.getItem(key) ?? null;
    } catch (err) {
      log.warn(`Tetsu: couldn't read ${key} from storage.`, err);
      return undefined;
    }
    if (raw === null) return undefined;
    try {
      const parsed = JSON.parse(raw);
      if (isValid(parsed)) return parsed;
    } catch {
      // Fall through: unparseable is handled the same as the wrong shape.
    }
    log.warn(`Tetsu: ${key} is unreadable and was ignored.`);
    if (quarantineKey) {
      try {
        // Keep the first corrupt copy: a later one must not overwrite it.
        if (storage?.getItem(quarantineKey) === null) storage?.setItem(quarantineKey, raw);
      } catch (err) {
        log.warn(`Tetsu: couldn't keep a copy of ${key}.`, err);
      }
    }
    return undefined;
  }

  /** @param {string} key @param {unknown} value @returns {WriteResult} */
  function write(key, value) {
    try {
      if (!storage) return WRITE_FAILED;
      storage.setItem(key, JSON.stringify(value));
      return { ok: true };
    } catch (err) {
      log.warn(`Tetsu: couldn't write ${key}.`, err);
      return WRITE_FAILED;
    }
  }

  /** @param {string} key @returns {WriteResult} */
  function remove(key) {
    try {
      if (!storage) return WRITE_FAILED;
      storage.removeItem(key);
      return { ok: true };
    } catch (err) {
      log.warn(`Tetsu: couldn't clear ${key}.`, err);
      return WRITE_FAILED;
    }
  }

  /** @returns {PendingItem[]} */
  function loadPending() {
    const parsed = read(
      KEYS.pending,
      (v) => Array.isArray(v) && v.every(isPendingItem),
      KEYS.pendingCorrupt,
    );
    return /** @type {PendingItem[] | undefined} */ (parsed) ?? [];
  }

  const api = {
    /**
     * Call when a person is signed in, before anything is read or sent. If the phone holds someone
     * else's things, they are set aside for that person's next sign-in, and `person` gets back
     * whatever was set aside for them.
     * @param {string} person
     * @returns {WriteResult} on failure the phone still holds the other person's things, so
     *   nothing may be sent as `person`
     */
    switchTo(person) {
      const owner = read(KEYS.owner, (v) => typeof v === "string", null);
      if (owner === person) return { ok: true };
      if (typeof owner === "string") {
        const { [person]: theirs = {}, ...parked } = /** @type {Record<string, any>} */ (
          read(KEYS.parked, (v) => !!v && typeof v === "object", null) ?? {}
        );
        const leaving = PERSONAL.map((key) => [key, storage?.getItem(key) ?? null]);
        parked[owner] = Object.fromEntries(leaving.filter(([, raw]) => raw !== null));
        // The only step that needs more room, so the only one a full phone can refuse.
        const saved = write(KEYS.parked, parked);
        if (!saved.ok) return saved;
        for (const key of PERSONAL) remove(key);
        for (const [key, raw] of Object.entries(theirs)) storage?.setItem(key, String(raw));
      }
      write(KEYS.owner, person);
      return { ok: true };
    },

    /** @returns {ActiveWorkout | null} the in-progress workout, or null if there is none */
    loadActive() {
      return (
        /** @type {ActiveWorkout | undefined} */ (
          read(KEYS.active, isActiveWorkout, KEYS.activeCorrupt)
        ) ?? null
      );
    },

    /** @param {ActiveWorkout} workout @returns {WriteResult} call this before re-rendering */
    saveActive(workout) {
      return write(KEYS.active, workout);
    },

    /** @returns {WriteResult} */
    clearActive() {
      return remove(KEYS.active);
    },

    /** @returns {EditDraft | null} the past workout being edited, or null */
    loadEditing() {
      return (
        /** @type {EditDraft | undefined} */ (
          read(KEYS.editing, isEditDraft, KEYS.editingCorrupt)
        ) ?? null
      );
    },

    /** @param {EditDraft} draft @returns {WriteResult} call this before re-rendering */
    saveEditing(draft) {
      return write(KEYS.editing, draft);
    },

    /** @returns {WriteResult} */
    clearEditing() {
      return remove(KEYS.editing);
    },

    loadPending,

    /**
     * Queues a finished workout. Idempotent by id: queuing it again (an edit, or a retry
     * after a crash) replaces the old entry and clears any `failed` mark.
     * @param {Workout} workout
     * @returns {WriteResult}
     */
    enqueuePending(workout) {
      const rest = loadPending().filter((item) => item.id !== workout.id);
      return write(KEYS.pending, [...rest, { id: workout.id, workout }]);
    },

    /**
     * @param {string} id
     * @param {Partial<Pick<PendingItem, "failed">>} patch
     * @param {Workout} [sent] only patch the entry if it still holds exactly this workout
     * @returns {WriteResult}
     */
    markPending(id, patch, sent) {
      const items = loadPending();
      if (!items.some((item) => holds(item, id, sent))) return { ok: true };
      return write(
        KEYS.pending,
        items.map((item) => (holds(item, id, sent) ? { ...item, ...patch } : item)),
      );
    },

    /**
     * Call only after the server returned 2xx for this workout.
     * @param {string} id
     * @param {Workout} [sent] the copy the server accepted. If the person edited the workout
     *   again while it was on its way, the queue holds newer sets, and those must stay.
     * @returns {WriteResult}
     */
    removePending(id, sent) {
      return write(
        KEYS.pending,
        loadPending().filter((item) => !holds(item, id, sent)),
      );
    },

    /**
     * Finish: the workout enters the pending queue first and leaves the active slot second,
     * so a crash between the two leaves it in both places (finishing again is harmless,
     * since enqueue replaces by id) and never in neither.
     * @param {Workout} workout
     * @returns {WriteResult}
     */
    finishToPending(workout) {
      const queued = api.enqueuePending(workout);
      return queued.ok ? api.clearActive() : queued;
    },

    /**
     * Save an edit: queued first, draft cleared second, for the same reason as `finishToPending`.
     * @param {Workout} workout
     * @returns {WriteResult}
     */
    editToPending(workout) {
      const queued = api.enqueuePending(workout);
      return queued.ok ? api.clearEditing() : queued;
    },

    /** @returns {CachedStats | null} the last GET /api/stats response */
    loadStats() {
      return /** @type {any} */ (read(KEYS.stats, isStats, null)) ?? null;
    },

    /** @param {unknown} stats @returns {WriteResult} */
    saveStats(stats) {
      return write(KEYS.stats, stats);
    },

    /** @returns {import("../core/custom-exercises.js").Settings | null} */
    loadSettings() {
      return /** @type {any} */ (read(KEYS.settings, isSettings, null)) ?? null;
    },

    /** @param {import("../core/custom-exercises.js").Settings} settings @returns {WriteResult} */
    saveSettings(settings) {
      return write(KEYS.settings, settings);
    },

    /** @returns {import("../core/prefs.js").Prefs} the defaults for anything not chosen */
    loadPrefs() {
      return prefsFrom(read(KEYS.prefs, () => true, null));
    },

    /** @param {import("../core/prefs.js").Prefs} prefs @returns {WriteResult} */
    savePrefs(prefs) {
      return write(KEYS.prefs, prefs);
    },

    /** @returns {import("../core/rest.js").Rest | null} the rest being counted, or null */
    loadRest() {
      return /** @type {any} */ (read(KEYS.rest, isRest, null)) ?? null;
    },

    /** @param {import("../core/rest.js").Rest} rest @returns {WriteResult} */
    saveRest(rest) {
      return write(KEYS.rest, rest);
    },

    /** @returns {WriteResult} */
    clearRest() {
      return remove(KEYS.rest);
    },

    /** @returns {import("../core/routines.js").Routines | null} */
    loadRoutines() {
      return /** @type {any} */ (read(KEYS.routines, isRoutines, null)) ?? null;
    },

    /** @param {import("../core/routines.js").Routines} routines @returns {WriteResult} */
    saveRoutines(routines) {
      return write(KEYS.routines, routines);
    },

    /**
     * @param {string} id workout id
     * @returns {import("../core/summary-view.js").SummaryView | null} the cached summary view
     *   for exactly this workout; null for another workout, nothing cached, or unreadable data
     */
    loadSummaryView(id) {
      try {
        const raw = session?.getItem(KEYS.summary) ?? null;
        if (raw === null) return null;
        const parsed = JSON.parse(raw);
        return parsed?.id === id && isSummaryView(parsed.view) ? parsed.view : null;
      } catch {
        return null;
      }
    },

    /**
     * Forget the cached view of `id`. A save of that workout just returned a newer Summary
     * (an edit re-saves the same id), so the old numbers must not survive a reload.
     * @param {string} id
     */
    clearSummaryView(id) {
      try {
        const raw = session?.getItem(KEYS.summary) ?? null;
        if (raw !== null && JSON.parse(raw)?.id === id) session?.removeItem(KEYS.summary);
      } catch {
        // Unreadable cache: loadSummaryView ignores it as well.
      }
    },

    /** Forget the cached view whoever it is for: its text is in the unit that was just changed. */
    clearSummaryViews() {
      try {
        session?.removeItem(KEYS.summary);
      } catch {
        // Blocked: then nothing was cached either.
      }
    },

    /**
     * Keeps only the latest summary: a person looks at one at a time.
     * @param {string} id
     * @param {import("../core/summary-view.js").SummaryView} view
     */
    saveSummaryView(id, view) {
      try {
        session?.setItem(KEYS.summary, JSON.stringify({ id, view }));
      } catch (err) {
        log.warn("Tetsu: couldn't cache the summary; it will be fetched again on reload.", err);
      }
    },
  };
  return api;
}

/** @param {"localStorage" | "sessionStorage"} name @returns {Storage | null} null if blocked */
function browserStorage(name) {
  try {
    return globalThis[name];
  } catch {
    return null;
  }
}

/** The app's store, on the browser's localStorage (null if the browser blocks access to it). */
export const store = createStore(
  browserStorage("localStorage"),
  console,
  browserStorage("sessionStorage"),
);
