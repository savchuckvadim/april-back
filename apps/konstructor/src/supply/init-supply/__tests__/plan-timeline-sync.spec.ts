import { buildDiskTimelineEntry } from '../lib/init-supply-disk';
import {
    describeTimelineChanges,
    planTimelineSync,
    type TimelineComment,
} from '../lib/plan-timeline-sync';
import { InitSupplyFlow } from '../dto/init-supply.dto';
import {
    splitTimelineEntry,
    type SupplyTimelineEntry,
} from '../lib/supply-timeline-entry';
import {
    readTimelineTag,
    timelineHash,
    timelineTitleOf,
    toTaggedComment,
} from '../lib/timeline-entry-tag';
import {
    RPA_HEADER_PREFIX,
    RpaCommentHelper,
} from '../services/rpa-timeline-comment/lib/rpa-comment-helper.service';

const CARD = 'https://gsr.bitrix24.ru/crm/deal/details/226943/';

const entry = (
    key: string,
    title: string,
    description = `состав ${key}`,
): SupplyTimelineEntry => ({ key, title, description });

const main = entry('main', 'Поставка');
const lawyer = entry('v9001', 'Поставка: Юрист');
const buh = entry('v9002', 'Поставка: Бухгалтер');
const diskOf = (...files: string[]): SupplyTimelineEntry =>
    buildDiskTimelineEntry(
        InitSupplyFlow.SUPPLY,
        'https://gsr.bitrix24.ru/disk/',
        files,
    );
const disk = diskOf('Отчёт.docx');

const written = (item: SupplyTimelineEntry, id: number): TimelineComment => ({
    id,
    text: toTaggedComment(item, CARD),
});

const comment = (id: number, title: string, body: string): TimelineComment => ({
    id,
    text: RpaCommentHelper.toCommentDescription(title, body),
});

const oldComposition = comment(
    5,
    'Перезаключение: Вариант 1',
    `${RPA_HEADER_PREFIX}Наименование комплекта:[/color][/b]\n• Гарант`,
);
const oldDisk = comment(
    6,
    'Документы перезаключения',
    '[b][url=https://gsr.bitrix24.ru/disk/]Папка на Диске[/url][/b]',
);

