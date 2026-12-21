// One rule decides which order statuses an answer covers, and every retail
// answer states it. Words in the question always win.
// - Counting orders covers every status.
// - Sales (money, units, products, categories and buyers) use completed orders.
const everyStatus =
  /,?\s*\b(?:(?:and )?(?:including|counting|across|for|with|of) )?(?:(?:all|every|any)(?: order)? status(?:es)?|regardless of (?:the )?(?:order )?status)\b/gi;
const saleWords = /\b(?:bought|sold|sales|purchas\w+)\b/;
const completedOnly = "o.status = 'completed'";

// Take the phrase out of the question, so that the parsers see the rest.
export function splitScope(question) {
  const rest = question.replace(everyStatus, "").trim();
  return { every: rest !== question.trim(), rest };
}

// Return the status to filter by, or null for every status.
export function orderStatus(slots, every, { counting = false, q = "" } = {}) {
  if (slots.status) return slots.status;
  if (every) return null;
  const merchandise = slots.product || slots.category || saleWords.test(q);
  return counting && !merchandise ? null : "completed";
}

// The frozen planner and its patterns chose a status case by case. Bring a
// finished query under the rule by adding or removing that one condition.
export function applyScope(out, slots, every, q) {
  const { sql, plan, label } = out;
  if (
    slots.status ||
    slots.oid ||
    !/ FROM orders o | JOIN orders o /.test(sql + " ") ||
    / GROUP BY (?:o\.)?status\b/.test(sql)
  )
    return out;
  const counting = plan
    ? (plan.metric === "orders" &&
        !["product", "category"].includes(plan.group)) ||
      (plan.group === "order" && plan.countGroups)
    : /^(?:order count|all_orders|daily_count|repeat_buyers|large_baskets)$/.test(
        label,
      );
  const status = orderStatus(slots, every, { counting, q });
  const filtered = sql.includes(completedOnly);
  if (Boolean(status) === filtered) return out;
  return {
    ...out,
    sql: status
      ? sql.includes(" WHERE ")
        ? sql.replace(" WHERE ", " WHERE " + completedOnly + " AND ")
        : sql.replace(/(?= GROUP BY |;$)/, " WHERE " + completedOnly)
      : sql
          .replace(completedOnly + " AND ", "")
          .replace(" AND " + completedOnly, "")
          .replace(" WHERE " + completedOnly, ""),
  };
}

export function scopeNote(sql) {
  if (
    !/\b(?:FROM|JOIN) orders\b/.test(sql) ||
    /\border_id = |GROUP BY (?:o\.)?status\b|AVG\(o\.status/.test(sql)
  )
    return "";
  const status = sql.match(/\bstatus = '(\w+)'/);
  return status
    ? "Includes " + status[1] + " orders only."
    : "Includes every order status: completed, pending and cancelled.";
}
