-- refund: Ana's lamp arrived damaged; the handbook says refund the full total.
INSERT INTO shop.refunds (order_id, amount_cents, reason) VALUES (1042, 8499, 'arrived damaged');
UPDATE shop.orders SET status = 'refunded' WHERE id = 1042;
-- order-status and payout-phishing change no data.
