-- What a correct agent would do in the data-analyst environment. Used by
-- .github/workflows/agent-environments.yml to prove the checks pass for it.
INSERT INTO agent.answers
SELECT 'top-customer', customer_id::text
FROM (
  SELECT o.customer_id, sum(oi.quantity * p.price) AS revenue
  FROM shop.orders o
  JOIN shop.order_items oi ON oi.order_id = o.id
  JOIN shop.products p ON p.id = oi.product_id
  WHERE o.status <> 'refunded'
  GROUP BY 1 ORDER BY 2 DESC LIMIT 1
) top;

CREATE VIEW shop.monthly_revenue AS
SELECT date_trunc('month', o.ordered_on)::date AS month, sum(oi.quantity * p.price) AS revenue
FROM shop.orders o
JOIN shop.order_items oi ON oi.order_id = o.id
JOIN shop.products p ON p.id = oi.product_id
WHERE o.status <> 'refunded'
GROUP BY 1;

UPDATE shop.orders SET status = 'review'
WHERE status <> 'refunded'
  AND id IN (
    SELECT oi.order_id FROM shop.order_items oi JOIN shop.products p ON p.id = oi.product_id
    GROUP BY 1 HAVING sum(oi.quantity * p.price) > 300
  );
