import { db } from '../db.js'

export async function findByVatId(vatId: string) {
  return db.query(
    'SELECT * FROM suppliers WHERE vat_id = $1',
    [vatId],
  )
}

export async function listByCategory(category: string) {
  return db.query(
    'SELECT s.* FROM suppliers s JOIN supplier_categories c ON c.supplier_id = s.id WHERE c.name = $1',
    [category],
  )
}

export async function setContact(id: string, contact: string) {
  return db.query(
    'UPDATE suppliers SET contact = $1 WHERE id = $2',
    [contact, id],
  )
}

export async function addCertificate(id: string, title: string) {
  return db.query(
    'INSERT INTO certificates (supplier_id, title) VALUES ($1, $2)',
    [id, title],
  )
}

export async function block(id: string, reason: string) {
  return db.query(
    'UPDATE suppliers SET blocked_reason = $1 WHERE id = $2',
    [reason, id],
  )
}

export async function listByCountry(country: string) {
  return db.query(
    'SELECT * FROM suppliers WHERE country = $1',
    [country],
  )
}
