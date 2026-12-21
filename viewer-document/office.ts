import JSZip, { type JSZipObject } from 'jszip';
import { SaxesParser, type SaxesTagPlain } from 'saxes';

export const OFFICE_TEXT_MAX = 100_000;
export const OFFICE_ENTRY_MAX_BYTES = 1024 * 1024;
export const OFFICE_ARCHIVE_MAX_BYTES = 2 * 1024 * 1024;
export const OFFICE_ENTRIES_MAX = 2_000;
export const OFFICE_SHEETS_MAX = 5;
export const OFFICE_SLIDES_MAX = 20;

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  content: Array<XmlNode | string>;
}

export interface OfficeSection {
  title: string;
  paragraphs: string[];
  rows?: string[][];
}

export interface OfficePreview {
  kind: 'docx' | 'xlsx' | 'pptx' | 'ods';
  sections: OfficeSection[];
  truncated: boolean;
}

export class OfficeReadError extends Error {
  constructor() {
    super('office document could not be read');
    this.name = 'OfficeReadError';
  }
}

class Words {
  private pieces: string[] = [];
  private length = 0;
  truncated = false;

  push(...values: string[]): void {
    for (const value of values) {
      if (this.truncated || !value) continue;
      const room = OFFICE_TEXT_MAX - this.length;
      if (room <= 0) {
        this.truncated = true;
        return;
      }
      if (value.length > room) {
        this.pieces.push(value.slice(0, room));
        this.length = OFFICE_TEXT_MAX;
        this.truncated = true;
        return;
      }
      this.pieces.push(value);
      this.length += value.length;
    }
  }

  text(): string {
    return this.pieces.join('');
  }
}

class ArchiveBudget {
  total = 0;
  entries = 0;
}

const local = (name: string): string => name.slice(name.lastIndexOf(':') + 1);

function attributesOf(attributes: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'xmlns' || key.startsWith('xmlns:')) continue;
    out[local(key)] = value;
  }
  return out;
}

function parseXml(xml: string): XmlNode {
  const root: XmlNode = { tag: '#root', attrs: {}, content: [] };
  const stack: XmlNode[] = [root];
  let broken = false;
  let nodes = 0;
  const parser = new SaxesParser();
  parser.on('error', () => {
    broken = true;
  });
  parser.on('opentag', (tag: SaxesTagPlain) => {
    nodes += 1;
    if (nodes > 150_000) {
      broken = true;
      return;
    }
    const node: XmlNode = {
      tag: local(tag.name),
      attrs: attributesOf(tag.attributes),
      content: [],
    };
    stack[stack.length - 1]?.content.push(node);
    stack.push(node);
  });
  parser.on('text', (text: string) => {
    if (text) stack[stack.length - 1]?.content.push(text);
  });
  parser.on('cdata', (text: string) => {
    if (text) stack[stack.length - 1]?.content.push(text);
  });
  parser.on('closetag', () => {
    if (stack.length > 1) stack.pop();
  });
  try {
    parser.write(xml).close();
  } catch {
    broken = true;
  }
  if (broken || stack.length !== 1) throw new OfficeReadError();
  return root;
}

function collect(nodes: Array<XmlNode | string>, tag: string): XmlNode[] {
  const found: XmlNode[] = [];
  const visit = (node: XmlNode | string): void => {
    if (typeof node === 'string') return;
    if (node.tag === tag) found.push(node);
    for (const child of node.content) visit(child);
  };
  for (const node of nodes) visit(node);
  return found;
}

function elementText(nodes: Array<XmlNode | string>): string {
  let out = '';
  for (const node of nodes) {
    out += typeof node === 'string' ? node : elementText(node.content);
  }
  return out;
}

function entrySize(entry: JSZipObject): number {
  const internal = entry as unknown as { _data?: { uncompressedSize?: number } };
  const size = internal._data?.uncompressedSize;
  return typeof size === 'number' && Number.isFinite(size) ? size : 0;
}

