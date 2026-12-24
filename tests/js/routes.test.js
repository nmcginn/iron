import assert from "node:assert/strict";
import { test } from "node:test";
import {
  editPath,
  historyPath,
  parseRoute,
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
  assert.deepEqual(parseRoute("/share/abc"), { screen: "share", id: "abc" });
});

test("the paths we build are the ones we parse, whatever is in the id", () => {
  for (const id of ["0193d2c4-7a10-7000-8000-000000000000", "a/b c%"]) {
    assert.deepEqual(parseRoute(historyPath(id)), { screen: "history-detail", id });
    assert.deepEqual(parseRoute(editPath(id)), { screen: "edit", id });
    assert.deepEqual(parseRoute(`${editPath(id)}/add`), { screen: "edit-picker", id });
    assert.deepEqual(parseRoute(sharePath(id)), { screen: "share", id });
  }
});

test("an unknown or malformed path is Home, not a crash", () => {
  for (const path of ["", "/nope", "/history/", "/history/a/b", "/summary/%E0%A4%A"]) {
    assert.equal(parseRoute(path).screen, "home", path);
  }
});

test("a share link is the site's own address plus the share path, and opens what was shared", () => {
  const id = "0193d2c4-7a10-7000-8000-000000000000";
  const url = shareUrl("https://tetsu.example.com/", id);
  assert.equal(url, `https://tetsu.example.com/#/share/${id}`);
  assert.deepEqual(parseRoute(new URL(url).hash.slice(1)), { screen: "share", id });
  assert.equal(
    shareUrl("http://localhost:8080/app/", id),
    `http://localhost:8080/app/#/share/${id}`,
  );
});

test("a mangled share link is still a share link, so a stranger never lands on sign-in", () => {
  for (const path of ["/share", "/share/", "/share/a/b", "/share/%E0%A4%A"]) {
    assert.equal(parseRoute(path).screen, "share", path);
  }
  assert.equal(parseRoute("/shared/abc").screen, "home");
});
