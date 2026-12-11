import iconv from 'iconv-lite';

/** Кодировки, которые понимает разбор csv. */
export const CSV_ENCODINGS = ['utf-8', 'utf-16le', 'windows-1251'] as const;
export type CsvEncoding = (typeof CSV_ENCODINGS)[number];

export interface DecodedCsv {
    text: string;
    encoding: CsvEncoding;
}

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];

const startsWith = (buffer: Buffer, bytes: readonly number[]): boolean =>
    buffer.length >= bytes.length && bytes.every((b, i) => buffer[i] === b);

/**
 * Текст csv из байтов: BOM UTF-8 / UTF-16LE (Excel «Юникод-текст»), иначе
 * строгая проверка UTF-8, а если байты в UTF-8 не складываются — cp1251
 * (Excel «CSV (разделители — запятые)» в русской Windows).
 */
export function decodeCsvBuffer(buffer: Buffer): DecodedCsv {
    if (startsWith(buffer, UTF8_BOM)) {
        return { text: buffer.subarray(3).toString('utf8'), encoding: 'utf-8' };
    }
    if (startsWith(buffer, UTF16LE_BOM)) {
        return {
            text: buffer.subarray(2).toString('utf16le'),
            encoding: 'utf-16le',
        };
    }
    try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        return { text, encoding: 'utf-8' };
    } catch {
        return {
            text: iconv.decode(buffer, 'win1251'),
            encoding: 'windows-1251',
        };
    }
}
