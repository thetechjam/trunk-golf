// Its own file, with no imports, because two very different things need the
// same answer from it: searching the offline course list on the phone
// (snapshot.ts) and telling duplicate courses apart while that list is built
// in Node (snapshotBuild.ts), which can only load a file it can strip the
// types from without resolving anything else.

/** Lowercase, accents off, punctuation to spaces: "Saint-André's" → "saint andre s". */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
