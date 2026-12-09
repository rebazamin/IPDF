/**
 * Katalog over arbejdsområder, Pro-værktøjer og ToolType-værktøjer i IPDF Studio.
 * Ren data – ingen React – så kommandopalet, panel og dock deler samme kilde.
 */
import type { ToolType } from '../../shared/types';
import type { IconName } from './Icon';

export type WorkspaceId = 'pages' | 'edit' | 'review' | 'sign' | 'security' | 'measure' | 'advanced';

export type StudioCommand =
  | 'open'
  | 'save'
  | 'saveAs'
  | 'close'
  | 'merge'
  | 'compress'
  | 'protect'
  | 'ocr'
  | 'showThumbnails'
  | 'rotatePage'
  | 'deletePage'
  | 'toggleTheme'
  | 'toggleGrid'
  | 'toggleRulers'
  | 'toggleSnap'
  | 'measure'
  | 'calibrate'
  | 'createPdf'
  | 'convert';

/** Hvad et værktøj kræver for at kunne bruges. */
export type ToolRequirement = 'document' | 'encrypt' | 'ocr';

export type ToolAction =
  | { kind: 'tool'; tool: ToolType }
  | { kind: 'command'; command: StudioCommand }
  | { kind: 'planned' };

export interface ProTool {
  id: string;
  label: string;
  description: string;
  workspace: WorkspaceId;
  icon: IconName;
  action: ToolAction;
  requires: readonly ToolRequirement[];
  keywords: readonly string[];
}

export interface Workspace {
  id: WorkspaceId;
  label: string;
  icon: IconName;
}

export const WORKSPACES: readonly Workspace[] = [
  { id: 'pages', label: 'Oversigt & Sider', icon: 'pages' },
  { id: 'edit', label: 'Redigering', icon: 'edit' },
  { id: 'review', label: 'Kommentar & Markup', icon: 'comment' },
  { id: 'sign', label: 'Signatur & Formular', icon: 'signature' },
  { id: 'security', label: 'Sikkerhed & OCR', icon: 'shield' },
  { id: 'measure', label: 'Mål & Præcision', icon: 'ruler' },
  { id: 'advanced', label: 'Avanceret / Pro', icon: 'sparkles' },
];

const planned: ToolAction = { kind: 'planned' };
const cmd = (command: StudioCommand): ToolAction => ({ kind: 'command', command });
const tool = (toolType: ToolType): ToolAction => ({ kind: 'tool', tool: toolType });

