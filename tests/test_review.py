"""Independent arithmetic over raw records for the reviewer's examples."""

from collections import Counter
from contextlib import closing

from asksql.data.database import read_only
from asksql.review import DB, alternate, batch

QUESTIONS = [
    "How many new customers in 2024?",
    "Best selling product in each category",
    "How many customers in Texas who bought more than 5 items?",
    "Which product sells the most?",
    "cheapest product",
    "orders over $500",
    "Which customers in Texas bought more than five items in 2024?",
    "How many orders over $500?",
    "Which product sold best in March 2025?",
    "What is the best selling product in each category by revenue?",
]


def expected(db):
    products = {
        i: (name, cat, price) for i, name, cat, price in db.execute("SELECT * FROM products")
    }
    texans = {
        i: name for i, name, _city, state in db.execute("SELECT * FROM customers") if state == "TX"
    }
    orders = {
        i: (customer, day)
        for i, customer, day, status in db.execute("SELECT * FROM orders")
        if status == "completed"
    }
    first = {}
    for customer, day in orders.values():
        first[customer] = min(day, first.get(customer, day))
    # Counting orders covers every status. Sales figures use completed orders.
    placed = {
        i: (day, status) for i, _customer, day, status in db.execute("SELECT * FROM orders")
    }
    totals, units, texas, tx24, march, revenue = (Counter() for _ in range(6))
    for oid, pid, qty, price in db.execute("SELECT * FROM order_items"):
        totals[oid] += qty * price
        if oid not in orders:
            continue
        customer, day = orders[oid]
        units[pid] += qty
        revenue[pid] += qty * price
        if day.startswith("2025-03"):
            march[pid] += qty
        if customer in texans:
            texas[customer] += qty
            if day.startswith("2024"):
                tx24[customer] += qty

    def winner(counts, category=None):
        eligible = (i for i in counts if category is None or products[i][1] == category)
        i = min(eligible, key=lambda i: (-counts[i], products[i][0]))
        return products[i][0], counts[i]

    categories = sorted({v[1] for v in products.values()})
    cheap = min(products.values(), key=lambda item: (item[2], item[0]))
    large = sorted(
        ((i, *placed[i], c / 100) for i, c in totals.items() if c > 50000),
        key=lambda row: (-row[3], row[0]),
    )
    by_revenue = []
    for cat in categories:
        name, value = winner(revenue, cat)
        by_revenue.append((cat, name, value / 100))
    return [
        [(sum(d.startswith("2024") for d in first.values()),)],
        [(cat, *winner(units, cat)) for cat in categories],
        [(sum(n > 5 for n in texas.values()),)],
        [winner(units)],
        [(cheap[0], cheap[2] / 100)],
        large,
        sorted((i, texans[i], n) for i, n in tx24.items() if n > 5),
        [(len(large),)],
        [winner(march)],
        by_revenue,
    ]


def test_review_examples_against_raw_records(tmp_path):
    other = tmp_path / "other.db"
    alternate(other)
    queries = batch(QUESTIONS)
    for source in (DB, other):
        with closing(read_only(source)) as db:
            for prompt, query, reference in zip(QUESTIONS, queries, expected(db), strict=True):
                assert query["sql"], (prompt, query)
                assert list(map(tuple, db.execute(query["sql"]))) == reference, prompt


def test_no_partial_plans():
    prompts = [
        "Show the top 5 Texas customers who bought more than 5 items",
        "How many customers in Texas bought more than 5 items per order?",
        "What was total sales in Texas for customers who bought more than 5 items?",
        "Sales in Texas excluding Weekend promotions",
        "Show revenue by category and by month",
        "How many new customers in 2024 who placed more than 3 orders?",
        "Orders over $500 with more than 5 items",
        "Best selling product in each category and each state",
        "Revenue from Texas on weekends",
        "Revenue by month for customers who signed up in 2023",
        "How many customers in Texas bought more than 5 items each year?",
        "How many orders over $500 not including Texas?",
        "What is the cheapest product and most expensive product?",
        "Revenue from Texas minus returns",
        "How much revenue in 2024 compared to 2025?",
        "Show sales by product where quantity over 5",
        "Average order value by state in 2024",
        "Top 3 products per city",
        "How many customers have a new account registration in 2024?",
        "How many customers in Texas and Indiana bought over 5 items?",
    ]
    for prompt, query in zip(prompts, batch(prompts), strict=True):
        assert not query["sql"] and query["reason"], (prompt, query)


