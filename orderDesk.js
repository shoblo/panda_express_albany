// Durable Object holding the order book. One instance ("main") per restaurant, with its own SQLite storage.
import { DurableObject } from 'cloudflare:workers';
import { OrderBook } from './lib/orders.js';

export class OrderDesk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = { exec: (q, ...p) => ctx.storage.sql.exec(q, ...p).toArray() };
    this.book = new OrderBook(sql);
  }
  create(order) { return this.book.create(order); }
  list(day, since) { return this.book.list(day, since); }
  setStatus(id, status) { return this.book.setStatus(id, status); }
  status(id, secret) { return this.book.status(id, secret); }
  summary(days) { return this.book.summary(days); }
}
