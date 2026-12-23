import { db } from '../db.js'

export async function findByReference(reference: string) {
  return db.query(
    'SELECT * FROM orders WHERE reference = $1',
    [reference],
  )
}

export async function listByStatus(status: string) {
  return db.query(
    'SELECT * FROM orders WHERE status = $1 ORDER BY created_at DESC',
    [status],
  )
}

export async function assignCourier(id: string, courier: string) {
  return db.query(
    'UPDATE orders SET courier = $1 WHERE id = $2',
    [courier, id],
  )
}

export async function addComment(id: string, author: string, text: string) {
  return db.query(
    'INSERT INTO order_comments VALUES ($1, $2, $3)',
    [id, author, text],
  )
}

export async function cancel(id: string, reason: string) {
  return db.query(
    `UPDATE orders SET status = 'cancelled', reason = $1 WHERE id = $2`,
    [reason, id],
  )
}

export async function listForCustomer(customerId: string) {
  return db.query(
    'SELECT * FROM orders WHERE customer_id = $1',
    [customerId],
  )
}
