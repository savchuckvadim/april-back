import {
    normalizeFiveKAnalysisText,
    parseFiveKAnalysisLines,
    parseHvostAnalysisLines,
    type ChecklistLine,
} from '../index';

const resultsOf = (lines: readonly ChecklistLine[]): string[] =>
    lines.map(line => line.result);

/** Разбор «Хвоста» с прода (03.12.2026): всё было красным. */
const HVOST_PROD = [
    '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✗ не задан вопрос о впечатлениях.',
    '2. ЧТО ПРЕДЛОЖИЛИ — ✓ озвучен переход на расширенный доступ и кратко упомянуты возможности ИСКРЫ.',
    '3. РЕАКЦИЯ НА ЦЕНУ — ✗ цена не озвучена и реакция не получена.',
    '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — ✗ не проработан детально, только заброшен вопрос о возможности приобретения.',
    '5. ВЫХОД НА РЕШЕНИЕ — ✗ не состоялся из-за обрыва связи.',
    'ИТОГ: Хвост не пройден, инициатива потеряна.',
];

/** Разбор 5К с прода: без отметок. */
const FIVE_K_PROD = [
    'КЛИЕНТ — выявлены задачи: поиск тех. документации …; КЛИЕНТА интересуют ГОСТы и СНИПы.',
    'КОМПАНИЯ — ООО «Форма Лайф»; механизм принятия решения не ясен (клиент сказал: «как решение примут, тогда вот»);',
    'КОЛЛЕГИ — не выяснено;',
    'КОНКУРЕНТ — не выяснено;',
    'КРИТЕРИИ ВЫБОРА — не выяснено.',
];

describe('parseChecklistLines: формат задания модели', () => {
    it('«Хвост» с ✓/✗ и строкой вывода — пункты по отметкам, ИТОГ без своего результата', () => {
        const lines = parseHvostAnalysisLines(HVOST_PROD.join('\n'));

        expect(lines.map(line => line.text)).toEqual(HVOST_PROD);
        expect(resultsOf(lines)).toEqual([
            'missed',
            'done',
            'missed',
            'missed',
            'missed',
            'none',
        ]);
    });

    it('5К без отметок — содержательное значение выполнено, «не выяснено» — нет', () => {
        const lines = parseFiveKAnalysisLines(FIVE_K_PROD.join('\n'));

        expect(lines.map(line => line.text)).toEqual(FIVE_K_PROD);
        expect(resultsOf(lines)).toEqual([
            'done',
            'done',
            'missed',
            'missed',
            'missed',
        ]);
    });

    it('переносы CRLF и пустые строки не мешают', () => {
        const lines = parseFiveKAnalysisLines(
            '\r\nКЛИЕНТ — юрист\r\n\r\nКОЛЛЕГИ — не выяснено\r\n',
        );
        expect(lines).toEqual([
            { text: 'КЛИЕНТ — юрист', result: 'done' },
            { text: 'КОЛЛЕГИ — не выяснено', result: 'missed' },
        ]);
    });

    it('варианты начертания отметок: ✔ ✅ ☑ — выполнен, ✘ ❌ ✖️ ✕ — нет', () => {
        const lines = parseHvostAnalysisLines(
            [
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✔ да',
                '2. ЧТО ПРЕДЛОЖИЛИ — ✅ комплект',
                '3. РЕАКЦИЯ НА ЦЕНУ — ☑ спокойно',
                '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — ✘ нет',
                '5. ВЫХОД НА РЕШЕНИЕ — ❌ нет',
                '6. ЧТО ПРЕДЛОЖИЛИ — ✖️ нет',
                '7. ЧТО ПРЕДЛОЖИЛИ — ✕ нет',
            ].join('\n'),
        );
        expect(resultsOf(lines)).toEqual([
            'done',
            'done',
            'done',
            'missed',
            'missed',
            'missed',
            'missed',
        ]);
    });

    it('прежние подписи «Хвоста» с номером и отметкой — по отметке', () => {
        const lines = parseHvostAnalysisLines(
            '1. Вопросы ценности — ✗ не выявлены задачи\n2. Кто будет работать — ✓ главбух',
        );
        expect(resultsOf(lines)).toEqual(['missed', 'done']);
    });

    it('отметка без тире после названия: «Вопросы ценности ✗ …»', () => {
        const lines = parseHvostAnalysisLines(
            '1. Вопросы ценности ✗ не прозвучали\n2. КЛИЕНТ ✓ юрист',
        );
        expect(resultsOf(lines)).toEqual(['missed', 'done']);
    });
});

