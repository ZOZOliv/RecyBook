/** Accès SQLite (module node:sqlite intégré à Node 22, sans dépendance native). */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "..", "..");
export const DATA_DIR = path.resolve(process.env.RECYBOOK_DATA ?? path.join(ROOT, "data"));
export const FRAMES_DIR = path.join(DATA_DIR, "frames");
export const COVERS_DIR = path.join(DATA_DIR, "covers");

export const BOOK_FIELDS = [
  "title", "author", "publisher", "year", "isbn", "genre", "language",
  "shelf", "position", "status", "is_read", "rating", "notes", "confidence", "source_frame",
  "cover_url", "cover_status",
  "web_rating", "web_rating_count", "web_rating_source", "web_rating_status",
  "summary", "summary_source", "summary_lang", "summary_status",
] as const;
export type BookField = (typeof BOOK_FIELDS)[number];

export interface Book {
  id: number;
  title: string;
  author: string | null;
  publisher: string | null;
  year: number | null;
  isbn: string | null;
  genre: string | null;
  language: string | null;
  shelf: string | null;
  position: number | null;
  status: "a_verifier" | "valide";
  is_read: boolean;
  /** Note de 1 à 5 étoiles, null = pas encore noté. */
  rating: number | null;
  notes: string | null;
  confidence: number | null;
  source_frame: string | null;
  /** URL de la couverture officielle (trouvée automatiquement ou saisie). */
  cover_url: string | null;
  /** null = pas encore cherchée, "found" = trouvée, "absent" = aucune couverture trouvée. */
  cover_status: "found" | "absent" | null;
  /** Note moyenne des lecteurs trouvée sur le web (0 à 5). */
  web_rating: number | null;
  /** Nombre de votes derrière cette moyenne. */
  web_rating_count: number | null;
  /** Site d'où vient la note (« Open Library », « Google Books »). */
  web_rating_source: string | null;
  /** null = pas encore cherchée, "found" = trouvée, "absent" = aucune note trouvée. */
  web_rating_status: "found" | "absent" | null;
  /** Résumé du livre (trouvé sur le web ou saisi à la main). */
  summary: string | null;
  /** « Google Books », « Open Library » ou « Saisi à la main ». */
  summary_source: string | null;
  /** Langue du résumé : "fr", "en" ou null si inconnue. */
  summary_lang: "fr" | "en" | null;
  /** null = pas encore cherché, "found" = présent, "absent" = aucun résumé trouvé. */
  summary_status: "found" | "absent" | null;
  import_id: number | null;
  created_at: string;
  updated_at: string;
}

