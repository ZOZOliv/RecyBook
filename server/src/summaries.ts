/**
 * Résumés des livres trouvés sur le web.
 *
 * Sources : Google Books (description de l'éditeur, souvent en français) et Open Library
 * (description de l'œuvre, souvent en anglais). Un résumé en français est toujours préféré.
 * Un résumé en anglais est traduit en français (voir translate.ts).
 * Un résumé saisi à la main n'est jamais remplacé.
 *
 *   npm run summaries            # cherche les résumés des livres jamais cherchés
 *   npm run summaries -- --all   # recommence pour tous les livres (sauf résumés saisis)
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db, getBook, type Book } from "./db.js";
import {
  DELAY_MS, GOOGLE_BOOKS, GOOGLE_KEY, OPENLIBRARY, getJson, searchableAuthor, searchableTitle, sleep,
} from "./covers.js";
import { sameBook } from "./webRatings.js";
import { translateSummaryText } from "./translate.js";

/** Valeur de summary_source pour un résumé saisi par l'utilisateur. */
export const MANUAL_SOURCE = "Saisi à la main";

export interface Summary {
  text: string;
  source: string;
  lang: "fr" | "en";
}

const MIN_LENGTH = 60;
const MAX_LENGTH = 3000;

const FR_WORDS = new Set("le la les des une est dans pour qui que sur avec son ses aux du ce cette mais pas elle il ils ont sont être".split(" "));
const EN_WORDS = new Set("the and of to is in that with his her for was are this from by she he they have be an their".split(" "));

