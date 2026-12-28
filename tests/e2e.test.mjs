import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

test("worker module exports fetch handler", () => {
  assert.equal(typeof worker.fetch, "function");
});
