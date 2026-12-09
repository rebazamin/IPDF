/**
 * Fonte til tekstredigering.
 *
 * - Tre standardfonte (Helvetica, Times, Courier) gemmes som rigtig, søgbar
 *   PDF-tekst med PDF'ens indbyggede standardfonte.
 * - "Original"-fonte er de fonte, der er indlejret i den åbnede PDF. De vises
 *   præcis som i dokumentet og gemmes som skarpt billede (216 dpi), fordi
 *   indlejrede fonte ofte kun indeholder de tegn, dokumentet bruger.
 */
import { StandardFonts } from 'pdf-lib';
import type { PdfAnnotation } from '../../shared/types';

export type StandardFamily = 'Helvetica' | 'Times' | 'Courier';

export const STANDARD_FAMILIES: ReadonlyArray<{ id: StandardFamily; label: string; css: string }> = [
  { id: 'Helvetica', label: 'Helvetica / Arial', css: 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif' },
  { id: 'Times', label: 'Times New Roman', css: '"Times New Roman", Times, "Liberation Serif", "Nimbus Roman", serif' },
  { id: 'Courier', label: 'Courier', css: '"Courier New", Courier, "Liberation Mono", "Nimbus Mono PS", monospace' },
];

const EMBEDDED_PREFIX = 'embedded:';

interface EmbeddedFont {
  /** PDF-navnet uden subset-præfiks, fx "Calibri-Bold". */
  name: string;
  /** CSS-familie for den registrerede FontFace. */
  family: string;
  /** Tegn, som dokumentet bruger med fonten (indlejrede fonte er ofte subsets). */
  chars: Set<string>;
  /** Nærmeste standardfont, hvis et tegn mangler. */
  fallback: StandardFamily;
  bold: boolean;
  italic: boolean;
}

const embedded = new Map<string, EmbeddedFont>();

export function isEmbeddedFamily(fontFamily: string | undefined): boolean {
  return fontFamily?.startsWith(EMBEDDED_PREFIX) ?? false;
}

export function embeddedFont(fontFamily: string | undefined): EmbeddedFont | null {
  if (!isEmbeddedFamily(fontFamily)) return null;
  return embedded.get(fontFamily!.slice(EMBEDDED_PREFIX.length)) ?? null;
}

/** Fjerner subset-præfikset ("ABCDEF+Calibri-Bold" → "Calibri-Bold"). */
export function cleanFontName(name: string): string {
  return name.replace(/^[A-Z]{6}\+/, '').replace(/,/g, '-');
}

export interface FontTraits {
  family: StandardFamily;
  bold: boolean;
  italic: boolean;
}

/** Gætter nærmeste standardfont og stil ud fra fontens navn. */
export function traitsFromName(rawName: string, flags: { bold?: boolean; italic?: boolean } = {}): FontTraits {
  const name = cleanFontName(rawName).toLowerCase();
  const family: StandardFamily = /courier|mono|consol|menlo|code/.test(name)
    ? 'Courier'
    : /times|roman|serif(?!.*sans)|georgia|garamond|cambria|book|minion|palatino|baskerville/.test(name) && !/sans/.test(name)
      ? 'Times'
      : 'Helvetica';
  return {
    family,
    bold: flags.bold === true || /bold|black|heavy|semibold|demi|w[6-9]/.test(name),
    italic: flags.italic === true || /italic|oblique|kursiv/.test(name),
  };
}

let counter = 0;

/** Registrerer en indlejret font som FontFace, så den kan vises og tegnes på canvas. */
export async function registerEmbeddedFont(
  rawName: string,
  data: Uint8Array,
  chars: Iterable<string>,
  flags: { bold?: boolean; italic?: boolean } = {},
): Promise<string | null> {
  const name = cleanFontName(rawName);
  const existing = embedded.get(name);
  if (existing) {
    for (const c of chars) existing.chars.add(c);
    return EMBEDDED_PREFIX + name;
  }
  try {
    counter += 1;
    const family = `ipdf-font-${counter}`;
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const face = new FontFace(family, copy.buffer);
    await face.load();
    document.fonts.add(face);
    const traits = traitsFromName(rawName, flags);
    embedded.set(name, { name, family, chars: new Set(chars), fallback: traits.family, bold: traits.bold, italic: traits.italic });
    return EMBEDDED_PREFIX + name;
  } catch {
    return null;
  }
}

export function isStandardFamily(value: string | undefined): value is StandardFamily {
  return value === 'Helvetica' || value === 'Times' || value === 'Courier';
}

/** CSS font-family til visning og canvas. */
export function cssFamily(fontFamily: string | undefined): string {
  const font = embeddedFont(fontFamily);
  if (font) {
    const fallback = STANDARD_FAMILIES.find((f) => f.id === font.fallback)!.css;
    return `"${font.family}", ${fallback}`;
  }
  const standard = STANDARD_FAMILIES.find((f) => f.id === fontFamily);
  if (standard) return standard.css;
  return fontFamily && fontFamily.length > 0 ? fontFamily : STANDARD_FAMILIES[0]!.css;
}

export function fontLabel(fontFamily: string | undefined): string {
  const font = embeddedFont(fontFamily);
  if (font) return `Original: ${font.name}`;
  return STANDARD_FAMILIES.find((f) => f.id === fontFamily)?.label ?? 'Helvetica / Arial';
}

/** Tegn i teksten, som den indlejrede font sandsynligvis ikke har. */
export function missingChars(fontFamily: string | undefined, text: string): string[] {
  const font = embeddedFont(fontFamily);
  if (!font) return [];
  return [...new Set(Array.from(text))].filter((c) => !/\s/.test(c) && !font.chars.has(c));
}

/** Standardfont at falde tilbage til for en annotation. */
export function fallbackFamily(fontFamily: string | undefined): StandardFamily {
  const font = embeddedFont(fontFamily);
  if (font) return font.fallback;
  return isStandardFamily(fontFamily) ? fontFamily : 'Helvetica';
}

/** pdf-lib-standardfont til vektor-eksport, eller null hvis teksten skal tegnes som billede. */
export function pdfStandardFont(a: Pick<PdfAnnotation, 'fontFamily' | 'fontWeight' | 'fontStyle'>): StandardFonts | null {
  if (isEmbeddedFamily(a.fontFamily)) return null;
  const family = !a.fontFamily || a.fontFamily === 'sans-serif' ? 'Helvetica' : a.fontFamily;
  if (!isStandardFamily(family)) return null;
  const bold = a.fontWeight === 'bold';
  const italic = a.fontStyle === 'italic';
  switch (family) {
    case 'Helvetica':
      return bold ? (italic ? StandardFonts.HelveticaBoldOblique : StandardFonts.HelveticaBold) : italic ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica;
    case 'Times':
      return bold ? (italic ? StandardFonts.TimesRomanBoldItalic : StandardFonts.TimesRomanBold) : italic ? StandardFonts.TimesRomanItalic : StandardFonts.TimesRoman;
    case 'Courier':
      return bold ? (italic ? StandardFonts.CourierBoldOblique : StandardFonts.CourierBold) : italic ? StandardFonts.CourierOblique : StandardFonts.Courier;
  }
}

/** CSS-fontstreng til canvas (størrelse i pixels). */
export function canvasFont(a: Pick<PdfAnnotation, 'fontFamily' | 'fontWeight' | 'fontStyle'>, sizePx: number): string {
  return `${a.fontStyle === 'italic' ? 'italic ' : ''}${a.fontWeight === 'bold' ? 'bold ' : ''}${sizePx}px ${cssFamily(a.fontFamily)}`;
}

/** Fælles tekstlayout for visning, editor og eksport (alle mål i lagrede punkter). */
export const LINE_HEIGHT = 1.2;
export const ASCENT = 0.86;

export function textPadding(a: Pick<PdfAnnotation, 'background'>): number {
  // Erstatninger af eksisterende tekst starter præcis hvor originalen startede.
  return a.background ? 1 : 2;
}

export function baselineOffset(size: number, lineIndex: number, a: Pick<PdfAnnotation, 'background'>): number {
  return textPadding(a) / 2 + size * (ASCENT + lineIndex * LINE_HEIGHT);
}
