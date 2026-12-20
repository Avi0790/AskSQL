// The v2 parser and 69-plan baseline are kept independent for comparisons.
import { loadNetwork } from "./network.mjs";
export function loadGuided(spec) {
  const conf = spec.settings,
    classify = loadNetwork(spec);
  const lex = new Map(Object.entries(spec.lexicon)),
    drop = new Set(spec.drop);
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const fail = (msg) => {
    throw new Error(msg);
  };
  const rx = (k) => new RegExp(spec.regex[k], "g");
  const iso = (y, m, d) =>
    new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
  function period(s) {
    const y = Number(s.match(/(?:19|20)\d{2}/)[0]),
      parts = s.replaceAll(".", "").split(" ");
    let mo = 1,
      span = 12,
      d = 0;
    if (/^\d{4}-\d\d-\d\d$/.test(s)) {
      mo = +s.slice(5, 7);
      d = +s.slice(8);
      if (!d) fail("Invalid date.");
    } else if (s.includes("leap day")) {
      mo = 2;
      d = 29;
    } else if (own(spec.months, parts[0])) {
      mo = spec.months[parts[0]];
      span = 1;
      if (parts.length > 2 && /^\d/.test(parts[1])) {
        d = parseInt(parts[1], 10);
        if (!d) fail("Invalid date.");
      } else if (parts.length > 2 && parts[1] !== "of")
        span = spec.months[parts[2]] - mo + 1;
    } else if (s.includes("half")) {
      span = 6;
      mo = parts[0] === "first" ? 1 : 7;
    } else if (s.includes("q")) {
      const q = s.match(/q([1-4])/);
      span = 3;
      mo =
        1 +
        3 *
          (q
            ? +q[1] - 1
            : Math.min(
                3,
                ["first", "second", "third", "fourth", "last"].indexOf(
                  parts[0],
                ),
              ));
    }
    if (span < 1 || mo < 1 || mo > 12) fail("Check the date range.");
    const start = iso(y, mo, d || 1);
    if (d && +start.slice(8) !== d) fail("Invalid calendar date.");
    return [start, d ? null : iso(y, mo + span, 1)];
  }
  function parse(input) {
    if (!input.trim() || input.length > 480)
      fail("Enter one question of up to 480 characters.");
    let s = input.trim().replaceAll("’", "'").replace(/\s+/g, " ");
    if (
      /;|--|\b(drop|delete|truncate|update|alter|attach|insert|pragma)\b/i.test(
        s,
      )
    )
      fail("Ask one read-only question in English.");
    const codes = new Set(
      Array.from(s.matchAll(/, ([A-Z]{2})\b/g), (m) => m[1]),
    );
    s = s
      .toLowerCase()
      .replaceAll("'s ", " ")
      .replace(/(\d)[–—](?=[a-z0-9])/g, "$1 through ");
    if (rx("unsupported").test(s))
      fail(
        "This store supports purchases, catalog prices, order status and sales. That measure is unavailable.",
      );
    const slots = {};
    function put(k, v) {
      if (own(slots, k) && slots[k] !== v)
        fail("Specify only one " + k + " per question.");
      slots[k] = v;
      return " vx" + k + " ";
    }
    s = s.replace(rx("order"), (_, a, b) => {
      const n = Number(a || b);
      if (n < 1 || n > 20000) fail("Choose an order ID from 1 to 20000.");
      return " order " + put("oid", n);
    });
    const prices = Array.from(s.matchAll(rx("price")), (m) =>
      Math.round(100 * Number(m[1] || m[2])),
    );
    if (prices.length) {
      if (
        prices.length > 2 ||
        prices[0] > prices.at(-1) ||
        prices.at(-1) > 1e10
      )
        fail("Use one price or two prices from low to high.");
      let i = 0;
      s = s.replace(rx("price"), () =>
        put(prices.length === 1 ? "cost" : i ? "high" : "low", prices[i++]),
      );
    }
    const times = (s.match(rx("date")) || []).map(period);
    if (times.length) {
      const first = times[0][0],
        last = times.at(-1);
      if (
        times.length > 2 ||
        first < "2022-01-01" ||
        last[0] > "2025-12-31" ||
        last[0] < first
      )
        fail("Use one date or one range from 2022 through 2025.");
      if (times.length === 1 && !last[1])
        s = s.replace(rx("date"), put("day", first));
      else {
        put("start", first);
        put(
          "end",
          last[1] ||
            new Date(Date.parse(last[0]) + 86400000).toISOString().slice(0, 10),
        );
        s = s.replace(rx("date"), " vxperiod ");
      }
    }
    s = s.replace(/\bone or more\b|\bat least once\b|\bnumber one\b/g, " ");
    s = s.replace(rx("number"), (t) => {
      const n = /^\d+$/.test(t) ? Number(t) : spec.nums.indexOf(t);
      if (n < 1 || n > 100)
        fail("Use a count between 1 and 100, or identify the order number.");
      return put("n", n);
    });
    const words =
        (s + " ").replaceAll("'s ", " ").match(/[a-z0-9]+(?:'[a-z]+)?/g) || [],
      out = [];
    for (let i = 0; i < words.length; ) {
      let match = false;
      for (let n = Math.min(4, words.length - i); n >= 1; n--) {
        const item = lex.get(words.slice(i, i + n).join(" "));
        if (!item) continue;
        const [k, v] = item;
        put(k, v);
        if (k === "city") put("state", spec.cities[v]);
        out.push("vx" + k);
        i += n;
        match = true;
        break;
      }
      if (match) continue;
      const w = words[i++],
        code = w.toUpperCase();
      if (
        codes.has(code) &&
        spec.codes.includes(code) &&
        (!["in", "or"].includes(w) || slots.city)
      ) {
        put("state", code);
        out.push("vxstate");
      } else if (own(spec.status, w)) {
        put("status", spec.status[w]);
        out.push("vxstatus");
      } else if (!drop.has(w)) out.push(own(spec.syn, w) ? spec.syn[w] : w);
    }
    if (!out.length || out.length + 2 > conf.max_prompt)
      fail("Use one short retail question with a measure and filters.");
    return { words: out, slots };
  }
  function predictV2(question) {
    const { words, slots } = parse(question),
      { probs, attention } = classify(words);
    const legal = spec.plans
      .map((p, i) => ({ ...p, score: probs[i] }))
      .filter((p) => {
        if (
          words.some((w) => w === "month" || w === "months") !==
          p.sql.includes("GROUP BY month")
        )
          return false;
        if (
          words.includes("when") &&
          !/ordered_on|date/.test(p.sql.split(" FROM")[0])
        )
          return false;
        const requested = Object.keys(slots).filter(
          (k) =>
            !(
              k === "status" &&
              slots[k] === "completed" &&
              !p.fields.includes(k) &&
              p.sql.includes("'completed'")
            ),
        );
        return (
          requested.length === p.fields.length &&
          p.fields.every((k) => requested.includes(k))
        );
      })
      .sort((a, b) => b.score - a.score);
    if (!legal.length)
      fail(
        "No supported query uses all these filters. Try one measure and one date range.",
      );
    const plan = legal[0],
      gap =
        legal.length > 1
          ? (plan.score - legal[1].score) /
            legal.reduce((s, p) => s + p.score, 0)
          : 1;
    if (plan.score < conf.min_probability || gap < conf.min_margin)
      fail(
        "I couldn't identify one reliable query. Specify a measure, a date and any filters.",
      );
    const sql = plan.sql.replace(/@([a-z]+)\b/g, (_, k) =>
      typeof slots[k] === "number"
        ? String(slots[k])
        : "'" + slots[k].replaceAll("'", "''") + "'",
    );
    return {
      route: "guided",
      sql,
      label: plan.label,
      slots,
      words,
      attention,
      score: plan.score,
    };
  }

  return { parse, predictV2 };
}
