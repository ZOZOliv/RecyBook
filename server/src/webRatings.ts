/**
 * Notes des lecteurs trouvées sur le web (moyenne sur 5 et nombre de votes).
 *
 * Source principale : Open Library (notes des lecteurs, toutes éditions d'une même œuvre).
 * Secours : Google Books. La note web est distincte de la note personnelle (colonne rating).
 *
 *   npm run web-ratings            # cherche les notes des livres jamais cherchés
 *   npm run web-ratings -- --all   # recommence pour tous les livres
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db, getBook, normalize, sameName, type Book } from "./db.js";
import {
  DELAY_MS, GOOGLE_BOOKS, GOOGLE_KEY, OPENLIBRARY, getJson, searchableAuthor, searchableTitle, sleep, titleMatches,
} from "./covers.js";

export interface WebRating {
  average: number;
  count: number;
  source: string;
}

/** Même livre : les titres se recouvrent dans les deux sens, et l'auteur correspond s'il est connu. */
export function sameBook(book: Book, title: string | undefined, authors: string[] | undefined): boolean {
  const wanted = searchableTitle(book.title);
  if (!title || !titleMatches(wanted, title) || !titleMatches(title, wanted)) return false;
  const author = searchableAuthor(book.author);
  if (!author) return true;
  const na = normalize(author);
  return (authors ?? []).some((a) => sameName(na, normalize(a)));
}

/** Moyenne pondérée par le nombre de votes (Open Library sépare parfois une même œuvre en plusieurs fiches). */
function combine(parts: { average: number; count: number }[], source: string): WebRating | null {
  const count = parts.reduce((n, p) => n + p.count, 0);
  if (!count) return null;
  const average = parts.reduce((s, p) => s + p.average * p.count, 0) / count;
  return { average: Math.round(average * 100) / 100, count, source };
}

interface OpenLibraryDoc { title?: string; author_name?: string[]; ratings_average?: number; ratings_count?: number }

async function fromOpenLibrary(book: Book): Promise<WebRating | null> {
  const title = searchableTitle(book.title);
  const author = searchableAuthor(book.author);
  const params: Record<string, string> = author ? { title, author } : { title };
  const qs = new URLSearchParams({ ...params, fields: "title,author_name,ratings_average,ratings_count", limit: "20" });
  const data = await getJson<{ docs?: OpenLibraryDoc[] }>(`${OPENLIBRARY}/search.json?${qs}`);
  const parts = (data?.docs ?? [])
    .filter((d) => d.ratings_count && d.ratings_average && sameBook(book, d.title, d.author_name))
    .map((d) => ({ average: d.ratings_average!, count: d.ratings_count! }));
  return combine(parts, "Open Library");
}

interface GoogleVolume { volumeInfo?: { title?: string; authors?: string[]; averageRating?: number; ratingsCount?: number } }

async function fromGoogleBooks(book: Book): Promise<WebRating | null> {
  const title = searchableTitle(book.title);
  const author = searchableAuthor(book.author);
  const terms = book.isbn
    ? [`isbn:${book.isbn.replace(/[^0-9X]/gi, "")}`]
    : [`intitle:${title}`, ...(author ? [`inauthor:${author}`] : [])];
  const qs = new URLSearchParams({ q: terms.join(" "), maxResults: "10", printType: "books" });
  if (GOOGLE_KEY) qs.set("key", GOOGLE_KEY);
  const data = await getJson<{ items?: GoogleVolume[] }>(`${GOOGLE_BOOKS}/volumes?${qs}`);
  // Google note chaque édition séparément : on garde celle qui a le plus de votes.
  const best = (data?.items ?? [])
    .map((i) => i.volumeInfo ?? {})
    .filter((v) => v.ratingsCount && v.averageRating && (book.isbn || sameBook(book, v.title, v.authors)))
    .sort((a, b) => b.ratingsCount! - a.ratingsCount!)[0];
  return best ? { average: best.averageRating!, count: best.ratingsCount!, source: "Google Books" } : null;
}

/** Cherche la note des lecteurs d'un livre (Open Library, puis Google Books). */
export async function findWebRating(book: Book): Promise<WebRating | null> {
  return (await fromOpenLibrary(book)) ?? (await fromGoogleBooks(book));
}

/** Cherche et enregistre la note web d'un livre. Renvoie le livre à jour. */
export async function searchWebRating(id: number): Promise<Book | undefined> {
  const book = getBook(id);
  if (!book) return undefined;
  const r = await findWebRating(book);
  db().prepare(
    "UPDATE books SET web_rating = ?, web_rating_count = ?, web_rating_source = ?, web_rating_status = ? WHERE id = ?",
  ).run(r?.average ?? null, r?.count ?? null, r?.source ?? null, r ? "found" : "absent", id);
  return getBook(id);
}

/** Efface la note web (le livre a changé d'identité) : elle sera recherchée à nouveau. */
export const WEB_RATING_RESET = {
  web_rating: null, web_rating_count: null, web_rating_source: null, web_rating_status: null,
} as const;

// ---------- File d'attente en arrière-plan ----------

const queue: number[] = [];
let running = false;

export function queueWebRatingSearch(...ids: number[]): void {
  if (process.env.RECYBOOK_WEB_RATINGS === "off") return;
  for (const id of ids) if (!queue.includes(id)) queue.push(id);
  if (!running) void drain();
}

async function drain(): Promise<void> {
  running = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      const book = getBook(id);
      if (book && book.web_rating_status === null) {
        await searchWebRating(id).catch((err) => console.error(`Note web du livre ${id} :`, err));
        await sleep(DELAY_MS);
      }
    }
  } finally {
    running = false;
  }
}

/** Livres dont la note web n'a jamais été cherchée. */
export function booksWithoutWebRatingSearch(): number[] {
  return (db().prepare("SELECT id FROM books WHERE web_rating_status IS NULL ORDER BY id").all() as { id: number }[])
    .map((r) => r.id);
}

// ---------- Ligne de commande ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ids = process.argv.includes("--all")
    ? (db().prepare("SELECT id FROM books ORDER BY id").all() as { id: number }[]).map((r) => r.id)
    : booksWithoutWebRatingSearch();
  let found = 0;
  for (const [i, id] of ids.entries()) {
    const book = await searchWebRating(id);
    if (book?.web_rating_status === "found") found++;
    process.stderr.write(`\r${i + 1}/${ids.length}`);
    await sleep(DELAY_MS);
  }
  console.log(`\n${found} notes trouvées sur ${ids.length} livres.`);
}