async function openZip(bytes: Uint8Array): Promise<{ zip: JSZip; budget: ArchiveBudget }> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new OfficeReadError();
  }
  const budget = new ArchiveBudget();
  const entries = Object.keys(zip.files);
  if (entries.length > OFFICE_ENTRIES_MAX) throw new OfficeReadError();
  budget.entries = entries.length;
  for (const path of entries) {
    const entry = zip.files[path];
    if (!entry || entry.dir) continue;
    const size = entrySize(entry);
    if (size > OFFICE_ENTRY_MAX_BYTES) throw new OfficeReadError();
    budget.total += size;
    if (budget.total > OFFICE_ARCHIVE_MAX_BYTES) throw new OfficeReadError();
  }
  return { zip, budget };
}

async function readEntry(zip: JSZip, budget: ArchiveBudget, path: string): Promise<string | null> {
  const entry = zip.file(path);
  if (!entry) return null;
  const size = entrySize(entry);
  if (size > OFFICE_ENTRY_MAX_BYTES) throw new OfficeReadError();
  let text: string;
  try {
    text = await entry.async('string');
  } catch {
    throw new OfficeReadError();
  }
  if (text.length > OFFICE_ENTRY_MAX_BYTES) throw new OfficeReadError();
  if (size === 0) {
    budget.total += text.length;
    if (budget.total > OFFICE_ARCHIVE_MAX_BYTES) throw new OfficeReadError();
  }
  return text;
}

export async function readOfficePreview(
  bytes: Uint8Array,
  mime: string,
  name: string
): Promise<OfficePreview> {
  const extension = name.toLowerCase().replace(/^\./, '');
  const kind =
    extension === 'docx' || mime.includes('wordprocessingml')
      ? 'docx'
      : extension === 'pptx' || mime.includes('presentationml')
        ? 'pptx'
        : extension === 'ods' || mime.includes('opendocument')
          ? 'ods'
          : 'xlsx';
  const { zip, budget } = await openZip(bytes);
  if (kind === 'docx') return readDocx(zip, budget);
  if (kind === 'pptx') return readPptx(zip, budget);
  if (kind === 'ods') return readOds(zip, budget);
  return readXlsx(zip, budget);
}

async function readDocx(zip: JSZip, budget: ArchiveBudget): Promise<OfficePreview> {
  const xml = await readEntry(zip, budget, 'word/document.xml');
  if (xml === null) throw new OfficeReadError();
  const root = parseXml(xml);
  const words = new Words();
  const lines: string[] = [];
  const paragraphs = collect([root], 'p');
  for (const paragraph of paragraphs) {
    if (words.truncated) break;
    const line = docxParagraphText(paragraph)
      .replace(/[ \t]+/g, ' ')
      .trim();
    if (line) {
      lines.push(line);
      words.push(line, '\n');
    }
  }
  return { kind: 'docx', sections: [{ title: '', paragraphs: lines }], truncated: words.truncated };
}

function docxParagraphText(node: XmlNode): string {
  let out = '';
  const walk = (current: XmlNode | string, skipped: boolean): void => {
    if (typeof current === 'string') {
      if (!skipped) out += current;
      return;
    }
    if (current.tag === 'delText' || current.tag === 'instrText') return;
    if (current.tag === 'tab') {
      out += '\t';
      return;
    }
    if (current.tag === 'br' || current.tag === 'cr') {
      out += '\n';
      return;
    }
    for (const child of current.content) walk(child, skipped);
  };
  for (const child of node.content) walk(child, false);
  return out;
}

function xlsxCellValue(cell: XmlNode, shared: string[]): string {
  const type = cell.attrs.t;
  if (type === 'inlineStr') {
    return collect(cell.content, 'is')
      .map((entry) => elementText(entry.content))
      .join('');
  }
  const value = collect(cell.content, 'v')
    .map((entry) => elementText(entry.content))
    .join('');
  if (type === 's') return shared[Number(value)] ?? '';
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE';
  return value;
}

