import { Component, computed, input, model, signal } from '@angular/core';

/**
 * Note sur 5 étoiles. Cliquer une étoile donne cette note ; recliquer la note actuelle l'efface.
 * Utilisation : <app-star-rating [(rating)]="livre.rating" /> ou (ratingChange) pour enregistrer.
 */
@Component({
  selector: 'app-star-rating',
  template: `
    <span class="stars" role="group" [attr.aria-label]="label()" (pointerleave)="hover.set(0)">
      @for (n of [1, 2, 3, 4, 5]; track n) {
        <button type="button" class="star" [class.on]="n <= shown()"
                [attr.aria-label]="'Noter ' + n + ' sur 5'" [attr.aria-pressed]="n === rating()"
                [title]="n === rating() ? 'Effacer la note' : n + ' / 5'"
                [disabled]="readonly()" (pointerenter)="preview(n, $event)" (click)="set(n)">★</button>
      }
    </span>
  `,
  styles: `
    .stars { display: inline-flex; white-space: nowrap; }
    .star { border: 0; background: none; padding: 0 1px; font-size: 1.15em; line-height: 1;
            color: var(--border); cursor: pointer; }
    .star.on { color: var(--star); }
    .star:disabled { cursor: default; }
    .star:focus-visible { outline: 2px solid var(--accent); border-radius: 3px; }
  `,
})
export class StarRating {
  /** Note de 1 à 5, ou null si le livre n'est pas noté. */
  readonly rating = model<number | null>(null);
  readonly readonly = input(false);

  protected readonly hover = signal(0);
  protected readonly shown = computed(() => this.hover() || this.rating() || 0);
  protected readonly label = computed(() => (this.rating() ? `Note : ${this.rating()} sur 5` : 'Pas encore noté'));

  /** Aperçu au survol, seulement à la souris (sur écran tactile le survol resterait affiché). */
  protected preview(n: number, event: PointerEvent): void {
    if (event.pointerType === 'mouse') this.hover.set(n);
  }

  protected set(n: number): void {
    this.hover.set(0);
    this.rating.set(n === this.rating() ? null : n);
  }
}
