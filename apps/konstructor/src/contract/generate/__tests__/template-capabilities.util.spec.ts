import PizZip from 'pizzip';
import {
    paragraphTexts,
    readTemplateCapabilities,
    templateCapabilitiesOf,
} from '../lib/template-capabilities.util';
import { docxOf, paragraph } from './fixtures/docx-template.fixture';

const NONE = {
    supportsSpecifications: false,
    supportsGarants: false,
    supportsProductRows: false,
};

describe('paragraphTexts', () => {
    it('текст абзаца склеивается из фрагментов, пустые абзацы пропускаются', () => {
        const xml =
            paragraph('{#spec', 'ifications}') + '<w:p/>' + paragraph('Итого');

        expect(paragraphTexts(xml)).toEqual(['{#specifications}', 'Итого']);
    });

    it('сущности XML раскрываются, поля PhpWord теряют доллар', () => {
        // абзац кладёт `&` в XML как `&amp;`, разбор возвращает исходный знак
        expect(paragraphTexts(paragraph('${#garants} & $'))).toEqual([
            '{#garants} & $',
        ]);
    });

    it('соседние теги w:pPr и w:pict не принимаются за абзац', () => {
        const xml =
            '<w:pPr><w:t>{#garants}</w:t></w:pPr><w:pict><w:t>{#products}</w:t></w:pict>';

        expect(paragraphTexts(xml)).toEqual([]);
    });
});

describe('readTemplateCapabilities', () => {
    it('шаблон без циклов ничего не поддерживает', () => {
        expect(
            readTemplateCapabilities([
                paragraph('Договор № {contract_number}'),
                paragraph('{complect_name}'),
            ]),
        ).toEqual(NONE);
    });

    it('циклы определяются независимо друг от друга', () => {
        const parts = [
            paragraph('{#products}', '{productName}', '{/products}'),
        ];

        expect(readTemplateCapabilities(parts)).toEqual({
            ...NONE,
            supportsProductRows: true,
        });
        expect(
            readTemplateCapabilities([
                paragraph('{#garants}'),
                paragraph('{/garants}'),
            ]),
        ).toEqual({ ...NONE, supportsGarants: true });
        expect(
            readTemplateCapabilities([
                paragraph('{#specifications}'),
                paragraph('{/specifications}'),
            ]),
        ).toEqual({ ...NONE, supportsSpecifications: true });
    });

    it('тег, разорванный Word на несколько фрагментов, находится', () => {
        const caps = readTemplateCapabilities([
            paragraph('{', '#spec', 'ifica', 'tions', '}'),
            paragraph('{#gar', 'ants}'),
        ]);

        expect(caps).toEqual({
            ...NONE,
            supportsSpecifications: true,
            supportsGarants: true,
        });
    });

    it('поля PhpWord `${...}` читаются так же, как `{...}`', () => {
        expect(
            readTemplateCapabilities([paragraph('${#specifications}')]),
        ).toEqual({ ...NONE, supportsSpecifications: true });
    });

    it('пробелы внутри тега допустимы, закрывающий тег и чужое имя цикла не считаются', () => {
        expect(readTemplateCapabilities([paragraph('{ # garants }')])).toEqual({
            ...NONE,
            supportsGarants: true,
        });
        expect(
            readTemplateCapabilities([
                paragraph('{/specifications}'),
                paragraph('{#specifications_count}'),
                paragraph('{garants}'),
            ]),
        ).toEqual(NONE);
    });

    it('тег, разорванный границей абзацев, не считается', () => {
        expect(
            readTemplateCapabilities([
                paragraph('{#specifi') + paragraph('cations}'),
            ]),
        ).toEqual(NONE);
    });
});

describe('templateCapabilitiesOf', () => {
    it('читает документ и колонтитулы распакованного шаблона', () => {
        const docx = docxOf([paragraph('{#spec', 'ifications}')], {
            'word/footer1.xml': `<w:ftr>${paragraph('{#products}')}</w:ftr>`,
            'word/styles.xml': `<w:styles>${paragraph('{#garants}')}</w:styles>`,
        });

        expect(templateCapabilitiesOf(new PizZip(docx))).toEqual({
            supportsSpecifications: true,
            supportsGarants: false,
            supportsProductRows: true,
        });
    });

    it('шаблон с `${...}` распознаётся без предварительной подмены знака', () => {
        const docx = docxOf([paragraph('$', '{#garants}')]);

        expect(templateCapabilitiesOf(new PizZip(docx)).supportsGarants).toBe(
            true,
        );
    });
});
