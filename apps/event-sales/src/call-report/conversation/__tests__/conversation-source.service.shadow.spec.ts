import type {
    TranscriptionConversationQuery,
    TranscriptionPipelineView,
} from '@lib/call-lib';
import {
    alwaysYes,
    fakeRedis,
    pairOf,
    permanentError,
    verdict,
    type ModelHandler,
} from './conversation-model.fixture';
import {
    DOMAIN,
    at,
    makeConversationService,
    makeRow,
    otherEntityMode,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.resolve в теневом режиме перезвона из другой
 * карточки (CALL_CONVERSATION_OTHER_ENTITY_MODE=shadow): применяемый
 * результат — тот же, что при `off` (тот же запрос, та же цепочка), а пары
 * с записями других карточек проверяются отдельным запросом после него —
 * только для журнала; сбой тени на результат не влияет. Хранилище, шлюз и
 * Redis подставные.
 */

const ids = (rows: { id: string }[] | undefined) => rows?.map(row => row.id);

/** Первая запись (сделка) кончается на 60-й секунде; вторая — через `gapMin` минут. */
const afterMinutes = (gapMin: number): Date => at(60 + gapMin * 60);

/** Запись в карточке контакта 55. */
const contactRow = (id: number, startedAt: Date): TranscriptionPipelineView =>
    makeRow(id, {
        entityType: 'contact',
        entityId: '55',
        callStartedAt: startedAt,
    });

/** Перезвон из карточки контакта через `gapMin` минут после конца первой записи. */
const contactCallback = (gapMin: number) => [
    makeRow(1),
    contactRow(2, afterMinutes(gapMin)),
];

/** Две записи сделки и сразу за ними запись контакта. */
const dealDealContact = () => [
    makeRow(1),
    makeRow(2, { callStartedAt: afterMinutes(2) }),
    contactRow(3, at(360)),
];

/** Сделка 0–5 мин, контакт 7–12, снова сделка с 24-й. */
const dealContactDeal = () => [
    makeRow(1, { durationSec: '300' }),
    makeRow(2, {
        entityType: 'contact',
        entityId: '55',
        callStartedAt: at(420),
        durationSec: '300',
    }),
    makeRow(3, { callStartedAt: at(1440), durationSec: '300' }),
];

/** Строки журнала склейки (уровня log). */
const conversationLines = (log: ReturnType<typeof spyOnServiceLog>) =>
    log.log.mock.calls
        .map(([line]) => String(line))
        .filter(line => line.startsWith('Разговор из нескольких записей'));

const shadowLines = (log: ReturnType<typeof spyOnServiceLog>) =>
    conversationLines(log).filter(line => line.includes('теневая проверка'));

/** Результат resolve в режиме `mode` на тех же входах — строкой, байт в байт. */
async function resolvedAs(
    mode: 'off' | 'shadow',
    rows: readonly TranscriptionPipelineView[],
    anchorId: number,
    handler: ModelHandler,
    breakShadow?: (fixture: ReturnType<typeof makeConversationService>) => void,
): Promise<string> {
    const fixture = makeConversationService({
        rows,
        settings: otherEntityMode(mode),
        handler,
    });
    breakShadow?.(fixture);

    return JSON.stringify(await fixture.service.resolve(DOMAIN, anchorId));
}

/** Запрос соседей по всем сущностям менеджера (теневой) падает. */
const failManagerQuery = (
    fixture: ReturnType<typeof makeConversationService>,
): void => {
    const original = fixture.findConversationCandidates.getMockImplementation();
    fixture.findConversationCandidates.mockImplementation(
        (domain: string, query: TranscriptionConversationQuery) =>
            query.entity === null
                ? Promise.reject(new Error('база недоступна'))
                : original!(domain, query),
    );
};

/** Чтение строки записи 3 — контакта, её читает только тень — падает сбоем хранилища. */
const failContactRead = (
    fixture: ReturnType<typeof makeConversationService>,
): void => {
    const original = fixture.findPipelineById.getMockImplementation();
    fixture.findPipelineById.mockImplementation((id: string) =>
        id === '3'
            ? Promise.reject(new Error('соединение сброшено'))
            : original!(id),
    );
};

const SCENARIOS: [string, () => TranscriptionPipelineView[]][] = [
    ['перезвон из контакта через 3 минуты', () => contactCallback(3)],
    ['две записи сделки и контакт', dealDealContact],
    ['сделка — контакт — сделка', dealContactDeal],
];

const HANDLERS: [string, ModelHandler][] = [
    ['модель «да»', alwaysYes],
    ['модель «нет»', () => verdict(false)],
    [
        'модель не отвечает',
        () => {
            throw permanentError();
        },
    ],
];

describe('теневой режим: применяемый результат побайтно равен режиму off', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it.each(SCENARIOS)(
        '%s — от каждой записи, при любом ответе модели',
        async (_title, rowsOf) => {
            const rows = rowsOf();
            for (const [, handler] of HANDLERS) {
                for (const row of rows) {
                    const anchorId = Number(row.id);

                    expect(
                        await resolvedAs('shadow', rows, anchorId, handler),
                    ).toBe(await resolvedAs('off', rows, anchorId, handler));
                }
            }
        },
    );

    it('теневой запрос соседей падает — результат как при off, одна строка warn', async () => {
        const rows = dealDealContact();
        const log = spyOnServiceLog();

        const shadow = await resolvedAs(
            'shadow',
            rows,
            2,
            alwaysYes,
            failManagerQuery,
        );
        const warnings = log.warn.mock.calls.map(([line]) => String(line));
        const off = await resolvedAs('off', rows, 2, alwaysYes);

        expect(shadow).toBe(off);
        expect(JSON.parse(shadow)).not.toBeNull();
        expect(warnings).toEqual([
            `Разговор из нескольких записей (${DOMAIN}), запись 2: теневая проверка не удалась, на разбор это не влияет: база недоступна`,
        ]);
    });

    it('чтение записи соседа в тени падает — результат как при off, одна строка warn', async () => {
        const rows = dealDealContact();
        const log = spyOnServiceLog();

        const shadow = await resolvedAs(
            'shadow',
            rows,
            2,
            alwaysYes,
            failContactRead,
        );
        const warnings = log.warn.mock.calls.map(([line]) => String(line));

        expect(shadow).toBe(await resolvedAs('off', rows, 2, alwaysYes));
        expect(warnings).toEqual([
            `Разговор из нескольких записей (${DOMAIN}), запись 2: теневая проверка не удалась, на разбор это не влияет: соединение сброшено`,
        ]);
    });

    it('сначала запрос по сущности якоря (как при off), потом отдельный теневой — по всем сущностям менеджера', async () => {
        const { service, findConversationCandidates } = makeConversationService(
            {
                rows: dealDealContact(),
                settings: otherEntityMode('shadow'),
            },
        );

        await service.resolve(DOMAIN, 2);

        expect(
            findConversationCandidates.mock.calls.map(
                ([, query]) => query.entity,
            ),
        ).toEqual([{ type: 'deal', id: '9001' }, null]);
    });
});

