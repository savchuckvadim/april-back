import {
    KPI_SHEET_NEW_TAB_GRID,
    KPI_SHEET_TAB_MARKER_KEY,
} from '../constants/kpi-sheet.const';
import {
    KPI_SHEET_ERROR,
    KPI_SHEET_LAYOUT_TEXT,
    KpiSheetError,
} from '../constants/kpi-sheet-messages.const';
import { googleSerialDay } from '../lib/kpi-sheet-cells.util';
import { KpiSheetTabService } from '../services/kpi-sheet-tab.service';
import { KpiSheetWriter } from '../services/kpi-sheet-writer.service';
import type {
    KpiSheetColumn,
    KpiSheetRow,
    KpiSheetTable,
} from '../types/kpi-sheet-table.type';
import { FakeSheetSession, fakeTab } from './fake-sheet-session.fixture';

const TAB = "April: Дарья's";
const OWNER = 'alfacentr.bitrix24.ru';
const MARKER = { metadataKey: KPI_SHEET_TAB_MARKER_KEY, metadataValue: OWNER };

const columns: KpiSheetColumn[] = [
    { code: 'call:all', title: 'Наборов номера' },
    { code: 'ev:presentation_done', title: 'Презентации' },
];

const row = (
    day: string,
    userId: number,
    cells: Record<string, number | string>,
): KpiSheetRow => ({
    day,
    userId,
    userName: `Менеджер ${userId}`,
    cells: new Map(Object.entries(cells)),
});

const table = (
    rows: KpiSheetRow[],
    cols: KpiSheetColumn[] = columns,
): KpiSheetTable => ({ columns: cols, rows });

const setup = () => {
    const fake = new FakeSheetSession();
    const writer = new KpiSheetWriter(new KpiSheetTabService());
    const session = fake.asSession();
    return {
        fake,
        write: (data: KpiSheetTable, owner = OWNER) =>
            writer.write(session, TAB, data, owner),
    };
};

/** Ошибка записи (или null, если запись прошла). */
const failure = (promise: Promise<unknown>): Promise<KpiSheetError | null> =>
    promise.then(
        () => null,
        (error: unknown) => error as KpiSheetError,
    );

