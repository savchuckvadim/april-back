import iconv from 'iconv-lite';
import { analyzeImportFile } from '../../import-analysis';
import { CLIENTS_SAMPLE_CSV } from '../../parse/__tests__/fixtures/clients-sample.fixture';
import { buildImportPreview } from '../import-preview.builder';

describe('buildImportPreview (файл по форме примера клиента)', () => {
    const analyze = () =>
        analyzeImportFile({
            buffer: iconv.encode(CLIENTS_SAMPLE_CSV, 'win1251'),
            fileName: 'sdelki.csv',
        });

    it('числа: строки, компании, контакты, реквизиты', async () => {
        const preview = buildImportPreview(await analyze());

        expect(preview.format).toBe('csv');
        expect(preview.totals).toEqual({
            rows: 7,
            skippedRows: 0,
            companies: 5,
            contacts: 7,
            rowsWithErrors: 1,
            rowsWithWarnings: 2,
        });
        // Юр. адреса в файле нет — реквизиты создаются только с ИНН.
        expect(preview.requisites).toEqual({
            organization: 2,
            ip: 2,
            withoutAddress: 4,
            withoutInn: 1,
        });
    });

    it('колонки: распознанные и лишние', async () => {
        const preview = buildImportPreview(await analyze());
        expect(preview.columns.unrecognized).toEqual([
            'Ответственный',
            'Стадия',
        ]);
        expect(preview.columns.recognized[2]).toEqual({
            header: 'Контактное лицо',
            key: 'fullName',
            title: 'ФИО специалиста',
            filledRows: 7,
        });
    });

    it('колонки: сколько строк заполнено — по каждой колонке файла отдельно', async () => {
        const { recognized } = buildImportPreview(await analyze()).columns;
        const filled = Object.fromEntries(
            recognized.map(column => [column.header, column.filledRows]),
        );

        // «Номер телефона 2» — та же колонка импорта, что и «… 1», но
        // заполнена не везде: считаем по колонке файла, а не по ключу.
        expect(filled['Номер телефона 1']).toBe(7);
        expect(filled['Номер телефона 2']).toBe(4);
        expect(filled['Комментарий']).toBe(1);
        expect(filled['Конкурент']).toBe(5);
    });

    it('конкуренты: распознано / нет с частотами', async () => {
        const { competitors } = buildImportPreview(await analyze());
        expect(competitors.recognizedRows).toBe(4);
        expect(competitors.unrecognizedRows).toBe(1);
        expect(competitors.unrecognized).toEqual([
            { raw: 'Непонятная система', count: 1 },
        ]);
        expect(competitors.recognized).toEqual(
            expect.arrayContaining([
                {
                    brand: 'action',
                    brandTitle: 'Актион',
                    kit: 'Главбух',
                    count: 1,
                },
                {
                    brand: 'garant_other',
                    brandTitle: 'Гарант (другой партнёр)',
                    kit: 'Максимум',
                    count: 1,
                },
            ]),
        );
    });

    it('замечания по строкам — номер и текст по-русски, по порядку', async () => {
        const { issues } = buildImportPreview(await analyze());
        const text = issues
            .map(i => `${i.rowNumber}:${i.level}:${i.message}`)
            .join('\n');

        expect(issues.map(i => i.rowNumber)).toEqual(
            [...issues.map(i => i.rowNumber)].sort((a, b) => a - b),
        );
        expect(text).toContain(
            '5:warning:Разные названия у одного ИНН 6161000010',
        );
        expect(text).toContain(
            '6:warning:ФИО ИП в названии «Ольга Петровна Смирнова»',
        );
        expect(text).toContain('7:error:ИНН «1234567890» неверный');
        expect(text).not.toContain('8:warning');
    });

    it('компании для показа — первые N, с контактами и приписками', async () => {
        const preview = buildImportPreview(await analyze(), 2);
        expect(preview.companies).toHaveLength(2);
        const [romashka, ip] = preview.companies;
        expect(romashka).toMatchObject({
            title: 'ООО Ромашка',
            rowNumbers: [2, 5, 8],
            segment: 'Коммерция',
        });
        expect(romashka.contacts.map(c => c.rowNumbers)).toEqual([
            [2],
            [5],
            [8],
        ]);
        expect(ip).toMatchObject({
            requisiteType: 'IP',
            ipPerson: { lastName: 'Тестова' },
        });
    });
});