describe('parseChecklistLines: запись словаря и текст кода', () => {
    it('строки «Клиент: …» из записи словаря — значение или «не выяснено»', () => {
        const text = normalizeFiveKAnalysisText(
            "{'client': 'Юрист;', 'company': None, 'criteria': 'цена;'}",
        );
        expect(text).toBe(
            'Клиент: Юрист\nКомпания: не выяснено\nКритерии выбора: цена',
        );
        expect(parseFiveKAnalysisLines(text)).toEqual([
            { text: 'Клиент: Юрист', result: 'done' },
            { text: 'Компания: не выяснено', result: 'missed' },
            { text: 'Критерии выбора: цена', result: 'done' },
        ]);
    });

    it('текст, собранный кодом из пунктов: ✓ / ✗ / — перед названием', () => {
        const lines = parseFiveKAnalysisLines(
            '✓ КЛИЕНТ\n✗ КОМПАНИЯ\n— КОЛЛЕГИ\n✓ КОНКУРЕНТ\n✗ КРИТЕРИИ ВЫБОРА',
        );
        expect(resultsOf(lines)).toEqual([
            'done',
            'missed',
            'unrated',
            'done',
            'missed',
        ]);
    });
});

describe('parseChecklistLines: продолжение строки', () => {
    it('строка без номера, названия и отметки приклеивается к пункту', () => {
        const lines = parseHvostAnalysisLines(
            [
                '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравилось:',
                '«удобно искать судебную практику»',
                '2. ЧТО ПРЕДЛОЖИЛИ — ✗ не прозвучало',
            ].join('\n'),
        );
        expect(lines).toEqual([
            {
                text: '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравилось:\n«удобно искать судебную практику»',
                result: 'done',
            },
            { text: '2. ЧТО ПРЕДЛОЖИЛИ — ✗ не прозвучало', result: 'missed' },
        ]);
    });

    it('«КЛИЕНТА интересуют…» и дата «12.11.2026» новым пунктом не считаются', () => {
        const lines = parseFiveKAnalysisLines(
            'КЛИЕНТ — юрист\nКЛИЕНТА интересуют ГОСТы\n12.11.2026 обещал перезвонить',
        );
        expect(lines).toEqual([
            {
                text: 'КЛИЕНТ — юрист\nКЛИЕНТА интересуют ГОСТы\n12.11.2026 обещал перезвонить',
                result: 'done',
            },
        ]);
    });

    it('название без значения — значение со следующей строки', () => {
        const lines = parseFiveKAnalysisLines(
            'КЛИЕНТ\nюрист, ищет практику\nКОЛЛЕГИ:\nне выяснено',
        );
        expect(lines).toEqual([
            { text: 'КЛИЕНТ\nюрист, ищет практику', result: 'done' },
            { text: 'КОЛЛЕГИ:\nне выяснено', result: 'missed' },
        ]);
    });

    it('текст до первого пункта и строка вывода — без своего результата', () => {
        const lines = parseFiveKAnalysisLines(
            'По 5К:\nКЛИЕНТ — юрист\nВывод: 5К не закрыто\nнужен повторный звонок',
        );
        expect(lines).toEqual([
            { text: 'По 5К:', result: 'none' },
            { text: 'КЛИЕНТ — юрист', result: 'done' },
            {
                text: 'Вывод: 5К не закрыто\nнужен повторный звонок',
                result: 'none',
            },
        ]);
    });
});