describe('теневой режим: журнал', () => {
    let log: ReturnType<typeof spyOnServiceLog>;
    beforeEach(() => {
        log = spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('пара проверена моделью, в журнал — «была бы склейка: да», но записи не склеены', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(3),
            settings: otherEntityMode('shadow'),
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(1);
        expect(conversationLines(log)).toContain(
            `Разговор из нескольких записей (${DOMAIN}), теневая проверка записей 1 и 2; разные карточки CRM (deal:9001 и contact:55): ответ «да», уверенность high — была бы склейка: да; записи не склеиваются`,
        );
    });

    it('«нет» — «была бы склейка: нет»', async () => {
        const { service } = makeConversationService({
            rows: contactCallback(3),
            settings: otherEntityMode('shadow'),
            handler: () => verdict(false),
        });

        await service.resolve(DOMAIN, 1);

        expect(shadowLines(log).join('\n')).toContain(
            'ответ «нет», уверенность high — была бы склейка: нет',
        );
    });

    it('своя карточка склеивается как обычно; запись другой карточки в разговор не входит, расход тени — своей строкой', async () => {
        const { service, calls } = makeConversationService({
            rows: dealDealContact(),
            settings: otherEntityMode('shadow'),
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        // Пара своей карточки и теневая пара с контактом.
        expect(calls).toHaveLength(2);
        expect(pairOf(calls[1])).toEqual([2, 3]);
        // В расход разбора — только пара своей карточки; тень — строкой журнала.
        expect(found?.completions).toHaveLength(1);
        expect(conversationLines(log)).toContain(
            `Разговор из нескольких записей (${DOMAIN}), запись 2: теневые проверки, в расход разбора не входят; проверок у модели 1, из кэша 0, токенов 120`,
        );
        expect(conversationLines(log)).toContain(
            `Разговор из нескольких записей (${DOMAIN}): записи 1, 2; паузы 120 с; проверок у модели 1, из кэша 0`,
        );
    });

    it('одна пара пишется в журнал один раз: от второй её записи ответ из кэша не пишется', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(3),
            settings: otherEntityMode('shadow'),
            redis: fakeRedis(),
        });

        await service.resolve(DOMAIN, 1);
        await service.resolve(DOMAIN, 2);

        expect(calls).toHaveLength(1);
        expect(
            shadowLines(log).filter(line => line.includes('записей 1 и 2')),
        ).toHaveLength(1);
        expect(conversationLines(log)).toContain(
            `Разговор из нескольких записей (${DOMAIN}), запись 2: теневые проверки, в расход разбора не входят; проверок у модели 0, из кэша 1, токенов 0`,
        );
    });

    it('ответ, полученный в тени для разных карточек, не обслуживает ту же пару как одну карточку', async () => {
        const redis = fakeRedis();
        const shadow = makeConversationService({
            rows: contactCallback(3),
            settings: otherEntityMode('shadow'),
            redis,
        });
        await shadow.service.resolve(DOMAIN, 2);
        // Та же пара, но у первой записи теперь та же карточка контакта.
        const same = makeConversationService({
            rows: [contactRow(1, at(0)), contactRow(2, afterMinutes(3))],
            settings: otherEntityMode('off'),
            redis,
        });

        await same.service.resolve(DOMAIN, 2);

        expect(same.calls).toHaveLength(1);
        expect([...redis.store.keys()].sort()).toEqual([
            'event-sales:conversation-check:v2:different:1:2',
            'event-sales:conversation-check:v2:same:1:2',
        ]);
    });

    it('запись соседа не нашлась — пары нет, предупреждений нет', async () => {
        const { service, calls } = makeConversationService({
            rows: contactCallback(3),
            settings: otherEntityMode('shadow'),
            store: { unreadable: [1] },
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(0);
        expect(log.warn).not.toHaveBeenCalled();
    });
});
