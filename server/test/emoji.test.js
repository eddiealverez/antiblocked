// The website and the extension each ship ab-emoji.js; they must stay identical.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emoji, EMOJI_NAMES } from "../../ab-emoji.js";

test("the extension's emoji file matches the website's", () => {
  const web = readFileSync(new URL("../../ab-emoji.js", import.meta.url), "utf8");
  const ext = readFileSync(new URL("../../../extension/ab-emoji.js", import.meta.url), "utf8");
  assert.equal(ext, web, "Copy web/ab-emoji.js to extension/ab-emoji.js");
});

test("every emoji draws, and unknown names draw nothing", () => {
  for (const name of EMOJI_NAMES) assert.match(emoji(name), /^<svg class="ab-emoji" viewBox="0 0 32 32" aria-hidden="true"/);
  assert.match(emoji("star", { label: "Kudos" }), /role="img" aria-label="Kudos"/);
  assert.equal(emoji("nope"), "");
});

test("no system emoji left in the site or the extension", () => {
  const files = [
    "app.js", "index.html", "engage/chat.js", "engage/class-tools.js", "dashboard.css", "landing.css",
    "../extension/class-app.js", "../extension/class-app.html", "../extension/popup.js", "../extension/popup.html",
    "../extension/blocked.html", "../extension/engage.js", "../extension/background.js"
  ];
  const pattern = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{23E9}-\u{23FA}]/u;
  for (const file of files) {
    const text = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    const hit = text.match(pattern);
    assert.equal(hit, null, `${file} still has ${hit?.[0]}`);
  }
});
