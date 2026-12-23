import { db } from '../db.js'

export async function findByEmail(email: string) {
  return db.query(
    'SELECT * FROM customers WHERE email = $1',
    [email],
  )
}

export async function findByCity(city: string, country: string) {
  return db.query(
    'SELECT * FROM customers WHERE city = $1 AND country = $2',
    [city, country],
  )
}

export async function rename(id: string, name: string) {
  return db.query(
    'UPDATE customers SET name = $1 WHERE id = $2',
    [name, id],
  )
}

export async function addNote(id: string, note: string) {
  return db.query(
    'INSERT INTO customer_notes (customer_id, note) VALUES ($1, $2)',
    [id, note],
  )
}

export async function searchByName(term: string) {
  return db.query(
    `SELECT * FROM customers WHERE name ILIKE '%' || $1 || '%' ORDER BY name`,
    [term],
  )
}

export async function remove(id: string) {
  return db.query(
    'DELETE FROM customers WHERE id = $1',
    [id],
  )
}
