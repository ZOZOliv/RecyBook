import { Component, ElementRef, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../api.service';
import { Book, BookDraft, coverSrc, webRatingLabel } from '../models';
import { StarRating } from '../star-rating/star-rating';

const EMPTY: BookDraft = {
  title: '', author: null, publisher: null, year: null, isbn: null, genre: null, language: null,
  shelf: null, position: null, status: 'valide', is_read: false, rating: null, notes: null, cover_url: null, summary: null,
};

/** Fiche d'un livre (ajout / modification / suppression) dans une boîte de dialogue native. */
@Component({
  selector: 'app-book-dialog',
  imports: [FormsModule, StarRating],
  templateUrl: './book-dialog.html',
})
export class BookDialog {
  private readonly api = inject(ApiService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  /** Livre à modifier, ou null pour un ajout. */
  readonly book = input<Book | null>(null);
  /** Émis à la fermeture ; true si la base a été modifiée. */
  readonly closed = output<boolean>();

  protected draft: BookDraft = { ...EMPTY };
  protected readonly saving = signal(false);
  protected readonly coverSrc = coverSrc;
  protected readonly webRatingLabel = webRatingLabel;
  protected readonly searchingRating = signal(false);
  protected readonly searchingSummary = signal(false);
  protected readonly translating = signal(false);
  /** Livre affiché, mis à jour après une recherche de couverture. */
  protected readonly current = signal<Book | null>(null);
  protected readonly searching = signal(false);
  /** true si la base a changé (ex. couverture trouvée) même sans enregistrer. */
  private changed = false;
  protected readonly error = signal<string | null>(null);

  constructor() {
    afterNextRender(() => {
      const book = this.book();
      if (book) {
        this.current.set(book);
        const {
          id: _id, confidence: _c, source_frame: _s, cover_status: _cs, updated_at: _u,
          web_rating: _w, web_rating_count: _wc, web_rating_source: _ws, web_rating_status: _wst,
          summary_source: _ss, summary_lang: _sl, summary_status: _sst, ...fields
        } = book;
        this.draft = { ...EMPTY, ...fields };
      }
      this.dialog().nativeElement.showModal();
    });
  }

  /** Les champs vides sont envoyés comme null. */
  private payload(): Partial<BookDraft> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(this.draft)) {
      out[key] = typeof value === 'string' ? value.trim() || null : value ?? null;
    }
    return out as Partial<BookDraft>;
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      const book = this.book();
      if (book) await this.api.updateBook(book.id, this.payload());
      else await this.api.createBook(this.payload());
      this.close(true);
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.saving.set(false);
    }
  }

  protected async searchCover(): Promise<void> {
    const book = this.book();
    if (!book) return;
    this.searching.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.searchCover(book.id);
      this.current.set(updated);
      this.draft.cover_url = updated.cover_url;
      this.changed = true;
      if (updated.cover_status !== 'found') this.error.set('Aucune couverture trouvée pour ce livre.');
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.searching.set(false);
    }
  }

  protected async searchWebRating(): Promise<void> {
    const book = this.book();
    if (!book) return;
    this.searchingRating.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.searchWebRating(book.id);
      this.current.set(updated);
      this.changed = true;
      if (updated.web_rating_status !== 'found') this.error.set('Aucune note de lecteurs trouvée pour ce livre.');
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.searchingRating.set(false);
    }
  }

  protected async searchSummary(): Promise<void> {
    const book = this.book();
    if (!book) return;
    if (this.draft.summary && this.current()?.summary_source === 'Saisi à la main'
        && !confirm('Remplacer le résumé saisi à la main par celui trouvé sur le web ?')) return;
    this.searchingSummary.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.searchSummary(book.id);
      this.current.set(updated);
      this.draft.summary = updated.summary;
      this.changed = true;
      if (updated.summary_status !== 'found') this.error.set('Aucun résumé trouvé pour ce livre.');
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.searchingSummary.set(false);
    }
  }

  protected async translateSummary(): Promise<void> {
    const book = this.book();
    if (!book) return;
    this.translating.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.translateSummary(book.id);
      this.current.set(updated);
      this.draft.summary = updated.summary;
      this.changed = true;
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.translating.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const book = this.book();
    if (!book || !confirm('Supprimer ce livre ?')) return;
    await this.api.deleteBook(book.id);
    this.close(true);
  }

  protected close(changed = false): void {
    this.dialog().nativeElement.close();
    this.closed.emit(changed || this.changed);
  }
}
