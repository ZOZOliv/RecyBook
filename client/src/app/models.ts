export type BookStatus = 'a_verifier' | 'valide';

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
  status: BookStatus;
  is_read: boolean;
  /** Note de 1 à 5 étoiles, null = pas noté. */
  rating: number | null;
  notes: string | null;
  confidence: number | null;
  source_frame: string | null;
  /** URL de la couverture officielle. */
  cover_url: string | null;
  /** null = recherche en attente, found = trouvée, absent = introuvable. */
  cover_status: 'found' | 'absent' | null;
  /** Note moyenne des lecteurs trouvée sur le web (0 à 5). */
  web_rating: number | null;
  web_rating_count: number | null;
  web_rating_source: string | null;
  /** null = recherche en attente, found = trouvée, absent = introuvable. */
  web_rating_status: 'found' | 'absent' | null;
  /** Résumé (trouvé sur le web ou saisi à la main). */
  summary: string | null;
  /** « Google Books », « Open Library » ou « Saisi à la main ». */
  summary_source: string | null;
  summary_lang: 'fr' | 'en' | null;
  /** null = recherche en attente, found = présent, absent = introuvable. */
  summary_status: 'found' | 'absent' | null;
  updated_at: string;
}

/** Champs modifiables d'un livre (création ou édition). */
export type BookDraft = Omit<
  Book,
  | 'id' | 'confidence' | 'source_frame' | 'cover_status' | 'updated_at'
  | 'web_rating' | 'web_rating_count' | 'web_rating_source' | 'web_rating_status'
  | 'summary_source' | 'summary_lang' | 'summary_status'
>;

export interface Stats {
  total: number;
  a_verifier: number;
  lus: number;
  auteurs: number;
  notes: number;
  shelves: string[];
  genres: string[];
}

export interface BookFilters {
  q: string;
  status: string;
  shelf: string;
  genre: string;
  /** '' = toutes, '0' = pas notés, '1'..'5' = au moins N étoiles. */
  min_rating: string;
  sort: 'position' | 'title' | 'author' | 'recent' | 'rating' | 'web_rating';
}

/** Adresse de la couverture servie par RecyBook ; le paramètre force le rechargement après modification. */
export const coverSrc = (book: Book) => `/api/books/${book.id}/cover?v=${encodeURIComponent(book.cover_url ?? '')}`;

/** « 4,3 ★ (15 votes) » ; null si aucune note web. */
export function webRatingLabel(book: Book): string | null {
  if (book.web_rating === null) return null;
  const n = book.web_rating_count ?? 0;
  return `${book.web_rating.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ★ (${n} vote${n > 1 ? 's' : ''})`;
}

export const STATUS_LABELS: Record<BookStatus, string> = {
  a_verifier: 'À vérifier',
  valide: 'Validé',
};
