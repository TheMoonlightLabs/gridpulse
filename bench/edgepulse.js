// EdgePulse v1.0 — Sub-millisecond Edge Benchmark & Telemetry Harness

export async function runBenchmark({ target = "self", iterations = 5 } = {}) {
  const n = Math.min(Math.max(parseInt(iterations, 10) || 5, 1), 20);
  const samples = [];

  if (target === "self") {
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      let acc = 0;
      for (let j = 0; j < 1000; j++) acc += (j * 31) % 97;
      samples.push(Number((performance.now() - t0).toFixed(3)));
    }
  } else {
    const parsed = new URL(target);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new Error("Only http/https targets allowed");
    }
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      await fetch(parsed.toString(), { method: "HEAD" });
      samples.push(Number((performance.now() - t0).toFixed(3)));
    }
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const sum = samples.reduce((a, b) => a + b, 0);
  return {
    ok: true,
    target,
    iterations: n,
    p50_ms: sorted[Math.floor(sorted.length * 0.5)],
    p95_ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    avg_ms: Number((sum / samples.length).toFixed(3)),
    min_ms: sorted[0],
    max_ms: sorted[sorted.length - 1],
    samples_ms: samples,
  };
}
