import assert from "node:assert/strict";
import { test } from "node:test";
import {
  editPath,
  exercisePath,
  historyPath,
  isEditScreen,
  isRoutineScreen,
  NEW_EXERCISE,
  parseRoute,
  routinePath,
  sharePath,
  shareUrl,
} from "../../web/js/core/routes.js";

test("every screen in PLAN has a route", () => {
  assert.deepEqual(parseRoute("/"), { screen: "home", id: "" });
  assert.deepEqual(parseRoute("/login"), { screen: "login", id: "" });
  assert.deepEqual(parseRoute("/workout"), { screen: "workout", id: "" });
  assert.deepEqual(parseRoute("/workout/add"), { screen: "picker", id: "" });
  assert.deepEqual(parseRoute("/summary/abc"), { screen: "summary", id: "abc" });
  assert.deepEqual(parseRoute("/history"), { screen: "history", id: "" });
  assert.deepEqual(parseRoute("/history/abc"), { screen: "history-detail", id: "abc" });
  assert.deepEqual(parseRoute("/settings"), { screen: "settings", id: "" });
  assert.deepEqual(parseRoute("/progress"), { screen: "progress", id: "" });
  assert.deepEqual(parseRoute("/share/abc"), { screen: "share", id: "abc" });
  assert.deepEqual(parseRoute("/routine/abc"), { screen: "routine", id: "abc" });
});

test("the paths we build are the ones we parse, whatever is in the id", () => {
  for (const id of ["0193d2c4-7a10-7000-8000-000000000000", "a/b c%"]) {
    assert.deepEqual(parseRoute(historyPath(id)), { screen: "history-detail", id });
    assert.deepEqual(parseRoute(editPath(id)), { screen: "edit", id });
    assert.deepEqual(parseRoute(`${editPath(id)}/add`), { screen: "edit-picker", id });
    assert.deepEqual(parseRoute(sharePath(id)), { screen: "share", id });
    assert.deepEqual(parseRoute(routinePath(id)), { screen: "routine", id });
    assert.deepEqual(parseRoute(`${routinePath(id)}/add`), { screen: "routine-picker", id });
  }
});

test("an exercise's progress is found again from its link, whatever is in the id", () => {
  for (const exerciseId of ["0007", "c_0193d2c4-7a10-7000-8000-000000000001", "a/b c%"]) {
    const route = { screen: "progress-exercise", id: "", exerciseId };
    assert.deepEqual(parseRoute(exercisePath(exerciseId)), route);
  }
  for (const path of ["/progress/", "/progress/a/b", "/progress/%E0%A4%A"]) {
    assert.equal(parseRoute(path).screen, "home", path);
  }
});

test("the exercise form knows which exercise, and which past workout it was opened from", () => {
  const exerciseId = "c_0193d2c4-7a10-7000-8000-000000000001";
  assert.deepEqual(parseRoute(`/workout/add/${NEW_EXERCISE}`), {
    screen: "exercise",
    id: "",
    exerciseId: NEW_EXERCISE,
  });
  assert.deepEqual(parseRoute(`/workout/add/${exerciseId}`), {
    screen: "exercise",
    id: "",
    exerciseId,
  });
  assert.deepEqual(parseRoute(`${editPath("a/b")}/add/${exerciseId}`), {
    screen: "edit-exercise",
    id: "a/b",
    exerciseId,
  });
  assert.deepEqual(parseRoute(`${routinePath("a/b")}/add/${exerciseId}`), {
    screen: "routine-exercise",
    id: "a/b",
    exerciseId,
  });
  assert.equal(parseRoute("/workout/add/%E0%A4%A").screen, "home");
});

test("every screen under a routine counts as changing one, and no other does", () => {
  for (const path of ["", "/add", "/add/new"]) {
    const route = parseRoute(routinePath("abc") + path);
    assert.equal(isRoutineScreen(route), true, path);
    assert.equal(isEditScreen(route), false, path);
  }
  for (const path of ["/", "/workout/add", "/history/abc/edit", "/routine", "/routine/"]) {
    assert.equal(isRoutineScreen(parseRoute(path)), false, path);
  }
});

test("every screen under a past workout's edit counts as editing, and no other does", () => {
  for (const path of ["", "/add", "/add/new"]) {
    assert.equal(isEditScreen(parseRoute(editPath("abc") + path)), true, path);
  }
  for (const path of ["/", "/workout", "/workout/add", "/workout/add/new", "/history/abc"]) {
    assert.equal(isEditScreen(parseRoute(path)), false, path);
  }
});

test("an unknown or malformed path is Home, not a crash", () => {
  for (const path of ["", "/nope", "/history/", "/history/a/b", "/summary/%E0%A4%A"]) {
    assert.equal(parseRoute(path).screen, "home", path);
  }
});

test("the link to send is the page chat apps can preview, with nothing after a #", () => {
  const id = "0193d2c4-7a10-7000-8000-000000000000";
  const url = shareUrl("https://tetsu.example.com", id);
  assert.equal(url, `https://tetsu.example.com/s/${id}`);
  assert.equal(new URL(url).hash, "");
});

test("a mangled share link is still a share link, so a stranger never lands on sign-in", () => {
  for (const path of ["/share", "/share/", "/share/a/b", "/share/%E0%A4%A"]) {
    assert.equal(parseRoute(path).screen, "share", path);
  }
  assert.equal(parseRoute("/shared/abc").screen, "home");
});
