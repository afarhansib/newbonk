'use strict'

const fs = require('fs')
const path = require('path')
const { DatabaseSync } = require('node:sqlite')

const FEED = 100

function createChatStore (file, { legacyFile = '', log = () => {} } = {}) {
  if (!file) {
    const rows = []
    return {
      add (text, type) {
        rows.push({ id: rows.length + 1, at: new Date().toISOString(), type, text })
      },
      latest () { return rows.slice(-FEED) },
      before () { return [] }
    }
  }

  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS chat (
      id INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      type TEXT NOT NULL,
      text TEXT NOT NULL
    );
  `)
  const insert = db.prepare('INSERT INTO chat (at, type, text) VALUES (?, ?, ?)')
  const latestStmt = db.prepare('SELECT id, at, type, text FROM chat ORDER BY id DESC LIMIT ?')
  const beforeStmt = db.prepare('SELECT id, at, type, text FROM chat WHERE id < ? ORDER BY id DESC LIMIT ?')
  const countStmt = db.prepare('SELECT COUNT(*) AS n FROM chat')

  importLegacy()

  function importLegacy () {
    if (!legacyFile || !fs.existsSync(legacyFile)) return
    if (countStmt.get().n > 0) return
    let rows
    try {
      rows = JSON.parse(fs.readFileSync(legacyFile, 'utf8'))
    } catch (err) {
      log(`Chat history was not imported: ${err.message}`)
      return
    }
    if (!Array.isArray(rows) || !rows.length) return
    const write = db.prepare('INSERT INTO chat (at, type, text) VALUES (?, ?, ?)')
    db.exec('BEGIN')
    try {
      for (const row of rows) {
        if (!row || !row.text) continue
        write.run(String(row.at || new Date().toISOString()), String(row.type || 'chat'), String(row.text))
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      log(`Chat history was not imported: ${err.message}`)
      return
    }
    const imported = countStmt.get().n
    const parked = legacyFile + '.imported'
    try {
      fs.renameSync(legacyFile, parked)
    } catch { /* the sqlite copy is already complete */ }
    log(`Chat history: ${imported} lines moved into ${path.basename(file)}`)
  }

  function page (stmtRows) {
    return stmtRows.reverse()
  }

  return {
    add (text, type = 'chat') {
      const line = String(text || '')
      if (!line) return null
      const at = new Date().toISOString()
      const result = insert.run(at, String(type || 'chat'), line.slice(0, 800))
      return { id: Number(result.lastInsertRowid), at, type: String(type || 'chat'), text: line.slice(0, 800) }
    },
    latest (limit = FEED) {
      const n = Math.min(FEED, Math.max(1, Number(limit) || FEED))
      return page(latestStmt.all(n))
    },
    before (id, limit = FEED) {
      const n = Math.min(FEED, Math.max(1, Number(limit) || FEED))
      const beforeId = Number(id)
      if (!Number.isInteger(beforeId)) return []
      return page(beforeStmt.all(beforeId, n))
    }
  }
}

module.exports = { createChatStore, FEED }