export type BookInput = Partial<Omit<Book, "id" | "import_id" | "created_at" | "updated_at">> & { title: string };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS books (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT NOT NULL,
    author       TEXT,
    publisher    TEXT,
    year         INTEGER,
    isbn         TEXT,
    genre        TEXT,
    language     TEXT,
    shelf        TEXT,
    position     INTEGER,
    status       TEXT NOT NULL DEFAULT 'a_verifier',
    is_read      INTEGER NOT NULL DEFAULT 0,
    rating       INTEGER CHECK (rating BETWEEN 1 AND 5),
    notes        TEXT,
    confidence   REAL,
    source_frame TEXT,
    cover_url    TEXT,
    cover_status TEXT,
    web_rating        REAL,
    web_rating_count  INTEGER,
    web_rating_source TEXT,
    web_rating_status TEXT,
    summary        TEXT,
    summary_source TEXT,
    summary_lang   TEXT,
    summary_status TEXT,
    import_id    INTEGER,          -- inutilisé, conservé pour les bases existantes
    norm_key     TEXT,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_books_norm ON books(norm_key);
`;

let instance: DatabaseSync | null = null;

export function db(): DatabaseSync {
  if (!instance) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    instance = new DatabaseSync(path.join(DATA_DIR, "recybook.db"));
    instance.exec("PRAGMA journal_mode = WAL;");
    instance.exec(SCHEMA);
    migrate(instance);
  }
  return instance;
}

/** Ajoute aux bases créées par une version précédente les colonnes apparues depuis. */
function migrate(conn: DatabaseSync): void {
  const cols = new Set((conn.prepare("PRAGMA table_info(books)").all() as { name: string }[]).map((c) => c.name));
  for (const col of ["cover_url", "cover_status"]) {
    if (!cols.has(col)) conn.exec(`ALTER TABLE books ADD COLUMN ${col} TEXT`);
  }
  const added: Record<string, string> = {
    web_rating: "REAL", web_rating_count: "INTEGER", web_rating_source: "TEXT", web_rating_status: "TEXT",
    summary: "TEXT", summary_source: "TEXT", summary_lang: "TEXT", summary_status: "TEXT",
  };
  for (const [col, type] of Object.entries(added)) {
    if (!cols.has(col)) conn.exec(`ALTER TABLE books ADD COLUMN ${col} ${type}`);
  }
  if (!cols.has("rating")) {
    conn.exec("ALTER TABLE books ADD COLUMN rating INTEGER CHECK (rating BETWEEN 1 AND 5)");
  }
}

export function normalize(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const normKey = (title?: string | null, author?: string | null) =>
  `${normalize(title)}|${normalize(author)}`;

/** « albert camus » == « a camus » : on compare les mots significatifs (noms). */
export function sameName(a: string, b: string): boolean {
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const ta = new Set(a.split(" ").filter((t) => t.length > 2));
  return b.split(" ").some((t) => t.length > 2 && ta.has(t));
}

type Row = Record<string, unknown>;

/**
 * Doublon = même titre normalisé, même auteur si les deux sont connus,
 * et même éditeur si les deux sont connus (deux guides « Pérou » d'éditeurs différents ≠ doublon).
 */
export function findDuplicate(title: string, author?: string | null, publisher?: string | null): Row | undefined {
  const nt = normalize(title) + "|";
  const na = normalize(author);
  const np = normalize(publisher);
  const rows = db().prepare("SELECT * FROM books WHERE substr(norm_key, 1, ?) = ?").all(nt.length, nt) as Row[];
  return rows.find((row) => {
    const other = String(row.norm_key).split("|", 2)[1];
    const otherPub = normalize(row.publisher as string | null);
    if (np && otherPub && !sameName(np, otherPub)) return false;
    return !na || !other || sameName(na, other);
  });
}

export function toBook(row: Row | undefined): Book | undefined {
  if (!row) return undefined;
  const { norm_key: _ignored, ...rest } = row;
  return { ...rest, is_read: Boolean(rest.is_read) } as unknown as Book;
}

type SqlValue = string | number | null;

export function insertBook(data: BookInput): number {
  const cols: string[] = [];
  const values: SqlValue[] = [];
  for (const f of BOOK_FIELDS) {
    const v = data[f];
    if (v === undefined || v === null) continue;
    cols.push(f);
    values.push(f === "is_read" ? (v ? 1 : 0) : (v as SqlValue));
  }
  cols.push("norm_key");
  values.push(normKey(data.title, data.author));
  const res = db()
    .prepare(`INSERT INTO books (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`)
    .run(...values);
  return Number(res.lastInsertRowid);
}

export function getBook(id: number): Book | undefined {
  return toBook(db().prepare("SELECT * FROM books WHERE id = ?").get(id) as Row | undefined);
}

export function updateBook(id: number, changes: Partial<BookInput>): Book | undefined {
  const current = getBook(id);
  if (!current) return undefined;
  const entries = Object.entries(changes).filter(([k, v]) => (BOOK_FIELDS as readonly string[]).includes(k) && v !== undefined);
  if (!entries.length) return current;
  const merged = { ...current, ...changes };
  const values: SqlValue[] = entries.map(([k, v]) => (k === "is_read" ? (v ? 1 : 0) : (v as SqlValue)));
  const sets = [...entries.map(([k]) => `${k} = ?`), "norm_key = ?", "updated_at = datetime('now')"];
  db()
    .prepare(`UPDATE books SET ${sets.join(", ")} WHERE id = ?`)
    .run(...values, normKey(merged.title, merged.author), id);
  return getBook(id);
}