/** Langue probable d'un texte, d'après ses mots les plus courants. */
export function guessLanguage(text: string): "fr" | "en" | null {
  const words = text.toLowerCase().split(/[^a-zàâçéèêëîïôûùüÿœæ']+/);
  let fr = 0, en = 0;
  for (const w of words) {
    if (FR_WORDS.has(w)) fr++;
    if (EN_WORDS.has(w)) en++;
  }
  if (fr + en < 3) return null;
  return fr >= en ? "fr" : "en";
}

/** Nettoie une description : balises HTML, liens Markdown, notes de source d'Open Library. */
export function cleanDescription(raw: string): string {
  let text = raw
    .split(/\n-{3,}/)[0] // Open Library : « ---------- » puis la liste des sources
    .replace(/<br\s*\/?>|<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // [texte](url)
    .replace(/\[([^\]]*)\]\[\d+\]/g, "$1") // [texte][1]
    .replace(/^\s*\[\d+\]:.*$/gm, "") // [1]: http://…
    .replace(/\(\s*(source|from)[^)]*\)\s*$/i, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length > MAX_LENGTH) text = text.slice(0, text.lastIndexOf(" ", MAX_LENGTH)) + "…";
  return text;
}

function candidate(raw: unknown, source: string): Summary | null {
  const value = typeof raw === "string" ? raw : (raw as { value?: unknown } | null)?.value;
  if (typeof value !== "string") return null;
  const text = cleanDescription(value);
  if (text.length < MIN_LENGTH) return null;
  // Ni français ni anglais (ex. résumé néerlandais d'une traduction) : inutile
  const lang = guessLanguage(text);
  return lang ? { text, source, lang } : null;
}

interface GoogleVolume { volumeInfo?: { title?: string; authors?: string[]; description?: string } }

async function fromGoogleBooks(book: Book): Promise<Summary[]> {
  const title = searchableTitle(book.title);
  const author = searchableAuthor(book.author);
  const terms = book.isbn
    ? [`isbn:${book.isbn.replace(/[^0-9X]/gi, "")}`]
    : [`intitle:${title}`, ...(author ? [`inauthor:${author}`] : [])];
  const qs = new URLSearchParams({ q: terms.join(" "), maxResults: "10", printType: "books", langRestrict: "fr" });
  if (GOOGLE_KEY) qs.set("key", GOOGLE_KEY);
  const data = await getJson<{ items?: GoogleVolume[] }>(`${GOOGLE_BOOKS}/volumes?${qs}`);
  return (data?.items ?? [])
    .map((i) => i.volumeInfo ?? {})
    .filter((v) => book.isbn || sameBook(book, v.title, v.authors))
    .map((v) => candidate(v.description, "Google Books"))
    .filter((c): c is Summary => c !== null);
}

interface OpenLibraryDoc { key?: string; title?: string; author_name?: string[] }

async function fromOpenLibrary(book: Book): Promise<Summary[]> {
  const title = searchableTitle(book.title);
  const author = searchableAuthor(book.author);
  const qs = new URLSearchParams({ ...(author ? { title, author } : { title }), fields: "key,title,author_name", limit: "10" });
  const data = await getJson<{ docs?: OpenLibraryDoc[] }>(`${OPENLIBRARY}/search.json?${qs}`);
  const keys = (data?.docs ?? [])
    .filter((d) => d.key && sameBook(book, d.title, d.author_name))
    .map((d) => d.key!)
    .slice(0, 3);
  const out: Summary[] = [];
  for (const key of keys) {
    const work = await getJson<{ description?: unknown }>(`${OPENLIBRARY}${key}.json`);
    const c = candidate(work?.description, "Open Library");
    if (c) out.push(c);
  }
  return out;
}

/** Choisit le meilleur résumé : en français d'abord, puis le plus complet. */
export function pickSummary(candidates: Summary[]): Summary | null {
  const rank = (s: Summary) => (s.lang === "fr" ? 1 : 0);
  return [...candidates].sort((a, b) => rank(b) - rank(a) || b.text.length - a.text.length)[0] ?? null;
}

/** Traduit en français un résumé anglais, si possible ; sinon le renvoie tel quel. */
async function inFrench(book: Book, s: Summary | null): Promise<Summary | null> {
  if (!s || s.lang !== "en") return s;
  const text = await translateSummaryText(book.title, book.author, s.text);
  return text ? { text, source: `${s.source} (traduit)`, lang: "fr" } : s;
}

/** Cherche le résumé d'un livre (Google Books et Open Library), traduit en français si besoin. */
export async function findSummary(book: Book): Promise<Summary | null> {
  const google = await fromGoogleBooks(book);
  // Un résumé français de Google Books suffit : inutile d'interroger Open Library
  if (google.some((s) => s.lang === "fr")) return pickSummary(google);
  return inFrench(book, pickSummary([...google, ...(await fromOpenLibrary(book))]));
}

/**
 * Traduit en français le résumé anglais déjà enregistré d'un livre.
 * Un résumé saisi à la main n'est traduit que sur demande (manual = true).
 */
export async function translateSummary(id: number, { manual = false } = {}): Promise<Book | undefined> {
  const book = getBook(id);
  if (!book?.summary || book.summary_lang !== "en") return book;
  const isManual = book.summary_source === MANUAL_SOURCE;
  if (isManual && !manual) return book;
  const text = await translateSummaryText(book.title, book.author, book.summary);
  if (!text) return book;
  const source = isManual ? MANUAL_SOURCE : `${book.summary_source} (traduit)`;
  db().prepare("UPDATE books SET summary = ?, summary_source = ?, summary_lang = 'fr' WHERE id = ?").run(text, source, id);
  return getBook(id);
}

/** Cherche et enregistre le résumé d'un livre, sauf s'il a été saisi à la main. Renvoie le livre à jour. */
export async function searchSummary(id: number, { force = false } = {}): Promise<Book | undefined> {
  const book = getBook(id);
  if (!book) return undefined;
  if (book.summary_source === MANUAL_SOURCE && book.summary && !force) return book;
  const s = await findSummary(book);
  db().prepare("UPDATE books SET summary = ?, summary_source = ?, summary_lang = ?, summary_status = ? WHERE id = ?")
    .run(s?.text ?? null, s?.source ?? null, s?.lang ?? null, s ? "found" : "absent", id);
  return getBook(id);
}

/** Efface un résumé trouvé automatiquement (le livre a changé d'identité) : il sera recherché à nouveau. */
export const SUMMARY_RESET = { summary: null, summary_source: null, summary_lang: null, summary_status: null } as const;

// ---------- File d'attente en arrière-plan ----------

const queue: number[] = [];
let running = false;

export function queueSummarySearch(...ids: number[]): void {
  if (process.env.RECYBOOK_SUMMARIES === "off") return;
  for (const id of ids) if (!queue.includes(id)) queue.push(id);
  if (!running) void drain();
}

async function drain(): Promise<void> {
  running = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      const book = getBook(id);
      if (book && book.summary_status === null) {
        await searchSummary(id).catch((err) => console.error(`Résumé du livre ${id} :`, err));
        await sleep(DELAY_MS);
      } else if (book?.summary_lang === "en" && book.summary_source !== MANUAL_SOURCE) {
        await translateSummary(id).catch((err) => console.error(`Traduction du résumé du livre ${id} :`, err));
      }
    }
  } finally {
    running = false;
  }
}

/** Livres dont le résumé n'a jamais été cherché, ou est resté en anglais (à traduire). */
export function booksWithoutSummarySearch(): number[] {
  return (db().prepare(
    `SELECT id FROM books WHERE summary_status IS NULL
        OR (summary_lang = 'en' AND summary_source IS NOT ?) ORDER BY id`,
  ).all(MANUAL_SOURCE) as { id: number }[]).map((r) => r.id);
}

// ---------- Ligne de commande ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ids = process.argv.includes("--all")
    ? (db().prepare("SELECT id FROM books ORDER BY id").all() as { id: number }[]).map((r) => r.id)
    : booksWithoutSummarySearch();
  const counts = { fr: 0, en: 0, autre: 0, absent: 0 };
  for (const [i, id] of ids.entries()) {
    const before = getBook(id);
    const book = before?.summary_status === null || process.argv.includes("--all")
      ? await searchSummary(id)
      : await translateSummary(id);
    if (book?.summary_status !== "found") counts.absent++;
    else if (book.summary_lang === "fr") counts.fr++;
    else if (book.summary_lang === "en") counts.en++;
    else counts.autre++;
    process.stderr.write(`\r${i + 1}/${ids.length}`);
    await sleep(DELAY_MS);
  }
  console.log(`\nRésumés : ${counts.fr} en français, ${counts.en} en anglais, ${counts.autre} autres, ${counts.absent} introuvables (sur ${ids.length} livres).`);
}
