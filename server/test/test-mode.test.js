// Test Mode in the extension: only the teacher's links open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testModeAllows, matchesTestModeLink } from "../../../extension/test-mode.js";

const OWN = "chrome-extension://abc123/";
const allows = (url, links) => testModeAllows(url, links, OWN);

test("a site entry allows that site and its subdomains only", () => {
  const links = ["desmos.com"];
  assert.ok(allows("https://www.desmos.com/calculator", links));
  assert.ok(allows("https://student.desmos.com/join", links));
  assert.ok(!allows("https://evil.com/?q=desmos.com", links));
  assert.ok(!allows("https://desmos.com.evil.com/", links));
  assert.ok(!allows("https://notdesmos.com/", links));
});

test("a page entry allows that page and below, not the rest of the site", () => {
  const links = ["https://docs.google.com/forms/d/abc"];
  assert.ok(allows("https://docs.google.com/forms/d/abc/viewform", links));
  assert.ok(allows("https://docs.google.com/forms/d/abc", links));
  assert.ok(!allows("https://docs.google.com/forms/d/abcdef", links));
  assert.ok(!allows("https://docs.google.com/document/d/xyz", links));
  assert.ok(matchesTestModeLink("https://www.youtube.com/watch?v=abc&t=5", "youtube.com/watch?v=abc"));
  assert.ok(!matchesTestModeLink("https://www.youtube.com/watch?v=other", "youtube.com/watch?v=abc"));
});

test("everything else is blocked: other sites, new tabs, Chrome pages, other extensions", () => {
  const links = ["desmos.com"];
  for (const url of ["https://google.com/", "chrome://newtab/", "chrome://settings", "chrome-extension://otherext/page.html", "file:///home/notes.txt", "https://chatgpt.com/"]) {
    assert.ok(!allows(url, links), url);
  }
});

test("sign-in pages and this extension's own pages stay open", () => {
  assert.ok(allows("https://accounts.google.com/v3/signin", []));
  assert.ok(allows("https://login.microsoftonline.com/common", []));
  assert.ok(allows(`${OWN}class-app.html`, []));
  assert.ok(allows("about:blank", []));
  assert.ok(!allows("https://mail.google.com/", []));
});
