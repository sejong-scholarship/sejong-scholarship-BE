import { makePdf } from '../../../test/pdf-fixture.js';
import { extractPdfText, hasPdfMagic } from './pdf-text.js';

describe('pdf-text', () => {
  it('매직바이트 %PDF- 확인', () => {
    expect(hasPdfMagic(makePdf(['x']))).toBe(true);
    expect(hasPdfMagic(Buffer.from('<html>%PDF-</html>'))).toBe(false);
    expect(hasPdfMagic(Buffer.from('%PD'))).toBe(false);
    expect(hasPdfMagic(Buffer.alloc(0))).toBe(false);
  });

  it('텍스트를 줄 단위로 추출', async () => {
    const text = await extractPdfText(makePdf(['Scholarship 300', 'Deadline 2027-01-31']));
    expect(text).toBe('Scholarship 300\nDeadline 2027-01-31');
  });

  it('깨진 PDF는 예외', async () => {
    await expect(extractPdfText(Buffer.from('%PDF-1.4\ngarbage'))).rejects.toThrow();
  });
});
