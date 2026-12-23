// Baza SQLite w przeglądarce (sql.js) – ten sam format pliku co program na Windows
// (logic/database.py, wersja schematu 4). Kwoty w groszach.

import { Categorizer, matchText, normalize } from "./categorizer.js";

export const SCHEMA_VERSION = 4;
export const UNCATEGORIZED = -1;

/** Rodzaje składników majątku – te same klucze co w programie na komputerze. */
export const ASSET_KINDS = {
  account: "Konto bankowe", savings: "Oszczędności / lokata", investment: "Inwestycje",
  property: "Nieruchomość", vehicle: "Pojazd", other: "Inne",
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    is_income INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS rules (
    id INTEGER PRIMARY KEY,
    keyword TEXT NOT NULL UNIQUE,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    description TEXT NOT NULL,
    amount INTEGER NOT NULL,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    source TEXT NOT NULL DEFAULT '',
    hash TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
CREATE TABLE IF NOT EXISTS budgets (
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    month TEXT NOT NULL,
    limit_amount INTEGER NOT NULL,
    PRIMARY KEY (category_id, month)
);
CREATE TABLE IF NOT EXISTS bank_profiles (
    name TEXT PRIMARY KEY,
    data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transaction_splits (
    id INTEGER PRIMARY KEY,
    transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    amount INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_splits_tx ON transaction_splits(transaction_id);
CREATE TABLE IF NOT EXISTS recurring_hidden (
    key TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS recurring_manual (
    keyword TEXT PRIMARY KEY
);
-- Konta, kredyty, cele (wersja 1.5.0 / komputer 1.7.0) – bez zmiany numeru schematu.
CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'account',
    balance INTEGER NOT NULL DEFAULT 0,
    updated TEXT NOT NULL DEFAULT '',
    track INTEGER NOT NULL DEFAULT 0,
    keyword TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS loans (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    payment INTEGER NOT NULL DEFAULT 0,
    rate_bp INTEGER NOT NULL DEFAULT 0,
    end_date TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS planned_payments (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    due_date TEXT NOT NULL,
    repeat_months INTEGER NOT NULL DEFAULT 1,
    remind_days INTEGER NOT NULL DEFAULT 1,
    keyword TEXT NOT NULL DEFAULT '',
    end_date TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS planned_paid (
    payment_id INTEGER NOT NULL REFERENCES planned_payments(id) ON DELETE CASCADE,
    due_date TEXT NOT NULL,
    paid_on TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (payment_id, due_date)
);
CREATE TABLE IF NOT EXISTS shared_expenses (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    description TEXT NOT NULL,
    amount INTEGER NOT NULL,
    paid_by TEXT NOT NULL DEFAULT 'me',
    my_share INTEGER NOT NULL DEFAULT 50,
    transaction_id INTEGER UNIQUE REFERENCES transactions(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS shared_settlements (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    amount INTEGER NOT NULL,
    paid_by TEXT NOT NULL DEFAULT 'partner',
    note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS shared_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS goals (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    target INTEGER NOT NULL DEFAULT 0,
    saved INTEGER NOT NULL DEFAULT 0,
    deadline TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS meters (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'electricity',
    unit TEXT NOT NULL DEFAULT 'kWh',
    price_x10000 INTEGER NOT NULL DEFAULT 0,
    fixed_monthly INTEGER NOT NULL DEFAULT 0,
    keyword TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS meter_readings (
    id INTEGER PRIMARY KEY,
    meter_id INTEGER NOT NULL REFERENCES meters(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    value_milli INTEGER NOT NULL,
    UNIQUE (meter_id, date)
);
CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'car',
    plate TEXT NOT NULL DEFAULT '',
    odometer INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS vehicle_costs (
    id INTEGER PRIMARY KEY,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'fuel',
    amount INTEGER NOT NULL,
    odometer INTEGER,
    liters_x100 INTEGER,
    note TEXT NOT NULL DEFAULT '',
    transaction_id INTEGER UNIQUE REFERENCES transactions(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS vehicle_deadlines (
    id INTEGER PRIMARY KEY,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    due_date TEXT NOT NULL DEFAULT '',
    due_km INTEGER,
    repeat_months INTEGER NOT NULL DEFAULT 0,
    repeat_km INTEGER NOT NULL DEFAULT 0,
    amount INTEGER NOT NULL DEFAULT 0,
    planned_id INTEGER
);
CREATE TABLE IF NOT EXISTS contracts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'internet',
    provider TEXT NOT NULL DEFAULT '',
    start_date TEXT NOT NULL DEFAULT '',
    end_date TEXT NOT NULL DEFAULT '',
    notice_months INTEGER NOT NULL DEFAULT 1,
    renew_months INTEGER NOT NULL DEFAULT 0,
    amount INTEGER NOT NULL DEFAULT 0,
    document TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    planned_id INTEGER
);
-- Pozycje do sum: transakcje niepodzielone oraz części transakcji podzielonych.
CREATE VIEW IF NOT EXISTS entries AS
    SELECT t.id AS tx_id, t.date, t.amount, t.category_id
    FROM transactions t
    WHERE NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id)
    UNION ALL
    SELECT s.transaction_id, t.date, s.amount, s.category_id
    FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id;
`;

const DEFAULT_CATEGORIES = [
  ["Spożywcze", "expense"], ["Transport", "expense"], ["Mieszkanie", "expense"],
  ["Rachunki", "expense"], ["Rozrywka", "expense"], ["Zdrowie", "expense"],
  ["Restauracje", "expense"], ["Zakupy", "expense"], ["Gotówka", "expense"],
  ["Inne", "expense"],
  ["Wynagrodzenie", "income"], ["Inne przychody", "income"],
  ["Oszczędności i przelewy własne", "transfer"],
];

const DEFAULT_RULES = {
  "Spożywcze": ["BIEDRONKA", "LIDL", "ZABKA", "KAUFLAND", "CARREFOUR", "AUCHAN",
    "NETTO", "DINO", "STOKROTKA", "FRISCO", "SPAR", "PIEKARNIA", "LEWIATAN",
    "POLOMARKET", "INTERMARCHE"],
  "Transport": ["ORLEN", "ORLENPAY", "BP", "SHELL", "CIRCLE K", "MOYA", "AMIC",
    "JAKDOJADE", "MPK", "URBANCARD", "SKYCASH", "PARKING", "PKP",
    "INTERCITY", "KOLEJE", "UBER", "BOLT", "FREENOW", "AUTOSTRADA"],
  "Restauracje": ["MCDONALDS", "KFC", "BURGER KING", "PYSZNE", "GLOVO", "WOLT",
    "UBER EATS", "STARBUCKS", "COSTA COFFEE", "RESTAURANT", "RESTAURACJA",
    "PIZZERIA", "KAWIARNIA"],
  "Rozrywka": ["NETFLIX", "SPOTIFY", "HBO", "DISNEY", "STORYTEL", "CINEMA CITY",
    "HELIOS", "MULTIKINO", "STEAM", "TOTALIZATOR", "LOTTO", "MULTISPORT",
    "EMULTISPORT", "GOOGLE PLAY"],
  "Zdrowie": ["APTEKA", "LUXMED", "MEDICOVER", "ENEL-MED", "DOZ", "DR MAX"],
  "Zakupy": ["ALLEGRO", "ROSSMANN", "HEBE", "ZALANDO", "IKEA", "CASTORAMA",
    "LEROY MERLIN", "BRICOMARCHE", "OBI", "MEDIA EXPERT", "MEDIA MARKT",
    "RTV EURO AGD", "DECATHLON", "AMAZON", "ACTION", "PEPCO", "TEMU", "SHEIN"],
  "Mieszkanie": ["CZYNSZ", "WSPOLNOTA", "SPOLDZIELNIA"],
  "Rachunki": ["TAURON", "PGNIG", "PGE", "ENEA", "FORTUM", "ORANGE", "T-MOBILE",
    "PLAY", "P4 SP", "VECTRA", "UPC", "NETIA", "WODOCIAGI", "MPWIK"],
  "Gotówka": ["WYPLATA Z BANKOMATU", "WPLATOMACIE", "WPLATA GOTOWKOWA"],
  "Wynagrodzenie": ["WYNAGRODZENIE", "PENSJA"],
  "Oszczędności i przelewy własne": ["ZAOKRAGLENIE PRZEKAZANE", "CASAVER",
    "RACHUNKU OSZCZEDNOSCIOWEGO", "RACHUNEK OSZCZEDNOSCIOWY", "PRZELEW WLASNY"],
};

function profile(fields) {
  return {
    name: "", separator: ";", encoding: "utf-8-sig", skip_rows: 0, date_format: "auto",
    decimal_comma: true, invert_sign: false, date_col: 0, desc_cols: [1], amount_col: 2,
    income_desc_cols: [], date_fallback_col: -1, fallback_after_days: 0, ...fields,
  };
}

export const DEFAULT_PROFILES = [
  profile({ name: "Przykładowy wyciąg", amount_col: 4 }),
  // Eksport historii z CA24, 101 kolumn.
  profile({
    name: "Credit Agricole", encoding: "cp1250", skip_rows: 1,
    date_col: 69, date_fallback_col: 70, fallback_after_days: 14,
    desc_cols: [10, 17, 23, 85], income_desc_cols: [5, 17, 23, 85], amount_col: 81,
  }),
];

// Profile tylko dla wersji na telefon (nie są zapisywane w bazie, bo program na
// komputer nie zna ustawień "auto").
export const MOBILE_PROFILES = [
  // PKO BP (iPKO → Historia → Pobierz CSV): Data operacji, Data waluty, Typ transakcji,
  // Kwota, Waluta, Saldo po transakcji, Opis transakcji (+ kilka kolumn bez nazwy).
  profile({
    name: "PKO BP", separator: "auto", encoding: "auto", skip_rows: 1, decimal_comma: "auto",
    date_col: 0, date_fallback_col: 1, desc_cols: [6, 7, 8, 9, 10, 11, 2], amount_col: 3,
    desc_clean: "pko",
  }),
];

const IN_SPAN = "t.date BETWEEN ? AND ?";
const HAS_SPLITS = "EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id)";
const EXPENSE_ROW = "((c.id IS NOT NULL AND c.is_income = 0) OR (c.id IS NULL AND t.amount < 0))";
const INCOME_ROW = "((c.id IS NOT NULL AND c.is_income = 1) OR (c.id IS NULL AND t.amount > 0))";
const NOT_TRANSFER = "COALESCE(c.is_transfer, 0) = 0";

export class UserError extends Error {}

export class Repository {
  /** SQL: moduł sql.js; bytes: zawartość pliku bazy albo undefined (nowa baza). */
  constructor(SQL, bytes) {
    if (bytes && !Repository.looksLikeSqlite(bytes)) {
      throw new UserError("To nie jest plik bazy programu Budżet domowy (oczekiwano pliku .db).");
    }
    this.db = new SQL.Database(bytes);
    this.db.exec("PRAGMA foreign_keys = ON");
    const tables = this.all("SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name);
    if (bytes && tables.length && !tables.includes("transactions")) {
      this.db.close();
      throw new UserError("Ten plik SQLite nie pochodzi z programu Budżet domowy.");
    }
    this.db.exec(SCHEMA);
    this.newerVersion = this.schemaVersion() > SCHEMA_VERSION;
    this.migrate();
  }

  static looksLikeSqlite(bytes) {
    const head = new TextDecoder().decode(bytes.slice(0, 15));
    return head === "SQLite format 3";
  }

  close() { this.db.close(); }

  /** Zawartość pliku bazy do zapisu. */
  export() {
    const bytes = this.db.export();
    this.db.exec("PRAGMA foreign_keys = ON"); // export() zeruje ustawienia połączenia
    return bytes;
  }

  // ---------------------------------------------------------------- helpers
  all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  }

  one(sql, params = []) { return this.all(sql, params)[0] ?? null; }

  value(sql, params = []) {
    const row = this.db.exec(sql, params)[0];
    return row ? row.values[0][0] : null;
  }

  run(sql, params = []) {
    this.db.run(sql, params);
    return this.db.getRowsModified();
  }

  transaction(fn) {
    this.db.exec("BEGIN");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (exc) {
      this.db.exec("ROLLBACK");
      throw exc;
    }
  }

  schemaVersion() { return this.value("PRAGMA user_version"); }

  migrate() {
    // Kolumny dodane bez zmiany numeru schematu (1.12.0 / komputer 1.14.0).
    const assetColumns = this.all("PRAGMA table_info(assets)").map((r) => r.name);
    if (!assetColumns.includes("track")) this.run("ALTER TABLE assets ADD COLUMN track INTEGER NOT NULL DEFAULT 0");
    if (!assetColumns.includes("keyword")) this.run("ALTER TABLE assets ADD COLUMN keyword TEXT NOT NULL DEFAULT ''");
    if (this.schemaVersion() >= SCHEMA_VERSION) return;
    const columns = this.all("PRAGMA table_info(categories)").map((r) => r.name);
    const txColumns = this.all("PRAGMA table_info(transactions)").map((r) => r.name);
    this.transaction(() => {
      if (!columns.includes("is_transfer")) {
        this.run("ALTER TABLE categories ADD COLUMN is_transfer INTEGER NOT NULL DEFAULT 0");
      }
      if (!txColumns.includes("note")) {
        this.run("ALTER TABLE transactions ADD COLUMN note TEXT NOT NULL DEFAULT ''");
      }
      for (const [name, kind] of DEFAULT_CATEGORIES) {
        this.run("INSERT OR IGNORE INTO categories(name, is_income, is_transfer) VALUES (?, ?, ?)",
          [name, kind === "income" ? 1 : 0, kind === "transfer" ? 1 : 0]);
      }
      const ids = Object.fromEntries(this.all("SELECT id, name FROM categories").map((r) => [r.name, r.id]));
      for (const [category, keywords] of Object.entries(DEFAULT_RULES)) {
        if (!(category in ids)) continue;
        for (const keyword of keywords) {
          this.run("INSERT OR IGNORE INTO rules(keyword, category_id) VALUES (?, ?)",
            [normalize(keyword), ids[category]]);
        }
      }
      for (const p of DEFAULT_PROFILES) {
        this.run("INSERT OR REPLACE INTO bank_profiles(name, data) VALUES (?, ?)", [p.name, JSON.stringify(p)]);
      }
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  }

  // ------------------------------------------------------------- categories
  listCategories() {
    return this.all(`SELECT id, name, is_income, is_transfer FROM categories
                     ORDER BY is_transfer, is_income, name COLLATE NOCASE`)
      .map((r) => ({ id: r.id, name: r.name, is_income: !!r.is_income, is_transfer: !!r.is_transfer }));
  }

  addCategory(name, kind = "expense") {
    name = name.trim();
    if (!name) throw new UserError("Nazwa kategorii nie może być pusta.");
    try {
      this.run("INSERT INTO categories(name, is_income, is_transfer) VALUES (?, ?, ?)",
        [name, kind === "income" ? 1 : 0, kind === "transfer" ? 1 : 0]);
    } catch {
      throw new UserError(`Kategoria „${name}” już istnieje.`);
    }
    return this.value("SELECT last_insert_rowid()");
  }

  // ------------------------------------------------------------------ rules
  listRules() {
    return this.all(`SELECT r.id, r.keyword, r.category_id, c.name AS category_name
                     FROM rules r JOIN categories c ON c.id = r.category_id ORDER BY r.keyword`);
  }

  addRule(keyword, categoryId) {
    keyword = normalize(keyword);
    if (!keyword) throw new UserError("Słowo kluczowe nie może być puste.");
    this.run(`INSERT INTO rules(keyword, category_id) VALUES (?, ?)
              ON CONFLICT(keyword) DO UPDATE SET category_id = excluded.category_id`, [keyword, categoryId]);
  }

  deleteRule(ruleId) { this.run("DELETE FROM rules WHERE id = ?", [ruleId]); }

  categorizer() { return new Categorizer(this.listRules()); }

  // ----------------------------------------------------------- transactions
  insertTransactions(rows, categorizer, source = "") {
    const report = { added: 0, duplicates: 0, uncategorized: 0 };
    this.transaction(() => {
      for (const row of rows) {
        const categoryId = categorizer.categorize(row.description);
        const changed = this.run(
          `INSERT OR IGNORE INTO transactions (date, description, amount, category_id, source, hash)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [row.date, row.description, row.amount, categoryId, source, row.hash]);
        if (changed === 1) {
          report.added += 1;
          if (categoryId === null) report.uncategorized += 1;
        } else {
          report.duplicates += 1;
        }
      }
    });
    return report;
  }

  /** Transakcje z zakresu dat; category: null = wszystkie, UNCATEGORIZED = bez kategorii. */
  listTransactions(start, end, { search = "", category = null } = {}) {
    let sql = `SELECT t.id, t.date, t.description, t.amount, t.category_id, t.source, t.note,
                      c.name AS category_name, COALESCE(c.is_transfer, 0) AS is_transfer,
                      COALESCE(c.is_income, 0) AS is_income
               FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
               WHERE ${IN_SPAN}`;
    const params = [start, end];
    if (category === UNCATEGORIZED) {
      sql += ` AND ((t.category_id IS NULL AND NOT ${HAS_SPLITS})
               OR EXISTS (SELECT 1 FROM transaction_splits s
                          WHERE s.transaction_id = t.id AND s.category_id IS NULL))`;
    } else if (category !== null) {
      sql += ` AND ((t.category_id = ? AND NOT ${HAS_SPLITS})
               OR EXISTS (SELECT 1 FROM transaction_splits s
                          WHERE s.transaction_id = t.id AND s.category_id = ?))`;
      params.push(category, category);
    }
    sql += " ORDER BY t.date DESC, t.id DESC";
    const rows = this.all(sql, params);
    const splits = this.splitsFor(rows.map((r) => r.id));
    const needle = normalize(search);
    const result = [];
    for (const r of rows) {
      const parts = splits.get(r.id) || [];
      if (needle) {
        const haystack = [r.description, r.note, ...parts.map((p) => p.note)].join(" ");
        if (!normalize(haystack).includes(needle)) continue;
      }
      result.push({ ...r, is_transfer: !!r.is_transfer && !parts.length, splits: parts });
    }
    return result;
  }

  splitsFor(ids) {
    const result = new Map();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const marks = chunk.map(() => "?").join(",");
      const rows = this.all(`SELECT s.transaction_id, s.category_id, s.amount, s.note, c.name AS category_name
                             FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
                             WHERE s.transaction_id IN (${marks}) ORDER BY s.id`, chunk);
      for (const r of rows) {
        if (!result.has(r.transaction_id)) result.set(r.transaction_id, []);
        result.get(r.transaction_id).push(r);
      }
    }
    return result;
  }

  getTransaction(id) {
    const row = this.one("SELECT date FROM transactions WHERE id = ?", [id]);
    if (!row) return null;
    return this.listTransactions(row.date, row.date).find((t) => t.id === id) || null;
  }

  setTransactionCategory(id, categoryId) {
    this.run("UPDATE transactions SET category_id = ? WHERE id = ?", [categoryId, id]);
  }

  setTransactionNote(id, note) {
    this.run("UPDATE transactions SET note = ? WHERE id = ?", [note.trim(), id]);
  }

  deleteTransaction(id) { this.run("DELETE FROM transactions WHERE id = ?", [id]); }

  /** Przypisuje kategorie transakcjom bez kategorii. Ręczne wybory nie są zmieniane. */
  applyRulesToUncategorized(categorizer = this.categorizer()) {
    const rows = this.all(`SELECT id, description FROM transactions t
                           WHERE category_id IS NULL AND NOT ${HAS_SPLITS}`);
    let updated = 0;
    this.transaction(() => {
      for (const r of rows) {
        const categoryId = categorizer.categorize(r.description);
        if (categoryId !== null) {
          this.run("UPDATE transactions SET category_id = ? WHERE id = ?", [categoryId, r.id]);
          updated += 1;
        }
      }
    });
    return updated;
  }

  transactionCount() { return this.value("SELECT COUNT(*) FROM transactions"); }
  earliestDate() { return this.value("SELECT MIN(date) FROM transactions"); }
  latestDate() { return this.value("SELECT MAX(date) FROM transactions"); }

  // ------------------------------------------------------------- aggregates
  /** { income, expenses } w groszach, obie dodatnie, bez przelewów własnych. */
  totals(start, end) {
    const row = this.one(
      `SELECT COALESCE(SUM(CASE WHEN ${INCOME_ROW} THEN t.amount END), 0) AS income,
              COALESCE(-SUM(CASE WHEN ${EXPENSE_ROW} THEN t.amount END), 0) AS expenses
       FROM entries t LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${IN_SPAN} AND ${NOT_TRANSFER}`, [start, end]);
    return { income: row.income, expenses: row.expenses };
  }

  /** Ile netto wyszło na oszczędności i konta własne (grosze, dodatnie = odłożone).
   *  Kategorie typu „przelew własny”; wypłata z oszczędności zmniejsza wynik. */
  savedTotal(start, end) {
    const row = this.one(
      `SELECT COALESCE(-SUM(t.amount), 0) AS saved
       FROM entries t JOIN categories c ON c.id = t.category_id
       WHERE ${IN_SPAN} AND COALESCE(c.is_transfer, 0) = 1`, [start, end]);
    return row.saved;
  }

  spendingByCategory(start, end) {
    return this.all(
      `SELECT t.category_id, COALESCE(c.name, 'Bez kategorii') AS name, -SUM(t.amount) AS spent
       FROM entries t LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${IN_SPAN} AND ${NOT_TRANSFER} AND ${EXPENSE_ROW}
       GROUP BY t.category_id ORDER BY spent DESC`, [start, end]);
  }

  /** Pozycje kategorii w okresie (te same, z których liczone są sumy), od najnowszych.
   *  Transakcja podzielona daje tylko część przypisaną do tej kategorii. categoryId null = bez kategorii. */
  categoryEntries(categoryId, start, end) {
    const same = categoryId === null ? "IS NULL" : "= ?";
    const id = categoryId === null ? [] : [categoryId];
    return this.all(
      `SELECT t.id, t.date, t.description, t.amount, t.note, 0 AS part
       FROM transactions t
       WHERE t.category_id ${same} AND ${IN_SPAN} AND NOT ${HAS_SPLITS}
       UNION ALL
       SELECT t.id, t.date, t.description, s.amount, s.note, 1 AS part
       FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id
       WHERE s.category_id ${same} AND ${IN_SPAN}
       ORDER BY 2 DESC, 1 DESC`, [...id, start, end, ...id, start, end])
      .map((r) => ({ ...r, note: r.note || "", part: !!r.part }));
  }

  incomeByCategory(start, end) {
    return this.all(
      `SELECT t.category_id, COALESCE(c.name, 'Bez kategorii') AS name, SUM(t.amount) AS total
       FROM entries t LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${IN_SPAN} AND ${NOT_TRANSFER} AND ${INCOME_ROW}
       GROUP BY t.category_id ORDER BY total DESC`, [start, end]);
  }

  /** Przychody (bez przelewów własnych) zsumowane po dniach: [{date, total}]. */
  incomeDays(start, end) {
    return this.all(
      `SELECT t.date, SUM(t.amount) AS total
       FROM entries t LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${IN_SPAN} AND ${NOT_TRANSFER} AND ${INCOME_ROW}
       GROUP BY t.date ORDER BY t.date`, [start, end]);
  }

  /** { 'RRRR-MM': liczba operacji z wyciągu } – wszystkie, łącznie z przelewami własnymi. */
  countByMonth(months) {
    if (!months.length) return {};
    const marks = months.map(() => "?").join(",");
    const rows = this.all(
      `SELECT substr(date, 1, 7) AS m, COUNT(*) AS n FROM transactions
       WHERE substr(date, 1, 7) IN (${marks}) GROUP BY m`, months);
    const found = Object.fromEntries(rows.map((r) => [r.m, r.n]));
    return Object.fromEntries(months.map((m) => [m, found[m] ?? 0]));
  }

  /** { 'RRRR-MM': { income, expenses } } dla podanych miesięcy. */
  totalsByMonth(months) {
    if (!months.length) return {};
    const marks = months.map(() => "?").join(",");
    const rows = this.all(
      `SELECT substr(t.date, 1, 7) AS m,
              COALESCE(SUM(CASE WHEN ${INCOME_ROW} THEN t.amount END), 0) AS income,
              COALESCE(-SUM(CASE WHEN ${EXPENSE_ROW} THEN t.amount END), 0) AS expenses
       FROM entries t LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${NOT_TRANSFER} AND substr(t.date, 1, 7) IN (${marks})
       GROUP BY m`, months);
    const found = Object.fromEntries(rows.map((r) => [r.m, r]));
    return Object.fromEntries(months.map((m) => [m, {
      income: found[m]?.income ?? 0, expenses: found[m]?.expenses ?? 0,
    }]));
  }

  // ---------------------------------------------------------------- budgets
  getBudgetLimits(month) {
    return Object.fromEntries(
      this.all("SELECT category_id, limit_amount FROM budgets WHERE month = ?", [month])
        .map((r) => [r.category_id, r.limit_amount]));
  }

  /** Limit w groszach; 0 usuwa limit. */
  setBudgetLimit(categoryId, month, limit) {
    if (limit <= 0) {
      this.run("DELETE FROM budgets WHERE category_id = ? AND month = ?", [categoryId, month]);
    } else {
      this.run(`INSERT INTO budgets(category_id, month, limit_amount) VALUES (?, ?, ?)
                ON CONFLICT(category_id, month) DO UPDATE SET limit_amount = excluded.limit_amount`,
      [categoryId, month, limit]);
    }
  }

  copyBudgetLimits(sourceMonth, targetMonth) {
    return this.run(`INSERT OR REPLACE INTO budgets(category_id, month, limit_amount)
                     SELECT category_id, ?, limit_amount FROM budgets WHERE month = ?`,
    [targetMonth, sourceMonth]);
  }

  // --------------------------------------------------------------- profiles
  listProfiles() {
    const result = [];
    for (const r of this.all("SELECT data FROM bank_profiles ORDER BY name")) {
      try {
        const data = JSON.parse(r.data);
        if ("desc_col" in data && !("desc_cols" in data)) data.desc_cols = [data.desc_col];
        result.push(profile(data));
      } catch { /* uszkodzony wpis – pomijamy */ }
    }
    return result;
  }

  // ------------------------------------------------- konta, kredyty, cele
  // Kwoty w groszach, oprocentowanie w punktach bazowych (7,1% = 710), daty ISO albo "".
  /** Konta z polami: balance (wpisany na dzień updated), tracked (przelewy własne z wyciągu
   *  po tym dniu, gdy track = 1) i current = balance + tracked. Konto bez słów dostaje przelewy
   *  nieprzypisane kontom ze słowami (np. CashSaver: „zaokrąglenie”). Jak logic/database.py. */
  listAssets() {
    const assets = this.all("SELECT * FROM assets").map((a) => ({ ...a, keyword: a.keyword || "", tracked: 0 }));
    const claimed = assets.filter((a) => a.track && a.keyword.trim()).map((a) => a.keyword);
    for (const a of assets) {
      if (a.track) a.tracked = this.trackedTransfers(a.updated, a.keyword, a.keyword.trim() ? [] : claimed);
      a.current = a.balance + a.tracked;
    }
    return assets.sort((x, y) => y.current - x.current || x.name.localeCompare(y.name, "pl"));
  }

  /** Suma przelewów własnych po dniu `after` (grosze, dodatnie = wpłynęło na konto).
   *  keyword: warianty po przecinku, w wariancie wszystkie słowa; exclude: słowa innych kont. */
  trackedTransfers(after, keyword = "", exclude = []) {
    const parse = (text) => String(text).split(",").map((p) => matchText(p).split(" ").filter(Boolean)).filter((w) => w.length);
    const hits = (variants, text) => variants.some((words) => words.every((w) => text.includes(w)));
    const variants = parse(keyword);
    const excluded = exclude.flatMap(parse);
    const rows = this.all(
      `SELECT tr.description, e.amount FROM entries e JOIN transactions tr ON tr.id = e.tx_id
       JOIN categories c ON c.id = e.category_id
       WHERE COALESCE(c.is_transfer, 0) = 1 AND e.date > ?`, [after || "0000-00-00"]);
    let total = 0;
    for (const r of rows) {
      const text = matchText(r.description);
      if ((!variants.length || hits(variants, text)) && !hits(excluded, text)) total -= r.amount;
    }
    return total;
  }

  saveAsset({ id = null, name, kind = "account", balance = 0, updated, track = 0, keyword = "" }) {
    name = String(name || "").trim();
    if (!name) throw new UserError("Podaj nazwę konta lub składnika majątku.");
    if (!(kind in ASSET_KINDS)) throw new UserError(`Nieznany rodzaj: ${kind}`);
    const values = [name, kind, balance, updated, track ? 1 : 0, String(keyword || "").trim()];
    if (id) {
      this.run("UPDATE assets SET name = ?, kind = ?, balance = ?, updated = ?, track = ?, keyword = ? WHERE id = ?", [...values, id]);
      return id;
    }
    this.run("INSERT INTO assets(name, kind, balance, updated, track, keyword) VALUES (?, ?, ?, ?, ?, ?)", values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteAsset(id) { this.run("DELETE FROM assets WHERE id = ?", [id]); }

  listLoans() {
    return this.all("SELECT * FROM loans ORDER BY balance DESC, name COLLATE NOCASE");
  }

  saveLoan({ id = null, name, balance = 0, payment = 0, rate_bp = 0, end_date = "" }) {
    name = String(name || "").trim();
    if (!name) throw new UserError("Podaj nazwę kredytu.");
    if (balance < 0 || payment < 0 || rate_bp < 0) throw new UserError("Kwoty i oprocentowanie nie mogą być ujemne.");
    const values = [name, balance, payment, rate_bp, end_date || ""];
    if (id) {
      this.run("UPDATE loans SET name = ?, balance = ?, payment = ?, rate_bp = ?, end_date = ? WHERE id = ?", [...values, id]);
      return id;
    }
    this.run("INSERT INTO loans(name, balance, payment, rate_bp, end_date) VALUES (?, ?, ?, ?, ?)", values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteLoan(id) { this.run("DELETE FROM loans WHERE id = ?", [id]); }

  listGoals() {
    return this.all("SELECT * FROM goals ORDER BY deadline = '', deadline, name COLLATE NOCASE");
  }

  saveGoal({ id = null, name, target = 0, saved = 0, deadline = "" }) {
    name = String(name || "").trim();
    if (!name) throw new UserError("Podaj nazwę celu.");
    if (target <= 0) throw new UserError("Kwota celu musi być większa od zera.");
    if (saved < 0) throw new UserError("Odłożona kwota nie może być ujemna.");
    const values = [name, target, saved, deadline || ""];
    if (id) {
      this.run("UPDATE goals SET name = ?, target = ?, saved = ?, deadline = ? WHERE id = ?", [...values, id]);
      return id;
    }
    this.run("INSERT INTO goals(name, target, saved, deadline) VALUES (?, ?, ?, ?)", values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteGoal(id) { this.run("DELETE FROM goals WHERE id = ?", [id]); }

  // ------------------------------------------------------ planer płatności
  listPlanned() {
    return this.all("SELECT * FROM planned_payments ORDER BY due_date, name COLLATE NOCASE");
  }

  savePlanned({ id = null, name, amount = 0, due_date, repeat_months = 1, remind_days = 1, keyword = "", end_date = "" }) {
    name = String(name || "").trim();
    if (!name) throw new UserError("Podaj nazwę płatności.");
    if (amount < 0) throw new UserError("Kwota nie może być ujemna.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due_date || "")) throw new UserError("Podaj termin płatności.");
    if (![0, 1, 2, 3, 6, 12].includes(repeat_months)) throw new UserError("Nieobsługiwany cykl płatności.");
    if (!(remind_days >= 0 && remind_days <= 30)) throw new UserError("Przypomnienie: od 0 do 30 dni przed terminem.");
    if (end_date && end_date < due_date) throw new UserError("Ostatni termin nie może być przed pierwszym.");
    const values = [name, amount, due_date, repeat_months, remind_days, String(keyword || "").trim(), end_date || ""];
    if (id) {
      this.run(`UPDATE planned_payments SET name = ?, amount = ?, due_date = ?, repeat_months = ?,
        remind_days = ?, keyword = ?, end_date = ? WHERE id = ?`, [...values, id]);
      return id;
    }
    this.run(`INSERT INTO planned_payments(name, amount, due_date, repeat_months, remind_days, keyword, end_date)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, values);
    return this.value("SELECT last_insert_rowid()");
  }

  deletePlanned(id) {
    this.transaction(() => {
      this.run("DELETE FROM planned_paid WHERE payment_id = ?", [id]);
      this.run("DELETE FROM planned_payments WHERE id = ?", [id]);
    });
  }

  /** Map "id|termin" -> dzień zapłaty dla terminów odhaczonych ręcznie. */
  plannedPaid() {
    const result = new Map();
    for (const r of this.all("SELECT payment_id, due_date, paid_on FROM planned_paid")) {
      result.set(`${r.payment_id}|${r.due_date}`, r.paid_on || r.due_date);
    }
    return result;
  }

  setPlannedPaid(paymentId, due, paidOn) {
    if (paidOn) {
      this.run("INSERT OR REPLACE INTO planned_paid(payment_id, due_date, paid_on) VALUES (?, ?, ?)", [paymentId, due, paidOn]);
    } else {
      this.run("DELETE FROM planned_paid WHERE payment_id = ? AND due_date = ?", [paymentId, due]);
    }
  }

  /** Wydatki (bez przelewów własnych) z zakresu dat: {id, date, description, amount > 0}. */
  expenseRows(start, end) {
    return this.all(`SELECT t.id, t.date, t.description, -t.amount AS amount
      FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.amount < 0 AND t.date >= ? AND t.date <= ? AND COALESCE(c.is_transfer, 0) = 0
      ORDER BY t.date, t.id`, [start, end]);
  }

  // ------------------------------------------------------- wspólne wydatki
  sharedConfig() {
    const config = { me_name: "Ja", partner_name: "Druga osoba", my_share: "50" };
    for (const r of this.all("SELECT key, value FROM shared_config")) config[r.key] = r.value;
    return { meName: config.me_name, partnerName: config.partner_name, myShare: Number(config.my_share) };
  }

  setSharedConfig(meName, partnerName, myShare) {
    if (!(Number.isInteger(myShare) && myShare >= 0 && myShare <= 100)) throw new UserError("Udział musi być od 0 do 100%.");
    const values = { me_name: String(meName || "").trim() || "Ja", partner_name: String(partnerName || "").trim() || "Druga osoba", my_share: String(myShare) };
    this.transaction(() => {
      for (const [k, v] of Object.entries(values)) this.run("INSERT OR REPLACE INTO shared_config(key, value) VALUES (?, ?)", [k, v]);
    });
  }

  listShared(start = null, end = null) {
    return start
      ? this.all("SELECT * FROM shared_expenses WHERE date BETWEEN ? AND ? ORDER BY date DESC, id DESC", [start, end])
      : this.all("SELECT * FROM shared_expenses ORDER BY date DESC, id DESC");
  }

  saveShared({ id = null, date, description, amount, paid_by = "me", my_share = 50, transaction_id = null }) {
    description = String(description || "").trim();
    if (!description) throw new UserError("Podaj opis wydatku.");
    if (!(amount > 0)) throw new UserError("Kwota musi być większa od zera.");
    if (!["me", "partner"].includes(paid_by)) throw new UserError("Nieznana osoba.");
    if (!(Number.isInteger(my_share) && my_share >= 0 && my_share <= 100)) throw new UserError("Udział musi być od 0 do 100%.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new UserError("Podaj datę.");
    const values = [date, description, amount, paid_by, my_share, transaction_id];
    if (id) {
      this.run(`UPDATE shared_expenses SET date = ?, description = ?, amount = ?, paid_by = ?, my_share = ?,
        transaction_id = ? WHERE id = ?`, [...values, id]);
      return id;
    }
    this.run(`INSERT INTO shared_expenses(date, description, amount, paid_by, my_share, transaction_id)
      VALUES (?, ?, ?, ?, ?, ?)`, values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteShared(id) { this.run("DELETE FROM shared_expenses WHERE id = ?", [id]); }

  sharedTransactionIds() {
    return new Set(this.all("SELECT transaction_id FROM shared_expenses WHERE transaction_id IS NOT NULL").map((r) => r.transaction_id));
  }

  listSettlements() {
    return this.all("SELECT * FROM shared_settlements ORDER BY date DESC, id DESC");
  }

  saveSettlement({ id = null, date, amount, paid_by = "partner", note = "" }) {
    if (!(amount > 0)) throw new UserError("Kwota musi być większa od zera.");
    if (!["me", "partner"].includes(paid_by)) throw new UserError("Nieznana osoba.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new UserError("Podaj datę.");
    const values = [date, amount, paid_by, String(note || "").trim()];
    if (id) {
      this.run("UPDATE shared_settlements SET date = ?, amount = ?, paid_by = ?, note = ? WHERE id = ?", [...values, id]);
      return id;
    }
    this.run("INSERT INTO shared_settlements(date, amount, paid_by, note) VALUES (?, ?, ?, ?)", values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteSettlement(id) { this.run("DELETE FROM shared_settlements WHERE id = ?", [id]); }

  // ------------------------------------------------------------------ media
  listMeters() { return this.all("SELECT * FROM meters ORDER BY id"); }

  saveMeter({ id = null, name, kind = "electricity", unit = "", price_x10000 = 0, fixed_monthly = 0, keyword = "" }) {
    name = String(name || "").trim();
    if (!name) throw new UserError("Podaj nazwę licznika.");
    if (price_x10000 < 0 || fixed_monthly < 0) throw new UserError("Cena i opłaty stałe nie mogą być ujemne.");
    const values = [name, kind, String(unit || "").trim(), Math.round(price_x10000), Math.round(fixed_monthly), String(keyword || "").trim()];
    if (id) {
      this.run("UPDATE meters SET name = ?, kind = ?, unit = ?, price_x10000 = ?, fixed_monthly = ?, keyword = ? WHERE id = ?", [...values, id]);
      return id;
    }
    this.run("INSERT INTO meters(name, kind, unit, price_x10000, fixed_monthly, keyword) VALUES (?, ?, ?, ?, ?, ?)", values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteMeter(id) {
    this.transaction(() => {
      this.run("DELETE FROM meter_readings WHERE meter_id = ?", [id]);
      this.run("DELETE FROM meters WHERE id = ?", [id]);
    });
  }

  listReadings(meterId) {
    return this.all("SELECT * FROM meter_readings WHERE meter_id = ? ORDER BY date", [meterId]);
  }

  /** Zapisuje odczyt; stan licznika nie może maleć w czasie. */
  saveReading({ id = null, meter_id, date, value_milli }) {
    value_milli = Math.round(value_milli);
    if (!(value_milli >= 0)) throw new UserError("Stan licznika nie może być ujemny.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new UserError("Podaj datę.");
    const others = this.listReadings(meter_id).filter((r) => r.id !== id);
    if (others.some((r) => r.date === date)) throw new UserError("Ten dzień ma już odczyt – popraw istniejący.");
    const before = others.filter((r) => r.date < date), after = others.filter((r) => r.date > date);
    const show = (r) => `${r.value_milli / 1000} z ${r.date.slice(8, 10)}.${r.date.slice(5, 7)}.${r.date.slice(0, 4)}`;
    if (before.length && value_milli < before[before.length - 1].value_milli) throw new UserError(`Stan mniejszy niż w poprzednim odczycie (${show(before[before.length - 1])}).`);
    if (after.length && value_milli > after[0].value_milli) throw new UserError(`Stan większy niż w następnym odczycie (${show(after[0])}).`);
    if (id) {
      this.run("UPDATE meter_readings SET meter_id = ?, date = ?, value_milli = ? WHERE id = ?", [meter_id, date, value_milli, id]);
      return id;
    }
    this.run("INSERT INTO meter_readings(meter_id, date, value_milli) VALUES (?, ?, ?)", [meter_id, date, value_milli]);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteReading(id) { this.run("DELETE FROM meter_readings WHERE id = ?", [id]); }

  // ---------------------------------------------------------------- pojazdy
  listVehicles() { return this.all("SELECT * FROM vehicles ORDER BY id"); }

  saveVehicle({ id = null, name, kind = "car", plate = "", odometer = 0 }) {
    name = String(name || "").trim();
    if (!name) throw new UserError("Podaj nazwę pojazdu.");
    if (!(odometer >= 0)) throw new UserError("Przebieg nie może być ujemny.");
    const values = [name, kind, String(plate || "").trim().toUpperCase(), Math.round(odometer)];
    if (id) {
      this.run("UPDATE vehicles SET name = ?, kind = ?, plate = ?, odometer = ? WHERE id = ?", [...values, id]);
      return id;
    }
    this.run("INSERT INTO vehicles(name, kind, plate, odometer) VALUES (?, ?, ?, ?)", values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteVehicle(id) {
    this.transaction(() => {
      this.run("DELETE FROM vehicle_costs WHERE vehicle_id = ?", [id]);
      this.run("DELETE FROM vehicle_deadlines WHERE vehicle_id = ?", [id]);
      this.run("DELETE FROM vehicles WHERE id = ?", [id]);
    });
  }

  listVehicleCosts(vehicleId = null) {
    return vehicleId
      ? this.all("SELECT * FROM vehicle_costs WHERE vehicle_id = ? ORDER BY date, id", [vehicleId])
      : this.all("SELECT * FROM vehicle_costs ORDER BY date, id");
  }

  saveVehicleCost({ id = null, vehicle_id, date, kind = "fuel", amount, odometer = null, liters_x100 = null, note = "", transaction_id = null }) {
    if (!(amount > 0)) throw new UserError("Kwota musi być większa od zera.");
    if (odometer !== null && !(odometer >= 0)) throw new UserError("Przebieg nie może być ujemny.");
    if (liters_x100 !== null && !(liters_x100 >= 0)) throw new UserError("Litry nie mogą być ujemne.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new UserError("Podaj datę.");
    const values = [vehicle_id, date, kind, amount, odometer, liters_x100 || null, String(note || "").trim(), transaction_id];
    if (id) {
      this.run(`UPDATE vehicle_costs SET vehicle_id = ?, date = ?, kind = ?, amount = ?, odometer = ?, liters_x100 = ?,
        note = ?, transaction_id = ? WHERE id = ?`, [...values, id]);
      return id;
    }
    this.run(`INSERT INTO vehicle_costs(vehicle_id, date, kind, amount, odometer, liters_x100, note, transaction_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteVehicleCost(id) { this.run("DELETE FROM vehicle_costs WHERE id = ?", [id]); }

  vehicleTransactionIds() {
    return new Set(this.all("SELECT transaction_id FROM vehicle_costs WHERE transaction_id IS NOT NULL").map((r) => r.transaction_id));
  }

  listDeadlines(vehicleId = null) {
    return vehicleId
      ? this.all("SELECT * FROM vehicle_deadlines WHERE vehicle_id = ? ORDER BY id", [vehicleId])
      : this.all("SELECT * FROM vehicle_deadlines ORDER BY id");
  }

  saveDeadline({ id = null, vehicle_id, name, due_date = "", due_km = null, repeat_months = 0, repeat_km = 0, amount = 0, planned_id = null }) {
    name = String(name || "").trim();
    if (!name) throw new UserError("Podaj nazwę terminu.");
    if (!due_date && due_km === null) throw new UserError("Podaj datę albo przebieg, przy którym przypomnieć.");
    if (![0, 1, 3, 6, 12, 24, 36].includes(repeat_months) || !(repeat_km >= 0) || !(amount >= 0)) throw new UserError("Niepoprawny cykl albo kwota.");
    const values = [vehicle_id, name, due_date || "", due_km, repeat_months, repeat_km, amount, planned_id];
    if (id) {
      this.run(`UPDATE vehicle_deadlines SET vehicle_id = ?, name = ?, due_date = ?, due_km = ?, repeat_months = ?,
        repeat_km = ?, amount = ?, planned_id = ? WHERE id = ?`, [...values, id]);
      return id;
    }
    this.run(`INSERT INTO vehicle_deadlines(vehicle_id, name, due_date, due_km, repeat_months, repeat_km, amount, planned_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteDeadline(id) { this.run("DELETE FROM vehicle_deadlines WHERE id = ?", [id]); }

  // ------------------------------------------------------------------ umowy
  listContracts() { return this.all("SELECT * FROM contracts ORDER BY id"); }

  saveContract({ id = null, name, kind = "internet", provider = "", start_date = "", end_date = "", notice_months = 1, renew_months = 0, amount = 0, document = "", note = "", planned_id = null }) {
    name = String(name || "").trim();
    if (!name) throw new UserError("Podaj nazwę umowy.");
    if (!(amount >= 0)) throw new UserError("Kwota nie może być ujemna.");
    if (!(Number.isInteger(notice_months) && notice_months >= 0 && notice_months <= 12) || ![0, 1, 12, 24, 36].includes(renew_months)) throw new UserError("Niepoprawny okres wypowiedzenia albo przedłużenia.");
    if (start_date && end_date && end_date < start_date) throw new UserError("Koniec umowy nie może być przed początkiem.");
    if (renew_months && !end_date) throw new UserError("Umowa przedłużana automatycznie potrzebuje daty końca.");
    const values = [name, kind, String(provider || "").trim(), start_date || "", end_date || "", notice_months, renew_months, amount,
      String(document || "").trim(), String(note || "").trim(), planned_id];
    if (id) {
      this.run(`UPDATE contracts SET name = ?, kind = ?, provider = ?, start_date = ?, end_date = ?, notice_months = ?, renew_months = ?,
        amount = ?, document = ?, note = ?, planned_id = ? WHERE id = ?`, [...values, id]);
      return id;
    }
    this.run(`INSERT INTO contracts(name, kind, provider, start_date, end_date, notice_months, renew_months, amount, document, note, planned_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, values);
    return this.value("SELECT last_insert_rowid()");
  }

  deleteContract(id) { this.run("DELETE FROM contracts WHERE id = ?", [id]); }
}