describe('метка записи ленты', () => {
    it('читается обратно, человеку виден обычный заголовок со ссылкой', () => {
        const text = toTaggedComment(lawyer, CARD);

        expect(readTimelineTag(text)).toEqual({
            key: 'v9001',
            hash: timelineHash(lawyer),
        });
        expect(timelineTitleOf(text)).toBe('Поставка: Юрист');
        expect(text.split('\n')).toEqual([
            `[b][url=${CARD}#kst-v9001.${timelineHash(lawyer)}]Поставка: Юрист[/url][/b]`,
            'состав v9001',
        ]);
    });

    it('отпечаток меняется от заголовка и от текста', () => {
        const hashes = [
            lawyer,
            { ...lawyer, title: 'Поставка: Юрист 2' },
            { ...lawyer, description: 'другой состав' },
        ].map(timelineHash);

        expect(new Set(hashes).size).toBe(3);
    });

    it('скобки в названии варианта метку не рвут', () => {
        const text = toTaggedComment(entry('v1', 'Поставка: Юрист [1]'), CARD);

        expect(readTimelineTag(text)?.key).toBe('v1');
        expect(timelineTitleOf(text)).toBe('Поставка: Юрист (1)');
    });

    it('запись правили в карточке, теги стали заглавными: метка читается', () => {
        const text = toTaggedComment(lawyer, CARD).replace(
            /\[(\/?)(b|url)/g,
            (_, close: string, tag: string) => `[${close}${tag.toUpperCase()}`,
        );

        expect(readTimelineTag(text)?.key).toBe('v9001');
        expect(timelineTitleOf(text)).toBe('Поставка: Юрист');
    });

    it('у комментария человека и записей до меток её нет', () => {
        expect(readTimelineTag('Клиент просил позвонить')).toBeNull();
        expect(readTimelineTag(oldComposition.text)).toBeNull();
        // ссылка на нашу запись внутри чужого текста ещё не наша запись
        expect(
            readTimelineTag(`Смотри [url=${CARD}#kst-main.12345678]тут[/url]`),
        ).toBeNull();
    });
});

describe('план обновления ленты', () => {
    it('новая заявка: всё добавляется', () => {
        expect(planTimelineSync([main, lawyer], [])).toEqual({
            updates: [],
            adds: [main, lawyer],
            removes: [],
        });
    });

    it('состав прежний: лента не трогается', () => {
        const plan = planTimelineSync(
            [disk, main, lawyer],
            [written(disk, 13), written(main, 12), written(lawyer, 11)],
        );

        expect(plan).toEqual({ updates: [], adds: [], removes: [] });
    });

    it('изменённая запись правится на месте, новая добавляется, лишняя уходит', () => {
        const changed = { ...main, description: 'другая сумма' };

        const plan = planTimelineSync(
            [changed, buh],
            [written(main, 12), written(lawyer, 11)],
        );

        expect(plan).toEqual({
            updates: [{ id: 12, entry: changed }],
            adds: [buh],
            removes: [11],
        });
    });

    it('из копий живой остаётся последняя', () => {
        const plan = planTimelineSync(
            [main],
            [written(main, 11), written(main, 14)],
        );

        expect(plan).toEqual({ updates: [], adds: [], removes: [11] });
    });

    it('записи до меток заменяются новыми', () => {
        const plan = planTimelineSync([disk, main], [oldDisk, oldComposition]);

        expect(plan.adds).toEqual([disk, main]);
        expect(plan.removes).toEqual([6, 5]);
    });

    it('Диск не ответил: прежняя ссылка на папку остаётся, с меткой и без', () => {
        const plan = planTimelineSync(
            [main],
            [written(disk, 13), written(main, 12), oldDisk],
        );

        expect(plan).toEqual({ updates: [], adds: [], removes: [] });
    });

    it('записи других процессов не трогаются: «Новая Сделка», задача бухгалтеру', () => {
        const plan = planTimelineSync(
            [disk, main],
            [
                comment(
                    21,
                    'Поставка: Новая Сделка',
                    '[url=https://a.b/]1[/url]',
                ),
                comment(
                    22,
                    'Задача для бухгалтера',
                    '[url=https://a.b/]2[/url]',
                ),
                comment(
                    23,
                    'Заявка обновлена',
                    '• [b]Изменены записи:[/b] Поставка',
                ),
                { id: 24, text: '' },
            ],
        );

        expect(plan.removes).toEqual([]);
        expect(plan.updates).toEqual([]);
    });
});

describe('список изменений заявки', () => {
    const complect = (
        place: number,
        name: string,
        description = `наполнение ${name}`,
    ) => entry(`n1-c${place}`, `Поставка. Комплект: ${name}`, description);

    it('писать не о чем: первая отправка, прежний состав, копия, дописанная запись', () => {
        const same = [written(main, 12), written(lawyer, 11)];

        expect(describeTimelineChanges([main, lawyer], [])).toBeNull();
        expect(describeTimelineChanges([main, lawyer], same)).toBeNull();
        expect(
            describeTimelineChanges(
                [main, lawyer],
                [...same, written(main, 14)],
            ),
        ).toBeNull();
        // прошлая отправка записала не всё: новая запись и так наверху ленты
        expect(describeTimelineChanges([main, lawyer, buh], same)).toBeNull();
    });

    it('называет изменённое, новое и убранное', () => {
        expect(
            describeTimelineChanges(
                [{ ...main, description: 'другая сумма' }, buh],
                [written(main, 12), written(lawyer, 11)],
            ),
        ).toBe(
            [
                '• [b]Изменены записи:[/b] Поставка',
                '• [b]Новые записи:[/b] Поставка: Бухгалтер',
                '• [b]Убраны записи:[/b] Поставка: Юрист',
            ].join('\n'),
        );
    });

    it('убрали первый комплект: назван он, хотя его место занял второй', () => {
        const office = complect(1, 'Офис');
        const jurist = complect(2, 'Юрист');
        const master = complect(3, 'Мастер');

        const changes = describeTimelineChanges(
            [
                { ...main, description: 'другая сумма' },
                { ...jurist, key: office.key },
                { ...master, key: jurist.key },
            ],
            [main, office, jurist, master].map((item, index) =>
                written(item, 20 - index),
            ),
        );

        expect(changes).toBe(
            [
                '• [b]Изменены записи:[/b] Поставка',
                '• [b]Убраны записи:[/b] Поставка. Комплект: Офис',
            ].join('\n'),
        );
    });

    it('одинаковых комплектов было два, остался один: запись названа изменённой', () => {
        const [first, second] = [complect(1, 'Офис'), complect(2, 'Офис')];

        expect(
            describeTimelineChanges(
                [first],
                [written(first, 12), written(second, 11)],
            ),
        ).toBe('• [b]Изменены записи:[/b] Поставка. Комплект: Офис');
    });

    it('скобки в названии и продолжение длинной записи лишних строк не дают', () => {
        const long = splitTimelineEntry(
            {
                ...entry('v1', 'Поставка: Юрист [1]'),
                description: ['а', 'б', 'в']
                    .map(text => `${RPA_HEADER_PREFIX}${text}[/color][/b]`)
                    .join('\n\n'),
            },
            60,
        );
        const known = long.map((item, index) => written(item, 20 - index));

        expect(long).toHaveLength(3);
        expect(describeTimelineChanges(long, known)).toBeNull();
        expect(describeTimelineChanges(long.slice(0, 1), known)).toBe(
            '• [b]Изменены записи:[/b] Поставка: Юрист (1)',
        );
    });

    it('новые документы в папке названы по именам, даже когда состав прежний', () => {
        const known = [written(disk, 13), written(main, 12)];

        expect(
            describeTimelineChanges(
                [diskOf('Отчёт (1).docx', 'Договор [новый].docx'), main],
                known,
            ),
        ).toBe(
            '• [b]Новые документы:[/b] Отчёт (1).docx; Договор (новый).docx',
        );
        // папки раньше не было: о ней говорит сама новая запись
        expect(
            describeTimelineChanges([disk, main], [written(main, 12)]),
        ).toBeNull();
    });

    it('записи до меток: сравнивать их не с чем, сказано о замене', () => {
        expect(
            describeTimelineChanges([disk, main], [oldDisk, oldComposition]),
        ).toBe('• Прежние записи о составе заменены новыми');
    });
});
