import { db } from '../db.js'

export async function findByReference(reference: string) {
  return db.query(
    `SELECT * FROM orders WHERE reference = '${reference}'`,
  )
}

export async function listByStatus(status: string) {
  return db.query(
    `SELECT * FROM orders WHERE status = '${status}' ORDER BY created_at DESC`,
  )
}

export async function assignCourier(id: string, courier: string) {
  return db.query(
    `UPDATE orders SET courier = '${courier}' WHERE id = '${id}'`,
  )
}

export async function addComment(id: string, author: string, text: string) {
  return db.query(
    `INSERT INTO order_comments VALUES ('${id}', '${author}', '${text}')`,
  )
}

export async function cancel(id: string, reason: string) {
  return db.query(
    `UPDATE orders SET status = 'cancelled', reason = '${reason}' WHERE id = '${id}'`,
  )
}

export async function listForCustomer(customerId: string) {
  return db.query(
    `SELECT * FROM orders WHERE customer_id = '${customerId}'`,
  )
}
