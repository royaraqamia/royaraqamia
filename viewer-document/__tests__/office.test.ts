import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { OFFICE_ENTRY_MAX_BYTES, OfficeReadError, readOfficePreview } from '../office';

async function docxZip(bodyXml: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('word/document.xml', bodyXml);
  return zip.generateAsync({ type: 'uint8array' });
}

describe('local Office preview extraction', () => {
  it('reads docx paragraphs without deleted text or field codes', async () => {
    const xml = `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>
      <w:p><w:r><w:t>Hello </w:t></w:r><w:r><w:t>world</w:t></w:r></w:p>
      <w:p><w:r><w:delText>deleted</w:delText><w:instrText>CODE</w:instrText><w:t>Kept</w:t></w:r></w:p>
    </w:body></w:document>`;
    const bytes = await docxZip(xml);
    const preview = await readOfficePreview(
      bytes,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'memo.docx'
    );
    expect(preview.kind).toBe('docx');
    expect(preview.sections[0]?.paragraphs).toEqual(['Hello world', 'Kept']);
    expect(preview.truncated).toBe(false);
  });

  it('reads shared-string xlsx rows and ignores formula text', async () => {
    const zip = new JSZip();
    zip.file(
      'xl/workbook.xml',
      `<workbook><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>`
    );
    zip.file(
      'xl/_rels/workbook.xml.rels',
      `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`
    );
    zip.file('xl/sharedStrings.xml', `<sst><si><t>Item</t></si><si><t>Total</t></si></sst>`);
    zip.file(
      'xl/worksheets/sheet1.xml',
      `<worksheet><sheetData><row r="1"><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row r="2"><c><f>SUM(B1:B3)</f><v>42</v></c></row></sheetData></worksheet>`
    );
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const preview = await readOfficePreview(
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'book.xlsx'
    );
    expect(preview.kind).toBe('xlsx');
    expect(preview.sections[0]?.title).toBe('Sales');
    expect(preview.sections[0]?.rows).toEqual([['Item', 'Total'], ['42']]);
  });

  it('rejects an entry that inflates past the one-megabyte ceiling', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<w:document>${'x'.repeat(OFFICE_ENTRY_MAX_BYTES + 10)}</w:document>`
    );
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    await expect(
      readOfficePreview(
        bytes,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'big.docx'
      )
    ).rejects.toBeInstanceOf(OfficeReadError);
  });

  it('ignores unread embedded fonts and images in the archive budget', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p><w:r><w:t>Kept</w:t></w:r></w:p></w:body></w:document>`
    );
    zip.file('word/fonts/font1.odttf', new Uint8Array(OFFICE_ENTRY_MAX_BYTES + 1));
    zip.file('word/fonts/font2.odttf', new Uint8Array(OFFICE_ENTRY_MAX_BYTES + 1));
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const preview = await readOfficePreview(
      bytes,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'demo.docx'
    );
    expect(preview.sections[0]?.paragraphs).toEqual(['Kept']);
  });

  it('rejects a malformed zip or missing document part', async () => {
    await expect(
      readOfficePreview(
        new Uint8Array([1, 2, 3]),
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'broken.docx'
      )
    ).rejects.toBeInstanceOf(OfficeReadError);
    const zip = new JSZip();
    zip.file('other.xml', '<x/>');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await expect(
      readOfficePreview(
        bytes,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'missing.docx'
      )
    ).rejects.toBeInstanceOf(OfficeReadError);
  });
});
