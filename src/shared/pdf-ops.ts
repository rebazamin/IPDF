/**
 * Rene pdf-lib-operationer, der virker identisk i Electron Main og i browseren.
 * Ingen Node- eller DOM-afhængigheder.
 */
import { EncryptedPDFError, PDFDocument } from 'pdf-lib';

export class PdfOpsError extends Error {
  constructor(
    readonly code: 'PASSWORD_PROTECTED' | 'NOT_A_PDF',
    message: string,
  ) {
    super(message);
    this.name = 'PdfOpsError';
  }
}

export interface NamedPdfBuffer {
  fileName: string;
  data: Uint8Array;
}

async function loadPdf(input: NamedPdfBuffer): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(input.data, { updateMetadata: false });
  } catch (error: unknown) {
    if (error instanceof EncryptedPDFError) {
      throw new PdfOpsError(
        'PASSWORD_PROTECTED',
        `"${input.fileName}" er adgangskodebeskyttet og kan ikke behandles.`,
      );
    }
    throw new PdfOpsError('NOT_A_PDF', `"${input.fileName}" kunne ikke læses som PDF.`);
  }
}

/**
 * Fletter PDF'er i rækkefølge.
 * onFileDone kaldes efter hver fil (bruges til progress).
 */
export async function mergePdfBuffers(
  inputs: readonly NamedPdfBuffer[],
  onFileDone?: (index: number, total: number) => void,
): Promise<Uint8Array> {
  const merged = await PDFDocument.create();
  merged.setProducer('PDF Editor');
  merged.setCreator('PDF Editor');

  for (let i = 0; i < inputs.length; i += 1) {
    const input = inputs[i];
    if (input === undefined) continue;
    const source = await loadPdf(input);
    const pages = await merged.copyPages(source, source.getPageIndices());
    for (const page of pages) merged.addPage(page);
    onFileDone?.(i + 1, inputs.length);
  }

  return merged.save({ useObjectStreams: true });
}

/**
 * Let komprimering uden eksterne værktøjer: genskriver dokumentet med
 * komprimerede object streams. Returnerer originalen,
 * hvis resultatet ikke blev mindre.
 */
export async function compressPdfBuffer(input: NamedPdfBuffer): Promise<Uint8Array> {
  const doc = await loadPdf(input);
  const output = await doc.save({ useObjectStreams: true, addDefaultPage: false });
  return output.byteLength < input.data.byteLength ? output : input.data;
}