describe('KpiSheetWriter', () => {
    it('нет листа — создаётся с шапкой; строки дописываются; шапка — подписи и коды', async () => {
        const { fake, write } = setup();
        const summary = await write(
            table([
                row('2026-12-19', 7, {
                    'call:all': 12,
                    'ev:presentation_done': 1,
                }),
                row('2026-12-19', 8, { 'call:all': 0 }),
            ]),
        );
        const tab = fake.tab(TAB);
        expect(summary).toEqual(
            expect.objectContaining({
                tabCreated: true,
                updated: 0,
                appended: 2,
                columnsAdded: 2,
            }),
        );
        expect(tab.cells[0]).toEqual([
            'Ключ строки (служебная)',
            'Дата',
            'Менеджер',
            'Наборов номера',
            'Презентации',
        ]);
        expect(tab.cells[1]).toEqual([
            'sheet:key',
            'sheet:day',
            'sheet:manager',
            'call:all',
            'ev:presentation_done',
        ]);
        expect(tab.cells[2]).toEqual([
            '2026-12-19|7',
            googleSerialDay('2026-12-19'),
            'Менеджер 7',
            12,
            1,
        ]);
        // Нет значения — пустая ячейка, не 0.
        expect(tab.cells[3]?.[4]).toBeUndefined();
        expect(tab.hidden).toEqual(['ROWS:1', 'COLUMNS:0']);
        expect(tab.dateColumns.has(1)).toBe(true);
        // Метка портала, перенос слов в подписях, закреплены A–C и строки 1–2.
        expect(tab.metadata).toEqual([MARKER]);
        expect(tab.wrapRows.has(0)).toBe(true);
        expect(tab.properties.gridProperties).toEqual(
            expect.objectContaining({
                frozenRowCount: KPI_SHEET_NEW_TAB_GRID.frozenRowCount,
                frozenColumnCount: 3,
            }),
        );
    });

    it('повтор той же таблицы — только обновление, дублей нет', async () => {
        const { fake, write } = setup();
        const rows = [row('2026-12-19', 7, { 'call:all': 12 })];
        await write(table(rows));
        const again = await write(
            table([row('2026-12-19', 7, { 'call:all': 15 })]),
        );
        expect(again).toEqual(
            expect.objectContaining({
                tabCreated: false,
                updated: 1,
                appended: 0,
                columnsAdded: 0,
            }),
        );
        const tab = fake.tab(TAB);
        expect(tab.cells).toHaveLength(3);
        expect(tab.cells[2]?.[3]).toBe(15);
        expect(again.byDay.get('2026-12-19')).toEqual({
            updated: 1,
            appended: 0,
        });
    });

    describe('строки переписываемых дней, которых нет в новом наборе (решение 22.12: только отдел продаж)', () => {
        /** Ключи (колонка A) листа сверху вниз, начиная с третьей строки. */
        const keysOf = (cells: unknown[][]): unknown[] =>
            cells.slice(2).map(rowCells => rowCells[0]);

        it('наши строки дня, ключей которых нет в наборе, убираются; чужие дни и порядок — целы', async () => {
            const { fake, write } = setup();
            await write(
                table([
                    row('2026-12-19', 7, { 'call:all': 1 }),
                    row('2026-12-19', 99, { 'call:all': 2 }),
                    row('2026-12-20', 7, { 'call:all': 3 }),
                    row('2026-12-20', 98, { 'call:all': 4 }),
                ]),
            );
            // Теперь переписывается ТОЛЬКО 19-е, без посторонних 99.
            const summary = await write(
                table([row('2026-12-19', 7, { 'call:all': 5 })]),
            );
            const tab = fake.tab(TAB);
            expect(summary.removed).toBe(1);
            expect(keysOf(tab.cells)).toEqual([
                '2026-12-19|7',
                '2026-12-20|7',
                '2026-12-20|98',
            ]);
            expect(tab.cells[2]?.[3]).toBe(5);
            expect(tab.cells[3]?.[3]).toBe(3);
        });

        it('несколько лишних строк в разных местах — удаляются снизу вверх, остальные на месте', async () => {
            const { fake, write } = setup();
            await write(
                table([
                    row('2026-12-19', 90, { 'call:all': 1 }),
                    row('2026-12-19', 7, { 'call:all': 2 }),
                    row('2026-12-19', 91, { 'call:all': 3 }),
                    row('2026-12-19', 8, { 'call:all': 4 }),
                ]),
            );
            const summary = await write(
                table([
                    row('2026-12-19', 7, { 'call:all': 20 }),
                    row('2026-12-19', 8, { 'call:all': 40 }),
                ]),
            );
            const tab = fake.tab(TAB);
            expect(summary.removed).toBe(2);
            expect(keysOf(tab.cells)).toEqual(['2026-12-19|7', '2026-12-19|8']);
            expect(tab.cells[2]?.[3]).toBe(20);
            expect(tab.cells[3]?.[3]).toBe(40);
        });

        it('дня нет в наборе (не готов) — его строки не трогаются; повтор без лишних — ничего не удаляет', async () => {
            const { fake, write } = setup();
            await write(
                table([
                    row('2026-12-19', 7, { 'call:all': 1 }),
                    row('2026-12-18', 99, { 'call:all': 2 }),
                ]),
            );
            const summary = await write(
                table([row('2026-12-19', 7, { 'call:all': 5 })]),
            );
            expect(summary.removed).toBe(0);
            expect(keysOf(fake.tab(TAB).cells)).toEqual([
                '2026-12-19|7',
                '2026-12-18|99',
            ]);
            expect(
                fake.calls.filter(call => call === 'batchUpdate'),
            ).toHaveLength(1);
        });
    });

    it('новый код — колонка справа; исчезнувший остаётся; чужая колонка не трогается', async () => {
        const { fake, write } = setup();
        await write(
            table([
                row('2026-12-19', 7, {
                    'call:all': 3,
                    'ev:presentation_done': 1,
                }),
            ]),
        );
        const tab = fake.tab(TAB);
        // Клиент дописал свою колонку справа: подпись и значение.
        tab.cells[0][5] = 'Комментарий Дарьи';
        tab.cells[2][5] = 'перезвонить';
        await write(
            table(
                [
                    row('2026-12-19', 7, {
                        'call:all': 4,
                        'plan:calls_done': 2.5,
                    }),
                    row('2026-12-20', 7, {
                        'call:all': 1,
                        'plan:calls_done': 2.5,
                    }),
                ],
                [
                    { code: 'call:all', title: 'Наборов' },
                    { code: 'plan:calls_done', title: 'План: Звонки' },
                ],
            ),
        );
        expect(tab.cells[0]).toEqual([
            'Ключ строки (служебная)',
            'Дата',
            'Менеджер',
            'Наборов',
            'Презентации',
            'Комментарий Дарьи',
            'План: Звонки',
        ]);
        expect(tab.cells[1][6]).toBe('plan:calls_done');
        // Исчезнувший код (презентации) — значение прежнее, чужая колонка — тоже.
        expect(tab.cells[2]).toEqual([
            '2026-12-19|7',
            googleSerialDay('2026-12-19'),
            'Менеджер 7',
            4,
            1,
            'перезвонить',
            2.5,
        ]);
        expect(tab.cells[3]?.[0]).toBe('2026-12-20|7');
        expect(tab.cells[3]?.[6]).toBe(2.5);
    });

    it('сетка уже колонок — расширяется до записи значений', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, {})]));
        const tab = fake.tab(TAB);
        tab.properties.gridProperties = {
            ...tab.properties.gridProperties,
            columnCount: 4,
        };
        await write(
            table([
                row('2026-12-19', 7, {
                    'call:all': 1,
                    'ev:presentation_done': 2,
                }),
            ]),
        );
        expect(tab.properties.gridProperties?.columnCount).toBe(5);
        expect(tab.cells[2]?.[4]).toBe(2);
    });

    it('колонку ключей сдвинули — ошибка раскладки, на лист ничего не пишется', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        const tab = fake.tab(TAB);
        tab.cells[1][0] = 'call:all';
        const before = JSON.stringify(tab.cells);
        const error = await write(
            table([row('2026-12-19', 7, { 'call:all': 9 })]),
        ).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(KpiSheetError);
        expect((error as KpiSheetError).code).toBe(
            KPI_SHEET_ERROR.layoutBroken,
        );
        expect((error as KpiSheetError).adminText).toBe(
            KPI_SHEET_LAYOUT_TEXT.shifted,
        );
        expect(JSON.stringify(tab.cells)).toBe(before);
    });

    it('запросы: свойства, одно чтение шапки и ключей, дописывание, одна запись значений', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, {})]));
        fake.calls.length = 0;
        await write(
            table([row('2026-12-19', 7, {}), row('2026-12-20', 7, {})]),
        );
        // Шапка не менялась — её не переписываем; новая строка и формат даты
        // — одним batchUpdate.
        expect(fake.calls).toEqual([
            'get',
            'batchGet',
            'batchUpdate',
            'batchUpdateValues',
        ]);
    });

    it('колонка клиента без подписи правее шапки: новый код встаёт за ней, данные клиента целы (смоук 21.12)', async () => {
        const { fake, write } = setup();
        await write(
            table([
                row('2026-12-19', 7, { 'call:all': 1 }),
                row('2026-12-19', 8, {}),
            ]),
        );
        const tab = fake.tab(TAB);
        // Шапка — 5 колонок (A–E); клиент пишет в F и G без подписи.
        tab.cells[2][5] = 'заметка';
        tab.cells[3][6] = 'ещё заметка';
        fake.calls.length = 0;
        await write(
            table(
                [
                    row('2026-12-19', 7, { 'call:all': 2, 'ev:contract': 4 }),
                    row('2026-12-19', 8, {}),
                ],
                [...columns, { code: 'ev:contract', title: 'Договор' }],
            ),
        );
        expect(tab.cells[1][7]).toBe('ev:contract');
        expect(tab.cells[0][7]).toBe('Договор');
        expect(tab.cells[2][5]).toBe('заметка');
        expect(tab.cells[3][6]).toBe('ещё заметка');
        expect(tab.cells[2][7]).toBe(4);
        expect(tab.cells[2][3]).toBe(2);
        // Лишнее чтение — только потому, что код новый; шапка — batchUpdate.
        expect(fake.calls).toEqual([
            'get',
            'batchGet',
            'batchGet',
            'batchUpdate',
            'batchUpdateValues',
        ]);
    });

    it('правее шапки пусто — новый код сразу за шапкой, лишнее чтение одно', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, {})]));
        fake.calls.length = 0;
        await write(
            table(
                [row('2026-12-19', 7, { 'ev:contract': 4 })],
                [...columns, { code: 'ev:contract', title: 'Договор' }],
            ),
        );
        expect(fake.tab(TAB).cells[1][5]).toBe('ev:contract');
        expect(fake.calls).toEqual([
            'get',
            'batchGet',
            'batchGet',
            'batchUpdate',
            'batchUpdateValues',
        ]);
    });

    it('null — данных нет: значение существующей строки не трогается, у новой строки ячейка пустая', async () => {
        const { fake, write } = setup();
        await write(
            table([
                row('2026-12-19', 7, {
                    'call:all': 5,
                    'ev:presentation_done': 2,
                }),
            ]),
        );
        await write({
            columns,
            rows: [
                {
                    day: '2026-12-19',
                    userId: 7,
                    userName: 'Менеджер 7',
                    cells: new Map<string, number | string | null>([
                        ['call:all', null],
                        ['ev:presentation_done', ''],
                    ]),
                },
                {
                    day: '2026-12-20',
                    userId: 7,
                    userName: 'Менеджер 7',
                    cells: new Map<string, number | string | null>([
                        ['call:all', null],
                        ['ev:presentation_done', 1],
                    ]),
                },
            ],
        });
        const tab = fake.tab(TAB);
        // null не очистил 5; '' очистил 2.
        expect(tab.cells[2][3]).toBe(5);
        expect(tab.cells[2][4]).toBe('');
        expect(tab.cells[3][3]).toBeUndefined();
        expect(tab.cells[3][4]).toBe(1);
    });

    it('повтор без изменений — без batchUpdate: свойства, одно чтение, запись значений', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        fake.calls.length = 0;
        await write(table([row('2026-12-19', 7, { 'call:all': 2 })]));
        expect(fake.calls).toEqual(['get', 'batchGet', 'batchUpdateValues']);
    });

    it('наш лист без метки (A2 — код ключа) — принимается: метка тем же batchUpdate, запись идёт', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        const tab = fake.tab(TAB);
        tab.metadata.length = 0;
        fake.calls.length = 0;
        await write(
            table([
                row('2026-12-19', 7, { 'call:all': 3 }),
                row('2026-12-20', 7, { 'call:all': 4 }),
            ]),
        );
        expect(tab.metadata).toEqual([MARKER]);
        expect(tab.cells[2][3]).toBe(3);
        expect(tab.cells[3][3]).toBe(4);
        expect(fake.calls).toEqual([
            'get',
            'batchGet',
            'batchUpdate',
            'batchUpdateValues',
        ]);
    });

    it('пустой лист без метки с нашим названием — принимается (лишнее чтение всего листа)', async () => {
        const { fake, write } = setup();
        fake.tabs.push(fakeTab(5, TAB));
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        const tab = fake.tab(TAB);
        expect(tab.metadata).toEqual([MARKER]);
        expect(tab.cells[1][0]).toBe('sheet:key');
        expect(tab.cells[2][0]).toBe('2026-12-19|7');
        expect(fake.calls).toEqual([
            'get',
            'batchGet',
            'batchGet',
            'batchUpdate',
        ]);
    });

    it('чужой непустой лист с нашим названием — отказ «лист не наш», ничего не пишется', async () => {
        const { fake, write } = setup();
        // Шапка клиента в строке 1, A2 пустая (строка-разделитель).
        fake.tabs.push(
            fakeTab(5, TAB, [['Менеджер', 'Звонки'], [], ['Иванова', 12]]),
        );
        const before = JSON.stringify(fake.tab(TAB).cells);
        const error = await failure(
            write(table([row('2026-12-19', 7, { 'call:all': 1 })])),
        );
        expect(error).toBeInstanceOf(KpiSheetError);
        expect(error?.code).toBe(KPI_SHEET_ERROR.layoutBroken);
        expect(error?.adminText).toBe(KPI_SHEET_LAYOUT_TEXT.foreignTab);
        expect(JSON.stringify(fake.tab(TAB).cells)).toBe(before);
        expect(fake.tab(TAB).metadata).toEqual([]);
        expect(fake.calls).not.toContain('batchUpdate');
        expect(fake.calls).not.toContain('batchUpdateValues');
    });

    it('лист с меткой другого портала — отказ, ничего не пишется', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        const before = JSON.stringify(fake.tab(TAB).cells);
        fake.calls.length = 0;
        const error = await failure(
            write(
                table([row('2026-12-19', 7, { 'call:all': 9 })]),
                'gsirk.bitrix24.ru',
            ),
        );
        expect(error?.code).toBe(KPI_SHEET_ERROR.otherPortal);
        expect(JSON.stringify(fake.tab(TAB).cells)).toBe(before);
        expect(fake.calls).toEqual(['get', 'batchGet']);
    });

    it('строки отсортированы без колонки A («Дата» не совпала с днём ключа) — стоп всей записи (п. 21)', async () => {
        const { fake, write } = setup();
        await write(
            table([
                row('2026-12-19', 7, { 'call:all': 1 }),
                row('2026-12-20', 8, { 'call:all': 2 }),
            ]),
        );
        const tab = fake.tab(TAB);
        // Клиент отсортировал B:E — ключи остались, данные строк поменялись местами.
        const [first, second] = [tab.cells[2], tab.cells[3]];
        tab.cells[2] = [first[0], ...second.slice(1)];
        tab.cells[3] = [second[0], ...first.slice(1)];
        const before = JSON.stringify(tab.cells);
        fake.calls.length = 0;
        const error = await failure(
            write(
                table([
                    row('2026-12-19', 7, { 'call:all': 5 }),
                    row('2026-12-21', 7, { 'call:all': 6 }),
                ]),
            ),
        );
        expect(error?.code).toBe(KPI_SHEET_ERROR.layoutBroken);
        expect(error?.adminText).toBe(KPI_SHEET_LAYOUT_TEXT.detachedRows);
        expect(JSON.stringify(tab.cells)).toBe(before);
        expect(fake.calls).toEqual(['get', 'batchGet']);
    });

    it('другое имя менеджера в строке — не расхождение, запись идёт', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        const tab = fake.tab(TAB);
        tab.cells[2][2] = 'Иванова (переименована)';
        await write(table([row('2026-12-19', 7, { 'call:all': 2 })]));
        expect(tab.cells[2][3]).toBe(2);
    });

    it('«Дата» правее C (клиент переставил колонки) — даты читаются отдельно, строки сверяются', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        const tab = fake.tab(TAB);
        // Колонки «Дата» (B) и «Наборов» (D) поменяли местами во всех строках.
        for (const cells of tab.cells) {
            [cells[1], cells[3]] = [cells[3], cells[1]];
        }
        fake.calls.length = 0;
        await write(table([row('2026-12-19', 7, { 'call:all': 7 })]));
        expect(tab.cells[2][1]).toBe(7);
        expect(tab.cells[2][3]).toBe(googleSerialDay('2026-12-19'));
        expect(fake.calls).toEqual([
            'get',
            'batchGet',
            'batchGet',
            'batchUpdateValues',
        ]);
    });

    it('наш лист: шапку стёрли (строки 1–2 пусты), строки с ключами есть — стоп «шапку стёрли», ничего не пишется', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        const tab = fake.tab(TAB);
        tab.cells[0] = [];
        tab.cells[1] = [];
        const before = JSON.stringify(tab.cells);
        fake.calls.length = 0;
        const error = await failure(
            write(table([row('2026-12-20', 7, { 'call:all': 2 })])),
        );
        expect(error?.code).toBe(KPI_SHEET_ERROR.layoutBroken);
        expect(error?.adminText).toBe(KPI_SHEET_LAYOUT_TEXT.headerErased);
        expect(JSON.stringify(tab.cells)).toBe(before);
        expect(fake.calls).toEqual(['get', 'batchGet']);
    });

    it('наш лист очищен целиком — шапка и строки с нуля (лишнее чтение всего листа)', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        const tab = fake.tab(TAB);
        tab.cells.length = 0;
        fake.calls.length = 0;
        await write(table([row('2026-12-19', 7, { 'call:all': 3 })]));
        expect(tab.cells[1][0]).toBe('sheet:key');
        expect(tab.cells[2][0]).toBe('2026-12-19|7');
        expect(fake.calls).toEqual([
            'get',
            'batchGet',
            'batchGet',
            'batchUpdate',
        ]);
    });

    it('клиент удалил колонку «Дата» — без стопа: «Дата» возвращается справа, у ВСЕХ строк с ключом — дата из ключа; следующая запись сверяет строки', async () => {
        const { fake, write } = setup();
        await write(
            table([
                row('2026-12-18', 7, { 'call:all': 1 }),
                row('2026-12-19', 7, { 'call:all': 2 }),
                row('2026-12-19', 8, { 'call:all': 3 }),
            ]),
        );
        const tab = fake.tab(TAB);
        for (const cells of tab.cells) cells.splice(1, 1);
        tab.dateColumns.clear();
        // Запись только 19-го: строка 18-го вне окна — дату ей тоже вернуть.
        await write(
            table([
                row('2026-12-19', 7, { 'call:all': 5 }),
                row('2026-12-19', 8, { 'call:all': 6 }),
            ]),
        );
        const codes = tab.cells[1];
        const day = codes.indexOf('sheet:day');
        expect(day).toBe(codes.length - 1);
        expect(tab.cells[0][day]).toBe('Дата');
        const byKey = new Map(tab.cells.slice(2).map(r => [r[0], r]));
        expect(byKey.get('2026-12-18|7')?.[day]).toBe(
            googleSerialDay('2026-12-18'),
        );
        expect(byKey.get('2026-12-19|7')?.[day]).toBe(
            googleSerialDay('2026-12-19'),
        );
        expect(byKey.get('2026-12-19|8')?.[day]).toBe(
            googleSerialDay('2026-12-19'),
        );
        expect(byKey.get('2026-12-19|7')?.[codes.indexOf('call:all')]).toBe(5);
        expect(tab.dateColumns.has(day)).toBe(true);
        // Следующая запись: «Дата» на месте — сверка строк проходит.
        await write(table([row('2026-12-19', 7, { 'call:all': 9 })]));
        expect(
            new Map(
                fake
                    .tab(TAB)
                    .cells.slice(2)
                    .map(r => [r[0], r]),
            ).get('2026-12-19|7')?.[codes.indexOf('call:all')],
        ).toBe(9);
    });

    it('клиент удалил колонку «Менеджер» — возвращается справа с именами строк записи, без стопа', async () => {
        const { fake, write } = setup();
        await write(table([row('2026-12-19', 7, { 'call:all': 1 })]));
        const tab = fake.tab(TAB);
        for (const cells of tab.cells) cells.splice(2, 1);
        await write(table([row('2026-12-19', 7, { 'call:all': 4 })]));
        const codes = tab.cells[1];
        const manager = codes.indexOf('sheet:manager');
        expect(manager).toBe(codes.length - 1);
        expect(tab.cells[2][manager]).toBe('Менеджер 7');
        expect(tab.cells[2][codes.indexOf('call:all')]).toBe(4);
    });

    it('«Дата» возвращается одним batchUpdate с датами старых строк: второй вызов (значения) упал — следующая запись не встаёт на «строки перемешаны»', async () => {
        const { fake, write } = setup();
        await write(
            table([
                row('2026-12-18', 7, { 'call:all': 1 }),
                row('2026-12-19', 7, { 'call:all': 2 }),
            ]),
        );
        const tab = fake.tab(TAB);
        for (const cells of tab.cells) cells.splice(1, 1);
        jest.spyOn(fake, 'batchUpdateValues').mockRejectedValueOnce(
            new Error('сбой сети'),
        );
        await expect(
            write(table([row('2026-12-19', 7, { 'call:all': 5 })])),
        ).rejects.toThrow('сбой сети');
        // Шапка с «sheet:day» и даты ВСЕХ строк с ключом — уже на листе.
        const codes = tab.cells[1];
        const day = codes.indexOf('sheet:day');
        expect(day).toBe(codes.length - 1);
        expect(tab.cells[2][day]).toBe(googleSerialDay('2026-12-18'));
        expect(tab.cells[3][day]).toBe(googleSerialDay('2026-12-19'));
        // Следующая запись проходит сверку строк и дописывает значения.
        const again = await failure(
            write(table([row('2026-12-19', 7, { 'call:all': 5 })])),
        );
        expect(again).toBeNull();
        expect(tab.cells[3][codes.indexOf('call:all')]).toBe(5);
    });
});
