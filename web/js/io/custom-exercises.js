// Keeps the exercises people made in step with the server (PLAN § Custom exercises). They are
// local-first like workouts: a new one is on the phone, and usable, before the server hears of it.
//
// Everything that talks to the server takes turns. A fetch that overlapped a save could come back
// without the new exercise and drop it, and a save that overlapped a delete could bring it back.

import { nextDelayMs } from "../core/backoff.js";
import {
  customExercisesFrom,
  markSaved,
  NO_SETTINGS,
  withExercise,
  withFetched,
  withoutExercise,
} from "../core/custom-exercises.js";
import { saveOutcome } from "../core/pending.js";

/** @typedef {import("../core/custom-exercises.js").CustomExercise} CustomExercise */
/** @typedef {import("../core/custom-exercises.js").Settings} Settings */

/**
 * @param {{
 *   store: Pick<ReturnType<typeof import("./store.js").createStore>, "loadSettings" | "saveSettings">,
 *   api: Pick<ReturnType<typeof import("./api.js").createApi>,
 *     "listCustomExercises" | "putCustomExercise" | "deleteCustomExercise">,
 *   setTimer?: (fn: () => void, ms: number) => unknown,
 *   clearTimer?: (id: unknown) => void,
 * }} deps
 */
export function createCustomExercises({
  store,
  api,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(/** @type {any} */ (id)),
}) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** Ids the server refused. Asking again can't help until the app is updated, so not this visit. */
  const refused = new Set();
  /** @type {Promise<unknown>} */
  let turn = Promise.resolve();
  let timer = /** @type {unknown} */ (null);
  let attempt = 0;

  const settings = () => store.loadSettings() ?? NO_SETTINGS;

  /** @param {(s: Settings) => Settings} change @returns {import("./store.js").WriteResult} */
  function keep(change) {
    const before = settings();
    const next = change(before);
    if (next === before) return { ok: true };
    const saved = store.saveSettings(next);
    // Only what a screen shows. That the server now has one too changes nothing under a thumb.
    if (saved.ok && next.custom_exercises !== before.custom_exercises) {
      for (const fn of listeners) fn();
    }
    return saved;
  }

  /** @template T @param {() => Promise<T>} work @returns {Promise<T>} runs after whatever is running */
  function inTurn(work) {
    const result = turn.then(work);
    turn = result.catch(() => {});
    return result;
  }

  function retryLater() {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void sync();
    }, nextDelayMs(attempt++));
  }

  /** @returns {CustomExercise | undefined} */
  function nextUnsaved() {
    const { custom_exercises, unsaved_exercise_ids } = settings();
    return custom_exercises.find((e) => unsaved_exercise_ids.includes(e.id) && !refused.has(e.id));
  }

  /** Sends what the server doesn't have, then takes its list. */
  function sync() {
    return inTurn(async () => {
      if (timer !== null) clearTimer(timer);
      timer = null;
      for (let next = nextUnsaved(); next; next = nextUnsaved()) {
        const res = await api.putCustomExercise(next);
        if (res.ok) {
          attempt = 0;
          // If the phone can't note it, stop: sending it again is harmless, looping isn't.
          const sent = next;
          if (!keep((s) => markSaved(s, sent)).ok) return;
          continue;
        }
        const outcome = saveOutcome(res.error.status);
        if (outcome === "failed") {
          refused.add(next.id);
          continue;
        }
        if (outcome === "retry") retryLater();
        return; // signed out: the next sync, after signing in, sends it
      }
      const res = await api.listCustomExercises();
      if (res.ok) keep((s) => withFetched(s, customExercisesFrom(res.value?.items)));
    });
  }

  return {
    sync,

    /** @returns {CustomExercise[]} */
    all: () => settings().custom_exercises,

    /**
     * Creates or changes one. It can be used as soon as this returns.
     * @param {CustomExercise} exercise
     * @returns {import("./store.js").WriteResult}
     */
    save(exercise) {
      const saved = keep((s) => withExercise(s, exercise));
      if (saved.ok) {
        refused.delete(exercise.id);
        void sync();
      }
      return saved;
    },

    /**
     * Needs the server: a delete kept for later could be undone by another phone's edit.
     * @param {string} id
     * @returns {Promise<{ok: true} | {ok: false, error: {kind: string}}>}
     */
    remove: (id) =>
      inTurn(async () => {
        const res = await api.deleteCustomExercise(id);
        return res.ok ? keep((s) => withoutExercise(s, id)) : res;
      }),

    /** @param {() => void} fn called when the list changes @returns {() => void} unsubscribe */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