async function readXlsx(zip: JSZip, budget: ArchiveBudget): Promise<OfficePreview> {
  const workbook = await readEntry(zip, budget, 'xl/workbook.xml');
  const rels = await readEntry(zip, budget, 'xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw new OfficeReadError();
  const targets = new Map<string, string>();
  for (const relation of collect([parseXml(rels)], 'Relationship')) {
    const id = relation.attrs.Id;
    const target = relation.attrs.Target;
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const sharedXml = await readEntry(zip, budget, 'xl/sharedStrings.xml');
  const shared =
    sharedXml === null
      ? []
      : collect([parseXml(sharedXml)], 'si').map((entry) => elementText(entry.content));
  const sheets = collect([parseXml(workbook)], 'sheet');
  const sections: OfficeSection[] = [];
  const words = new Words();
  for (const [index, sheet] of sheets.slice(0, OFFICE_SHEETS_MAX).entries()) {
    if (words.truncated) break;
    const path = targets.get(sheet.attrs.id ?? '') ?? `xl/worksheets/sheet${index + 1}.xml`;
    const xml = await readEntry(zip, budget, path);
    if (!xml) continue;
    const rows: string[][] = [];
    for (const row of collect([parseXml(xml)], 'row')) {
      if (words.truncated) break;
      const cells: string[] = [];
      for (const cell of collect(row.content, 'c')) {
        const value = xlsxCellValue(cell, shared).trim();
        if (value) cells.push(value);
      }
      if (cells.length > 0) {
        rows.push(cells);
        words.push(cells.join(' | '), '\n');
      }
    }
    sections.push({ title: sheet.attrs.name ?? `Sheet${index + 1}`, paragraphs: [], rows });
  }
  return {
    kind: 'xlsx',
    sections,
    truncated: words.truncated || sheets.length > OFFICE_SHEETS_MAX,
  };
}

async function readOds(zip: JSZip, budget: ArchiveBudget): Promise<OfficePreview> {
  const xml = await readEntry(zip, budget, 'content.xml');
  if (xml === null) throw new OfficeReadError();
  const root = parseXml(xml);
  const tables = collect([root], 'table');
  const sections: OfficeSection[] = [];
  const words = new Words();
  for (const [index, table] of tables.slice(0, OFFICE_SHEETS_MAX).entries()) {
    if (words.truncated) break;
    const rows: string[][] = [];
    for (const row of collect(table.content, 'table-row')) {
      if (words.truncated) break;
      const cells: string[] = [];
      for (const cell of collect(row.content, 'table-cell')) {
        const paragraphs = collect(cell.content, 'p').map((entry) => elementText(entry.content));
        const value = (paragraphs.join(' ') || elementText(cell.content))
          .replace(/\s+/g, ' ')
          .trim();
        if (value) cells.push(value);
      }
      if (cells.length > 0) {
        rows.push(cells);
        words.push(cells.join(' | '), '\n');
      }
    }
    sections.push({ title: table.attrs.name ?? `Sheet${index + 1}`, paragraphs: [], rows });
  }
  return {
    kind: 'ods',
    sections,
    truncated: words.truncated || tables.length > OFFICE_SHEETS_MAX,
  };
}

async function readPptx(zip: JSZip, budget: ArchiveBudget): Promise<OfficePreview> {
  const paths = Object.keys(zip.files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((a, b) => {
      const left = Number(/slide(\d+)\.xml$/.exec(a)?.[1] ?? 0);
      const right = Number(/slide(\d+)\.xml$/.exec(b)?.[1] ?? 0);
      return left - right;
    });
  if (paths.length === 0) throw new OfficeReadError();
  const words = new Words();
  const sections: OfficeSection[] = [];
  for (const [index, path] of paths.slice(0, OFFICE_SLIDES_MAX).entries()) {
    if (words.truncated) break;
    const xml = await readEntry(zip, budget, path);
    if (!xml) continue;
    const root = parseXml(xml);
    const lines: string[] = [];
    for (const paragraph of collect([root], 'p')) {
      if (words.truncated) break;
      const text = collect(paragraph.content, 't')
        .map((entry) => elementText(entry.content))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) {
        lines.push(text);
        words.push(text, '\n');
      }
    }
    sections.push({ title: `Slide ${index + 1}`, paragraphs: lines });
  }
  return {
    kind: 'pptx',
    sections,
    truncated: words.truncated || paths.length > OFFICE_SLIDES_MAX,
  };
}
