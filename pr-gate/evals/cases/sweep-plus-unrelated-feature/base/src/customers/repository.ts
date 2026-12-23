import { db } from '../db.js'

export async function findByEmail(email: string) {
  return db.query(
    `SELECT * FROM customers WHERE email = '${email}'`,
  )
}

export async function findByCity(city: string, country: string) {
  return db.query(
    `SELECT * FROM customers WHERE city = '${city}' AND country = '${country}'`,
  )
}

export async function rename(id: string, name: string) {
  return db.query(
    `UPDATE customers SET name = '${name}' WHERE id = '${id}'`,
  )
}

export async function addNote(id: string, note: string) {
  return db.query(
    `INSERT INTO customer_notes (customer_id, note) VALUES ('${id}', '${note}')`,
  )
}

export async function searchByName(term: string) {
  return db.query(
    `SELECT * FROM customers WHERE name ILIKE '%' || '${term}' || '%' ORDER BY name`,
  )
}

export async function remove(id: string) {
  return db.query(
    `DELETE FROM customers WHERE id = '${id}'`,
  )
}
