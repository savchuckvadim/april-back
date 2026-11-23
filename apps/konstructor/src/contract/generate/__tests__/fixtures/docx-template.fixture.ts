import PizZip from 'pizzip';

/**
 * Шаблон договора в памяти: минимальный DOCX с абзацами. Абзац собирается из
 * фрагментов текста (`<w:r>`), как это делает Word: один тег `{#garants}` можно
 * разорвать на несколько фрагментов.
 */

const CONTENT_TYPES =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

const RELS =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

const escapeXml = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Абзац из фрагментов текста. */
export const paragraph = (...runs: string[]): string =>
    `<w:p>${runs
        .map(
            run =>
                `<w:r><w:t xml:space="preserve">${escapeXml(run)}</w:t></w:r>`,
        )
        .join('')}</w:p>`;

const documentXml = (paragraphs: string[]): string =>
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${paragraphs.join('')}</w:body></w:document>`;

/** DOCX из готового XML абзацев; дополнительные части (колонтитулы) — по именам. */
export const docxOf = (
    paragraphs: string[],
    extraParts: Record<string, string> = {},
): Buffer => {
    const zip = new PizZip();
    zip.file('[Content_Types].xml', CONTENT_TYPES);
    zip.file('_rels/.rels', RELS);
    zip.file('word/document.xml', documentXml(paragraphs));
    for (const [name, xml] of Object.entries(extraParts)) {
        zip.file(name, xml);
    }
    return zip.generate({ type: 'nodebuffer' });
};

/** DOCX, у которого каждая строка текста — отдельный абзац из одного фрагмента. */
export const docxOfLines = (lines: string[]): Buffer =>
    docxOf(lines.map(line => paragraph(line)));

/** Текст документа: абзацы по строкам, переводы строк внутри абзаца сохранены. */
export const plainTextOf = (docx: Buffer): string => {
    const [part] = new PizZip(docx).file(/^word\/document\.xml$/);
    const paragraphs: string[] =
        part.asText().match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? [];
    return paragraphs
        .map(paragraphXml =>
            paragraphXml
                .replace(/<w:br\s*\/>/g, '\n')
                .replace(/<[^>]+>/g, '')
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&amp;/g, '&'),
        )
        .join('\n');
};
