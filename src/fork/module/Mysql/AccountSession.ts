import type { Connection } from 'mysql2/promise'

export async function configureAccountSession(connection: Connection) {
  // mysql2 query placeholders escape string values with backslashes.
  // Match that behavior on this dedicated connection and preserve the other SQL modes.
  await connection.query(`
    SET SESSION sql_mode = TRIM(BOTH ',' FROM REPLACE(
      CONCAT(',', @@SESSION.sql_mode, ','), ',NO_BACKSLASH_ESCAPES,', ','
    ))
  `)
}