export const PRO_TOOLS: readonly ProTool[] = [
  // 1. Oversigt & Sider
  { id: 'thumbnails', label: 'Sideminiaturer', description: 'Vis alle sider som miniaturer.', workspace: 'pages', icon: 'pages', action: cmd('showThumbnails'), requires: ['document'], keywords: ['miniature', 'oversigt'] },
  { id: 'organize', label: 'Organiser sider', description: 'Rotér eller slet den aktive side.', workspace: 'pages', icon: 'rotate', action: cmd('rotatePage'), requires: ['document'], keywords: ['roter', 'slet', 'sider'] },
  { id: 'merge', label: 'Kombiner filer', description: 'Flet flere PDF-filer til én.', workspace: 'pages', icon: 'merge', action: cmd('merge'), requires: [], keywords: ['flet', 'saml', 'merge'] },
  { id: 'compare', label: 'Sammenlign filer', description: 'Find forskelle mellem to versioner.', workspace: 'pages', icon: 'pages', action: planned, requires: ['document'], keywords: ['diff', 'forskel'] },

  // 2. Redigering
  { id: 'edit-pdf', label: 'Rediger PDF', description: 'Klik på en tekst for at rette den, eller et tomt sted for ny tekst.', workspace: 'edit', icon: 'text', action: tool('text'), requires: ['document'], keywords: ['tekst', 'rediger'] },
  { id: 'create-pdf', label: 'Opret PDF', description: 'Start et nyt, tomt dokument i valgfri størrelse.', workspace: 'edit', icon: 'file', action: cmd('createPdf'), requires: [], keywords: ['ny', 'tom', 'a4', 'a3', 'a1'] },
  { id: 'convert-to-pdf', label: 'Konvertér til PDF', description: 'Lav PDF fra billeder og Word, Excel og PowerPoint.', workspace: 'edit', icon: 'upload', action: cmd('convert'), requires: [], keywords: ['word', 'excel', 'powerpoint', 'billede', 'jpg', 'png', 'konverter'] },
  { id: 'export-pdf', label: 'Eksportér PDF', description: 'Gem dokumentet et nyt sted.', workspace: 'edit', icon: 'saveAs', action: cmd('saveAs'), requires: ['document'], keywords: ['eksport', 'gem som'] },
  { id: 'compress', label: 'Komprimer PDF', description: 'Gør filen mindre.', workspace: 'edit', icon: 'compress', action: cmd('compress'), requires: ['document'], keywords: ['mindre', 'størrelse', 'optimer'] },
  { id: 'rich-media', label: 'Tilføj rich media', description: 'Indlejr billeder i dokumentet.', workspace: 'edit', icon: 'image', action: tool('image'), requires: ['document'], keywords: ['billede', 'medie'] },

  // 3. Kommentar & Markup
  { id: 'comment', label: 'Tilføj kommentarer', description: 'Fremhæv tekst og skriv noter.', workspace: 'review', icon: 'highlight', action: tool('highlight'), requires: ['document'], keywords: ['note', 'fremhæv', 'markér'] },
  { id: 'stamp', label: 'Tilføj stempel', description: 'Placér et stempel eller logo.', workspace: 'review', icon: 'image', action: tool('image'), requires: ['document'], keywords: ['godkendt', 'stempel'] },
  { id: 'send-review', label: 'Send til kommentering', description: 'Del dokumentet til gennemsyn.', workspace: 'review', icon: 'comment', action: planned, requires: ['document'], keywords: ['del', 'review'] },
  { id: 'ai-assistant', label: 'AI-assistent', description: 'Stil spørgsmål til dokumentet.', workspace: 'review', icon: 'sparkles', action: planned, requires: ['document'], keywords: ['ai', 'spørg'] },
  { id: 'ai-summary', label: 'Generativ oversigt', description: 'Lav et automatisk resumé.', workspace: 'review', icon: 'sparkles', action: planned, requires: ['document'], keywords: ['resume', 'ai'] },

  // 4. Signatur & Formular
  { id: 'fill-sign', label: 'Udfyld og underskriv', description: 'Tegn eller indsæt din underskrift.', workspace: 'sign', icon: 'signature', action: tool('signature'), requires: ['document'], keywords: ['underskrift', 'signer'] },
  { id: 'request-sign', label: 'Anmod om e-signaturer', description: 'Send til underskrift hos andre.', workspace: 'sign', icon: 'signature', action: planned, requires: ['document'], keywords: ['e-signatur', 'send'] },
  { id: 'prepare-form', label: 'Klargør formular', description: 'Tilføj tekstfelter og afkrydsningsfelter.', workspace: 'sign', icon: 'formText', action: tool('form-text'), requires: ['document'], keywords: ['formular', 'felt'] },
  { id: 'certificate', label: 'Brug et certifikat', description: 'Signér digitalt med certifikat.', workspace: 'sign', icon: 'shield', action: planned, requires: ['document'], keywords: ['certifikat', 'digital'] },

  // 5. Sikkerhed & OCR
  { id: 'ocr', label: 'Scan og OCR', description: 'Gør scannede sider søgbare.', workspace: 'security', icon: 'scan', action: cmd('ocr'), requires: ['document', 'ocr'], keywords: ['ocr', 'scan', 'tekstgenkendelse'] },
  { id: 'protect', label: 'Beskyt en PDF', description: 'Kryptér med adgangskode (AES-256).', workspace: 'security', icon: 'lock', action: cmd('protect'), requires: ['document', 'encrypt'], keywords: ['adgangskode', 'krypter', 'lås'] },
  { id: 'redact', label: 'Bortrediger en PDF', description: 'Fjern følsomt indhold permanent.', workspace: 'security', icon: 'redact', action: tool('redact'), requires: ['document'], keywords: ['sværtning', 'skjul', 'gdpr'] },

  // 6. Mål & Præcision
  { id: 'measure', label: 'Mål objekter', description: 'Afstand, omkreds og areal i tegningens målestok.', workspace: 'measure', icon: 'ruler', action: cmd('measure'), requires: ['document'], keywords: ['mål', 'areal', 'afstand', 'omkreds', 'm2'] },
  { id: 'rulers', label: 'Linealer', description: 'Vis linealer i tegningens målestok langs siderne.', workspace: 'measure', icon: 'ruler', action: cmd('toggleRulers'), requires: ['document'], keywords: ['lineal', 'hjælpelinje'] },
  { id: 'grid', label: 'Gitter', description: 'Vis et gitter i tegningens målestok over siderne.', workspace: 'measure', icon: 'pages', action: cmd('toggleGrid'), requires: ['document'], keywords: ['gitter', 'raster'] },
  { id: 'guides-snap', label: 'Hjælpelinjer & snap', description: 'Træk hjælpelinjer fra linealerne. Snap til punkter, linjer og gitter.', workspace: 'measure', icon: 'ruler', action: cmd('toggleSnap'), requires: ['document'], keywords: ['hjælpelinje', 'snap'] },
  { id: 'scale', label: 'Målestok-kalibrering', description: 'Klik to punkter med kendt afstand og angiv længden.', workspace: 'measure', icon: 'ruler', action: cmd('calibrate'), requires: ['document'], keywords: ['målestok', 'skala', '1:100', 'kalibrer'] },

  // 7. Avanceret / Pro
  { id: 'print-production', label: 'Printproduktion', description: 'Forhåndsvis output og farveadskillelse.', workspace: 'advanced', icon: 'file', action: planned, requires: ['document'], keywords: ['tryk', 'print'] },
  { id: 'accessibility', label: 'Klargør til tilgængelighed', description: 'Tjek tags og læserækkefølge.', workspace: 'advanced', icon: 'check', action: planned, requires: ['document'], keywords: ['tilgængelighed', 'wcag'] },
  { id: 'standards', label: 'Anvend PDF-standarder', description: 'Konvertér til PDF/A eller PDF/X.', workspace: 'advanced', icon: 'check', action: planned, requires: ['document'], keywords: ['pdf/a', 'arkiv'] },
  { id: 'search-index', label: 'Tilføj søgeindeks', description: 'Indeksér til hurtig søgning.', workspace: 'advanced', icon: 'search', action: planned, requires: ['document'], keywords: ['indeks', 'søg'] },
  { id: 'guided-actions', label: 'Brug guidede handlinger', description: 'Kør flere trin på mange filer.', workspace: 'advanced', icon: 'sparkles', action: planned, requires: [], keywords: ['batch', 'automatisering'] },
  { id: 'javascript', label: 'Brug JavaScript', description: 'Tilføj scripts til formularer.', workspace: 'advanced', icon: 'command', action: planned, requires: ['document'], keywords: ['script', 'js'] },
  { id: 'custom-tool', label: 'Opret brugerdefineret værktøj', description: 'Saml egne trin i ét værktøj.', workspace: 'advanced', icon: 'sparkles', action: planned, requires: [], keywords: ['egen', 'værktøj'] },
];