describe('parseChecklistLines: не оценивался, частично, пусто', () => {
    it('«не дошли: связь прервалась» — не оценивался, даже с ✗', () => {
        const lines = parseHvostAnalysisLines(
            [
                '3. РЕАКЦИЯ НА ЦЕНУ — ✓ спокойно',
                '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — не дошли: связь прервалась',
                '5. ВЫХОД НА РЕШЕНИЕ — ✗ не дошли: связь прервалась',
                'ИТОГ: не оценён',
            ].join('\n'),
        );
        expect(resultsOf(lines)).toEqual([
            'done',
            'unrated',
            'unrated',
            'none',
        ]);
    });

    it('неприменимо, не оценивалось, не оценён, не дошёл — не оценивался', () => {
        const lines = parseFiveKAnalysisLines(
            [
                'КЛИЕНТ — неприменимо',
                'КОМПАНИЯ — не применимо к звонку',
                'КОЛЛЕГИ — не оценивалось',
                'КОНКУРЕНТ — не оценён',
                'КРИТЕРИИ ВЫБОРА — разговор не дошёл до этого',
            ].join('\n'),
        );
        expect(resultsOf(lines)).toEqual([
            'unrated',
            'unrated',
            'unrated',
            'unrated',
            'done',
        ]);
        expect(
            resultsOf(parseFiveKAnalysisLines('КРИТЕРИИ ВЫБОРА — не дошёл')),
        ).toEqual(['unrated']);
    });

    it('«частично» без отметки — частично; с отметкой решает отметка', () => {
        const lines = parseFiveKAnalysisLines(
            'КОНКУРЕНТ — частично: назвал систему, не сравнил\nКОЛЛЕГИ — ✗ частично',
        );
        expect(resultsOf(lines)).toEqual(['partial', 'missed']);
    });

    it('пустое значение, «нет данных», «не выявлено» — не выполнен', () => {
        const lines = parseFiveKAnalysisLines(
            [
                'КЛИЕНТ —',
                'КОМПАНИЯ: нет данных',
                'КОЛЛЕГИ — не выявлены',
                'КОНКУРЕНТЫ — неизвестно',
            ].join('\n'),
        );
        expect(resultsOf(lines)).toEqual([
            'missed',
            'missed',
            'missed',
            'missed',
        ]);
    });
});

describe('parseChecklistLines: не распознано — пустой список', () => {
    it.each([
        ['null', null],
        ['undefined', undefined],
        ['пустая строка', ''],
        ['одна строка без разделителя', 'коллеги не выяснены'],
        ['свободный текст', 'Клиент заинтересован, но цену не обсуждали.'],
        [
            'пункты с номером без отметки и без названия блока',
            '1. Вопросы ценности — клиент рассказал о задачах\n2. Цена комплекта — назвали',
        ],
        ['только строка вывода', 'ИТОГ: 5К не закрыто'],
    ])('%s', (_title, text) => {
        expect(parseFiveKAnalysisLines(text)).toEqual([]);
    });

    it('несколько пунктов в одной строке — без своего результата', () => {
        expect(
            parseFiveKAnalysisLines(
                'КЛИЕНТ — юрист; КОМПАНИЯ — не выяснено; КОЛЛЕГИ — не выяснено',
            ),
        ).toEqual([]);
        expect(
            resultsOf(
                parseHvostAnalysisLines(
                    '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ да; 2. ЧТО ПРЕДЛОЖИЛИ — ✗ нет\n3. РЕАКЦИЯ НА ЦЕНУ — ✓ спокойно',
                ),
            ),
        ).toEqual(['none', 'done']);
    });

    it('не строка — пустой список, без исключения', () => {
        const odd = { toString: () => 'КЛИЕНТ — юрист' } as unknown as string;
        expect(parseFiveKAnalysisLines(odd)).toEqual([]);
    });
});
