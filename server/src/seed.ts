/**
 * Charge dans la base les livres déjà identifiés depuis les vidéos des meubles (npm run seed).
 * Chaque meuble a son fichier seed/meubleN.json et ses images seed/frames/meubleN_XX.jpg.
 * Un livre déjà présent (même titre, auteur et éditeur) n'est pas ajouté une seconde fois :
 * relancer la commande après l'ajout d'un meuble ajoute seulement ses livres.
 * Options :
 *   --if-empty : ne fait rien si la base contient déjà des livres (démarrage du conteneur Docker) ;
 *   --replace  : supprime tous les livres existants (et les couvertures en cache) avant de charger.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COVERS_DIR, db, findDuplicate, FRAMES_DIR, insertBook, ROOT, type BookInput } from "./db.js";

const SEED_DIR = path.join(ROOT, "seed");

/** Fichiers seed/meubleN.json, dans l'ordre des meubles. */
export function seedFiles(): string[] {
  return fs.readdirSync(SEED_DIR)
    .filter((f) => /^meuble\d+\.json$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))
    .map((f) => path.join(SEED_DIR, f));
}

/** Vide la base : livres, couvertures téléchargées et images des anciens imports. */
export function clearBooks() {
  const removed = Number(db().prepare("DELETE FROM books").run().changes);
  fs.rmSync(COVERS_DIR, { recursive: true, force: true });
  fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
  return removed;
}

export function loadSeed(seedFile: string) {
  const tag = path.basename(seedFile, ".json");
  const data = JSON.parse(fs.readFileSync(seedFile, "utf-8")) as { books: BookInput[] };
  const dest = path.join(FRAMES_DIR, tag);
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(path.join(SEED_DIR, "frames"))) {
    if (f.startsWith(`${tag}_`) && f.endsWith(".jpg")) {
      fs.copyFileSync(path.join(SEED_DIR, "frames", f), path.join(dest, f));
    }
  }
  let added = 0;
  let skipped = 0;
  for (const book of data.books) {
    if (findDuplicate(book.title, book.author, book.publisher)) {
      skipped++;
      continue;
    }
    insertBook({
      ...book,
      source_frame: book.source_frame ? `${tag}/${book.source_frame}` : null,
      status: "a_verifier",
    });
    added++;
  }
  return { added, skipped };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const count = Number((db().prepare("SELECT COUNT(*) AS n FROM books").get() as { n: number }).n);
  if (process.argv.includes("--if-empty") && count > 0) {
    console.log(`Base déjà initialisée (${count} livres), rien à charger.`);
  } else {
    const removed = process.argv.includes("--replace") ? clearBooks() : 0;
    if (removed) console.log(`${removed} livres supprimés.`);
    for (const file of seedFiles()) {
      const { added, skipped } = loadSeed(file);
      console.log(`${path.basename(file, ".json")} : ${added} ajoutés, ${skipped} déjà présents.`);
    }
  }
}
