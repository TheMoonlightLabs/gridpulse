import test from "node:test";
import assert from "node:assert/strict";
import { runBenchmark } from "./edgepulse.js";

test("runBenchmark(self) returns valid p50/p95/avg telemetry", async () => {
  const res = await runBenchmark({ target: "self", iterations: 3 });
  assert.equal(res.ok, true);
  assert.equal(res.iterations, 3);
  assert.equal(res.samples_ms.length, 3);
  assert.ok(res.p50_ms >= 0);
  assert.ok(res.p95_ms >= res.p50_ms);
});
