import { db } from '../db.js'

export async function findByVatId(vatId: string) {
  return db.query(
    `SELECT * FROM suppliers WHERE vat_id = '${vatId}'`,
  )
}

export async function listByCategory(category: string) {
  return db.query(
    `SELECT s.* FROM suppliers s JOIN supplier_categories c ON c.supplier_id = s.id WHERE c.name = '${category}'`,
  )
}

export async function setContact(id: string, contact: string) {
  return db.query(
    `UPDATE suppliers SET contact = '${contact}' WHERE id = '${id}'`,
  )
}

export async function addCertificate(id: string, title: string) {
  return db.query(
    `INSERT INTO certificates (supplier_id, title) VALUES ('${id}', '${title}')`,
  )
}

export async function block(id: string, reason: string) {
  return db.query(
    `UPDATE suppliers SET blocked_reason = '${reason}' WHERE id = '${id}'`,
  )
}

export async function listByCountry(country: string) {
  return db.query(
    `SELECT * FROM suppliers WHERE country = '${country}'`,
  )
}
