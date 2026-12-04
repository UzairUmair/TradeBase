import { describe, expect, jest, test } from '@jest/globals';
jest.mock('expo-sqlite', () => ({}));
const { DatabaseSync } = require('node:sqlite');
const { migrations } = require('@/database/migrations');
const { initializeDatabase, CURRENT_SCHEMA_VERSION } = require('@/database/client');

function connection() {
  const native = new DatabaseSync(':memory:');
  native.exec('PRAGMA foreign_keys=ON');
  return {
    native,
    execAsync: async sql => native.exec(sql),
    runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
    getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
    withTransactionAsync: async work => {
      native.exec('BEGIN');
      try { await work(); native.exec('COMMIT'); }
      catch (error) { native.exec('ROLLBACK'); throw error; }
    },
  };
}

describe('additive opening-balance schema upgrade', () => {
  test.each([0, 1, 2])('upgrades schema %i without inventing opening balances and is repeatable', async version => {
    const db = connection();
    try {
      db.native.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,applied_at TEXT NOT NULL)');
      for (const migration of migrations.filter(m => m.version <= version)) {
        db.native.exec(migration.sql);
        db.native.prepare('INSERT INTO schema_migrations VALUES (?,?,?)').run(migration.version, migration.name, 'before');
      }
      if (version) {
        for (const id of ['old-a', 'old-b']) db.native.prepare("INSERT INTO businesses (id,name,currency_code,created_at,updated_at) VALUES (?,?,'PKR','before','before')").run(id, id);
      }
      await initializeDatabase(db);
      expect(db.native.prepare('SELECT MAX(version) AS n FROM schema_migrations').get().n).toBe(CURRENT_SCHEMA_VERSION);
      expect(db.native.prepare('SELECT COUNT(*) AS n FROM opening_balances').get().n).toBe(0);
      expect(db.native.prepare('SELECT COUNT(*) AS n FROM journal_entries').get().n).toBe(0);
      expect(db.native.prepare('SELECT COUNT(*) AS n FROM opening_migration_reviews').get().n).toBe(version ? 2 : 0);
      const reviews = db.native.prepare('SELECT * FROM opening_migration_reviews ORDER BY business_id').all();
      await initializeDatabase(db);
      expect(db.native.prepare('SELECT * FROM opening_migration_reviews ORDER BY business_id').all()).toEqual(reviews);
      expect(db.native.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { db.native.close(); }
  });

  test('a failed upgrade rolls back all schema3 changes and can retry', async () => {
    const db = connection();
    try {
      db.native.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,applied_at TEXT NOT NULL)');
      for (const migration of migrations.filter(m => m.version < 3)) {
        db.native.exec(migration.sql);
        db.native.prepare('INSERT INTO schema_migrations VALUES (?,?,?)').run(migration.version, migration.name, 'before');
      }
      db.native.exec("CREATE TRIGGER fail_upgrade BEFORE INSERT ON schema_migrations WHEN NEW.version=3 BEGIN SELECT RAISE(ABORT,'forced upgrade failure'); END");
      await expect(initializeDatabase(db)).rejects.toThrow('forced upgrade failure');
      expect(db.native.prepare("SELECT name FROM sqlite_master WHERE name='opening_balances'").get()).toBeUndefined();
      expect(db.native.prepare('SELECT MAX(version) AS n FROM schema_migrations').get().n).toBe(2);
      db.native.exec('DROP TRIGGER fail_upgrade');
      await initializeDatabase(db);
      expect(db.native.prepare('SELECT MAX(version) AS n FROM schema_migrations').get().n).toBe(CURRENT_SCHEMA_VERSION);
    } finally { db.native.close(); }
  });
});
