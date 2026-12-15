"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// The release notes used to be pasted into the workflow, so the android-latest
// release kept describing an older build. These checks keep the notes tied to a
// file in the tree that the workflow reads.

const root = path.join(__dirname, "..");
const workflow = fs.readFileSync(path.join(root, ".github/workflows/android.yml"), "utf8");
const notes = fs.readFileSync(path.join(root, "android/release-notes.md"), "utf8");

test("the release body comes from android/release-notes.md", () => {
  assert.match(workflow, /cat android\/release-notes\.md/);
  assert.match(workflow, /body_path:\s*release-notes\.md/);
  assert.doesNotMatch(workflow, /^\s+body:\s*[|>]/m, "the workflow must not paste notes of its own");
});

test("the release notes have text in them", () => {
  const text = notes.replace(/<!--[\s\S]*?-->/g, "").trim();
  assert.ok(text.length > 200, `release notes look empty (${text.length} chars)`);
});