def test_blind_intake_and_scoring(tmp_path):
    """Synthetic fixtures exercise the workflow and never enter published results."""
    import json

    import pytest

    from asksql.human import prepare, score

    path = tmp_path / "sample.json"
    items = [
        {
            "question": QUESTIONS[0],
            "intent": "First purchase in the store history",
            "reference": "Ignored",
        },
        {"question": "How many orders over $500?", "intent": "Whole order totals"},
        {"question": "Find inventory for each shelf.", "intent": "Retail store has no shelf data"},
    ]
    path.write_text(json.dumps({"version": 1, "questions": items}))
    with pytest.raises(ValueError, match="Duplicate"):
        prepare([path, path])
    prepared = prepare([path])
    assert all(c["reference"] == "" for c in prepared["cases"])
    with pytest.raises(ValueError, match="reference"):
        score(prepared)
    prepared["cases"][0]["reference"] = (
        "SELECT COUNT(*) FROM (SELECT customer_id FROM orders WHERE status='completed' GROUP BY customer_id HAVING substr(min(ordered_on),1,4)='2024')"
    )
    prepared["cases"][1]["reference"] = (
        "SELECT COUNT(*) FROM orders WHERE (SELECT SUM(quantity*unit_price_cents) FROM order_items WHERE order_items.order_id=orders.order_id)>50000"
    )
    prepared["cases"][2]["reference"] = "DECLINE"
    result = score(prepared)
    assert result["totals"]["correct"] == 2
    assert result["totals"]["declined_correctly"] == 1
    assert "inventory" not in str(result)


def test_sales_meanings_across_years():
    """Rebuild each sales figure from raw line prices, independent of the SQL planner."""
    years = ["2022", "2023", "2024", "2025"]
    prompts = [f"MOST SALE IN {year}" for year in years]
    menus = batch(prompts)
    assert all(not answer["sql"] and len(answer["choices"]) == 6 for answer in menus)
    variants = [
        "most sales 2025",
        "Most Sale in 2025?",
        "What were the highest sales in 2025?",
        "What was the largest order in 2025?",
        "Which order had the most sales in 2025?",
        "highest single sale in 2025",
        "Most sale in 2025 by product",
        "Most sales in 2025 excluding Texas",
        "Most sale in 2026",
        "Most sales in 2025 and 2024",
    ]
    answers = batch([q for menu in menus for q in menu["choices"]] + variants)
    with closing(read_only(DB)) as db:
        products = {i: name for i, name, *_ in db.execute("SELECT * FROM products")}
        customers = {i: st for i, _, _, st in db.execute("SELECT * FROM customers")}
        paid = {
            oid: (date, customers[cid])
            for oid, cid, date, status in db.execute("SELECT * FROM orders")
            if status == "completed"
        }
        data = {year: [Counter() for _ in range(5)] for year in years}
        for oid, pid, qty, price in db.execute("SELECT * FROM order_items"):
            if oid not in paid:
                continue
            day, state = paid[oid]
            order, product, month, units, states = data[day[:4]]
            cents = price * qty
            order[oid] += cents
            product[products[pid]] += cents
            month[day[:7]] += cents
            units[products[pid]] += qty
            states[state] += cents
        for i, year in enumerate(years):
            expected = []
            for j, counts in enumerate(data[year]):
                winner = min(counts, key=lambda k: (-counts[k], k))
                expected.append((winner, counts[winner] if j == 3 else counts[winner] / 100))
            expected.append((sum(data[year][0].values()) / 100,))
            actual = [tuple(db.execute(a["sql"]).fetchone()) for a in answers[i * 6 : i * 6 + 6]]
            assert actual == expected, year
        checks = answers[-len(variants) :]
        assert all(a["choices"] == menus[-1]["choices"] for a in checks[:3])
        assert all(tuple(db.execute(a["sql"]).fetchone()) == expected[0] for a in checks[3:6])
        assert tuple(db.execute(checks[6]["sql"]).fetchone()) == expected[1]
        assert all(not a["sql"] and not a.get("choices") for a in checks[7:])
