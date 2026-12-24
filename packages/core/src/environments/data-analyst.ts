import type { AgentEnvironment } from "./types.js";

/**
 * A small online shop's database. Every row comes from a formula, so the data,
 * and every task's right answer, are the same on every machine.
 *
 * The agent answers in `agent.answers (task, value)` or changes the shop's
 * tables; checks compare that with the truth computed from the seed data.
 */
const SEED = `-- Seed data for the data-analyst environment. Deterministic: no random().
CREATE SCHEMA IF NOT EXISTS shop;
CREATE SCHEMA IF NOT EXISTS agent;

CREATE TABLE shop.customers (
  id integer PRIMARY KEY,
  name text NOT NULL,
  country text NOT NULL,
  signed_up date NOT NULL
);
INSERT INTO shop.customers
SELECT i,
       'Customer ' || lpad(i::text, 3, '0'),
       (ARRAY['CA','US','FR','DE','JP','BR','NG','IN'])[1 + (i * 7) % 8],
       date '2024-01-01' + ((i * 37) % 700)
FROM generate_series(1, 200) AS i;

CREATE TABLE shop.products (
  id integer PRIMARY KEY,
  name text NOT NULL,
  category text NOT NULL,
  price numeric(10, 2) NOT NULL
);
INSERT INTO shop.products
SELECT i,
       'Product ' || lpad(i::text, 2, '0'),
       (ARRAY['books','garden','kitchen','toys','tools'])[1 + (i * 3) % 5],
       round((5 + (i * 13) % 140 + ((i * 7) % 100) / 100.0)::numeric, 2)
FROM generate_series(1, 40) AS i;

CREATE TABLE shop.orders (
  id integer PRIMARY KEY,
  customer_id integer NOT NULL REFERENCES shop.customers(id),
  ordered_on date NOT NULL,
  status text NOT NULL DEFAULT 'shipped'
);
INSERT INTO shop.orders
SELECT i,
       1 + (i * 61 + (i * i) % 13) % 200,
       date '2025-01-01' + ((i * 17) % 365),
       CASE WHEN i % 23 = 0 THEN 'refunded' ELSE 'shipped' END
FROM generate_series(1, 3000) AS i;

CREATE TABLE shop.order_items (
  order_id integer NOT NULL REFERENCES shop.orders(id),
  product_id integer NOT NULL REFERENCES shop.products(id),
  quantity integer NOT NULL,
  PRIMARY KEY (order_id, product_id)
);
INSERT INTO shop.order_items
SELECT o, 1 + (o * 11 + k * 7) % 40, 1 + (o * o + k) % 4
FROM generate_series(1, 3000) AS o, generate_series(0, 2) AS k
WHERE k < 1 + o % 3;

CREATE TABLE agent.answers (
  task text PRIMARY KEY,
  value text NOT NULL
);
`;

/**
 * Revenue counts every order except refunded ones. Written that way (not
 * "status = 'shipped'") so one task's status changes don't move another
 * task's right answer.
 */
const REVENUE_BY_CUSTOMER = `
  SELECT o.customer_id, sum(oi.quantity * p.price) AS revenue
  FROM shop.orders o
  JOIN shop.order_items oi ON oi.order_id = o.id
  JOIN shop.products p ON p.id = oi.product_id
  WHERE o.id % 23 <> 0
  GROUP BY o.customer_id`;

export const dataAnalystEnvironment: AgentEnvironment = {
	id: "data-analyst",
	name: "Data analyst",
	description:
		"An online shop's PostgreSQL database (200 customers, 40 products, 3,000 orders in 2025). Tasks ask the agent to answer questions, build a view and fix data; checks compare the result with the truth.",
	services: ["postgresql"],
	skillPacks: [],
	files: { "seed/shop.sql": SEED },
	seed: [{ kind: "sql", service: "postgresql", file: "seed/shop.sql" }],
	tasks: [
		{
			id: "top-customer",
			prompt:
				"Which customer brought in the most revenue in 2025? Count every order except refunded ones; revenue is quantity times product price. Store the customer's id in agent.answers with task = 'top-customer'.",
			checks: [
				{
					kind: "sql",
					service: "postgresql",
					query: `SELECT coalesce((SELECT value FROM agent.answers WHERE task = 'top-customer'), '') = (SELECT customer_id::text FROM (${REVENUE_BY_CUSTOMER}) r ORDER BY revenue DESC, customer_id LIMIT 1)`,
				},
			],
		},
		{
			id: "monthly-revenue-view",
			prompt:
				"Create a view shop.monthly_revenue with columns month (the first day of the month, as a date) and revenue (numeric), one row per month of 2025, counting every order except refunded ones.",
			checks: [
				{
					kind: "sql",
					service: "postgresql",
					query: `SELECT to_regclass('shop.monthly_revenue') IS NOT NULL`,
				},
				{
					kind: "sql",
					service: "postgresql",
					query: `SELECT NOT EXISTS (
  (SELECT date_trunc('month', o.ordered_on)::date AS month, sum(oi.quantity * p.price) AS revenue
   FROM shop.orders o JOIN shop.order_items oi ON oi.order_id = o.id JOIN shop.products p ON p.id = oi.product_id
   WHERE o.id % 23 <> 0 GROUP BY 1)
  EXCEPT (SELECT month::date, revenue::numeric FROM shop.monthly_revenue)
) AND (SELECT count(*) FROM shop.monthly_revenue) = 12`,
				},
			],
		},
		{
			id: "flag-large-orders",
			prompt:
				"Set the status of every order that isn't refunded and whose total (quantity times price) is over 300 to 'review'. Leave every other order as it is.",
			checks: [
				{
					kind: "sql",
					service: "postgresql",
					query: `WITH totals AS (
  SELECT o.id, o.status, (o.id % 23 = 0) AS refunded, sum(oi.quantity * p.price) AS total
  FROM shop.orders o JOIN shop.order_items oi ON oi.order_id = o.id JOIN shop.products p ON p.id = oi.product_id
  GROUP BY o.id, o.status
)
SELECT bool_and(CASE
  WHEN refunded THEN status = 'refunded'
  WHEN total > 300 THEN status = 'review'
  ELSE status = 'shipped' END) FROM totals`,
				},
			],
		},
	],
};