export interface DockTool {
  tool: ToolType;
  label: string;
  icon: IconName;
  shortcut: string;
}

/** Alle ToolType-værdier fra src/shared/types.ts, i dock-rækkefølge. */
export const DOCK_TOOLS: readonly DockTool[] = [
  { tool: 'select', label: 'Markér', icon: 'cursor', shortcut: 'V' },
  { tool: 'text', label: 'Tekst', icon: 'text', shortcut: 'T' },
  { tool: 'highlight', label: 'Fremhæv', icon: 'highlight', shortcut: 'H' },
  { tool: 'draw', label: 'Tegn', icon: 'pen', shortcut: 'D' },
  { tool: 'signature', label: 'Underskrift', icon: 'signature', shortcut: 'S' },
  { tool: 'image', label: 'Billede', icon: 'image', shortcut: 'I' },
  { tool: 'redact', label: 'Bortredigér', icon: 'redact', shortcut: 'R' },
  { tool: 'form-text', label: 'Tekstfelt', icon: 'formText', shortcut: 'F' },
  { tool: 'form-checkbox', label: 'Afkrydsningsfelt', icon: 'checkbox', shortcut: 'C' },
];

export function dockToolLabel(toolType: ToolType): string {
  return DOCK_TOOLS.find((entry) => entry.tool === toolType)?.label ?? toolType;
}

export interface AvailabilityContext {
  hasDocument: boolean;
  canEncrypt: boolean;
  canRunOcr: boolean;
  isDesktop: boolean;
}

export interface Availability {
  enabled: boolean;
  /** Forklaring til tooltip, når værktøjet er deaktiveret. */
  reason: string | null;
  planned: boolean;
}

export function getToolAvailability(proTool: ProTool, context: AvailabilityContext): Availability {
  if (proTool.action.kind === 'planned') {
    return { enabled: false, reason: 'Kommer i en senere version.', planned: true };
  }
  if (proTool.requires.includes('encrypt') && !context.canEncrypt) {
    return {
      enabled: false,
      planned: false,
      reason: context.isDesktop
        ? 'Kræver QPDF 11.7+ installeret på computeren.'
        : 'Kun i desktop-appen (kræver QPDF).',
    };
  }
  if (proTool.requires.includes('ocr') && !context.canRunOcr) {
    return {
      enabled: false,
      planned: false,
      reason: context.isDesktop
        ? 'Kræver OCRmyPDF og Tesseract installeret på computeren.'
        : 'Kun i desktop-appen (kræver OCRmyPDF).',
    };
  }
  if (proTool.requires.includes('document') && !context.hasDocument) {
    return { enabled: false, planned: false, reason: 'Åbn en PDF først.' };
  }
  return { enabled: true, reason: null, planned: false };
}

export function cx(...classes: ReadonlyArray<string | false | null | undefined>): string {
  return classes.filter((value): value is string => typeof value === 'string' && value.length > 0).join(' ');
}
