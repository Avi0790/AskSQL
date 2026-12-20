// Forward pass for both PyTorch checkpoints. Runs without dependencies in Node or the browser.
export function loadNetwork(spec) {
  const conf = spec.settings;
  const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const weights = Object.fromEntries(
    Object.entries(spec.weights).map(([k, v]) => [
      k,
      new Float32Array(bytes(v).buffer),
    ]),
  );
  const width = conf.width,
    heads = conf.heads,
    dh = width / heads;
  function linear(x, k, dim) {
    const a = weights[k + ".weight"],
      b = weights[k + ".bias"],
      y = new Float32Array(dim);
    for (let i = 0; i < dim; i++) {
      let v = b ? b[i] : 0,
        offset = i * x.length;
      for (let j = 0; j < x.length; j++) v += a[offset + j] * x[j];
      y[i] = v;
    }
    return y;
  }
  function norm(x, k) {
    const a = weights[k + ".weight"],
      b = weights[k + ".bias"];
    let m = 0,
      s = 0;
    for (const v of x) m += v;
    m /= x.length;
    for (const v of x) s += (v - m) ** 2;
    const scale = 1 / Math.sqrt(s / x.length + 1e-5);
    return x.map((v, i) => (v - m) * scale * a[i] + b[i]);
  }
  function softmax(v) {
    let max = Math.max(...v),
      sum = 0;
    for (let i = 0; i < v.length; i++) sum += v[i] = Math.exp(v[i] - max);
    return v.map((x) => x / sum);
  }
  function gelu(x) {
    const a = Math.abs(x) / Math.SQRT2,
      t = 1 / (1 + 0.3275911 * a);
    const erf =
      1 -
      ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
        t +
        0.254829592) *
        t *
        Math.exp(-a * a);
    return 0.5 * x * (1 + Math.sign(x) * erf);
  }
  function classify(words) {
    const ids = [1, ...words.map((w) => spec.vocab["en:" + w] ?? 4), 2],
      n = ids.length;
    let state = ids.map((id, i) =>
      weights["embeddings.token.weight"]
        .slice(id * width, (id + 1) * width)
        .map(
          (v, j) => v + weights["embeddings.position.weight"][i * width + j],
        ),
    );
    const attention = [];
    for (let l = 0; l < conf.layers; l++) {
      const prefix = "blocks." + l + ".",
        k = prefix + "attention.";
      const normalized = state.map((x) => norm(x, prefix + "norm1"));
      const keys = normalized.map((x) => linear(x, k + "key", width)),
        vals = normalized.map((x) => linear(x, k + "value", width));
      state = state.map((x, i) => {
        const q = linear(normalized[i], k + "query", width),
          mix = new Float32Array(width);
        for (let h = 0; h < heads; h++) {
          const w = new Float32Array(i + 1),
            offset = h * dh;
          for (let j = 0; j <= i; j++) {
            let dot = 0;
            for (let d = offset; d < offset + dh; d++) dot += q[d] * keys[j][d];
            w[j] = dot / Math.sqrt(dh);
          }
          const p = softmax(w);
          if (i === n - 1 && l === conf.layers - 1)
            attention.push(Array.from(p));
          for (let j = 0; j <= i; j++)
            for (let d = offset; d < offset + dh; d++)
              mix[d] += p[j] * vals[j][d];
        }
        const update = linear(mix, k + "out", width),
          mid = x.map((v, j) => v + update[j]);
        const hidden = linear(
          norm(mid, prefix + "norm2"),
          prefix + "mlp.expand",
          conf.mlp_width,
        ).map(gelu);
        const delta = linear(hidden, prefix + "mlp.contract", width);
        return mid.map((v, j) => v + delta[j]);
      });
    }
    const sizes = spec.labels?.map((labels) => labels.length) ?? [
      spec.plans.length,
    ];
    const logits = linear(
      norm(state.at(-1), "final_norm"),
      "choose",
      sizes.reduce((n, v) => n + v, 0),
    );
    let position = 0;
    const distributions = sizes.map((n) => {
      const start = position;
      position += n;
      return Array.from(softmax(logits.slice(start, position)));
    });
    return { probs: distributions[0], heads: distributions, attention };
  }
  const cache = new Map();
  return (words) => {
    const key = words.join(" ");
    if (!cache.has(key)) {
      if (cache.size >= 256) cache.delete(cache.keys().next().value);
      cache.set(key, classify(words));
    }
    return cache.get(key);
  };
}
