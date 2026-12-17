import { extractText, getDocumentProxy } from 'unpdf';

export const PDF_MAGIC = '%PDF-';

/** 파일 앞 5바이트가 `%PDF-`인지 (확장자·Content-Type은 믿지 않는다). */
export function hasPdfMagic(buffer: Buffer): boolean {
  return (
    buffer.length >= PDF_MAGIC.length && buffer.subarray(0, 5).toString('latin1') === PDF_MAGIC
  );
}

/** PDF에서 텍스트를 뽑는다 (순수 JS, 페이지 사이는 빈 줄). 못 읽으면 예외. */
export async function extractPdfText(buffer: Buffer): Promise<string> {
  const doc = await getDocumentProxy(new Uint8Array(buffer));
  try {
    const { text } = await extractText(doc, { mergePages: false });
    return text
      .map((page) => page.trim())
      .filter((page) => page !== '')
      .join('\n\n');
  } finally {
    await doc.cleanup?.();
  }
}
