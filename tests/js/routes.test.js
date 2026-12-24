import assert from "node:assert/strict";
import { test } from "node:test";
import { editPath, historyPath, parseRoute } from "../../web/js/core/routes.js";

test("every screen in PLAN has a route", () => {
  assert.deepEqual(parseRoute("/"), { screen: "home", id: "" });
  assert.deepEqual(parseRoute("/login"), { screen: "login", id: "" });
  assert.deepEqual(parseRoute("/workout"), { screen: "workout", id: "" });
  assert.deepEqual(parseRoute("/workout/add"), { screen: "picker", id: "" });
  assert.deepEqual(parseRoute("/summary/abc"), { screen: "summary", id: "abc" });
  assert.deepEqual(parseRoute("/history"), { screen: "history", id: "" });
  assert.deepEqual(parseRoute("/history/abc"), { screen: "history-detail", id: "abc" });
});

test("the paths we build are the ones we parse, whatever is in the id", () => {
  for (const id of ["0193d2c4-7a10-7000-8000-000000000000", "a/b c%"]) {
    assert.deepEqual(parseRoute(historyPath(id)), { screen: "history-detail", id });
    assert.deepEqual(parseRoute(editPath(id)), { screen: "edit", id });
    assert.deepEqual(parseRoute(`${editPath(id)}/add`), { screen: "edit-picker", id });
  }
});

test("an unknown or malformed path is Home, not a crash", () => {
  for (const path of ["", "/nope", "/history/", "/history/a/b", "/summary/%E0%A4%A"]) {
    assert.equal(parseRoute(path).screen, "home", path);
  }
});
