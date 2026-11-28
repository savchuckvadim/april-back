import type { FakeAiRow } from './conversation-analysis.fixture';
import {
    PAGE_URL,
    SMART_INFO,
    earlyAnalysis,
    earlyMarker,
    makeEarlyCardService,
    spyOnEarlyCardLog,
} from './conversation-early-card.fixture';

/**
 * След в Битриксе у ранних записей разговора из нескольких записей (разбор
 * главной записи уже записан, ранние помечены): одна запись в таймлайн
 * карточки ранней записи и привязка её дела к карточке главной. Сбой
 * Битрикса ничего не отменяет. Настоящего Битрикса нет: подставки.
 */

const MAIN_ITEM = 777;

/** У какой-нибудь пометки стоит признак «записано». */
const anyNoted = (rows: FakeAiRow[]): boolean =>
    rows.some(
        row =>
            (row.user_result as { cardNoted?: true } | undefined)?.cardNoted ===
            true,
    );

/** Ранние записи 1 и 2 с карточками 601 и 602 и пометками (дела звонков — 501 и 502). */
const withCards = () => [
    earlyAnalysis('1', '601'),
    earlyAnalysis('2', '602'),
    earlyMarker('1'),
    earlyMarker('2'),
];

/** Дословный текст записи в таймлайн для разговора из трёх записей. */
const NOTE_TEXT =
    'Этот звонок — часть разговора из 3 записей: связь прервалась, разговор продолжился следующим звонком. ' +
    `Полный разбор разговора — 🔎 [url=${PAGE_URL}]Открыть разбор звонка: расшифровка, запись и места разбора[/url].`;

describe('ConversationEarlyCardService', () => {
    let log: ReturnType<typeof spyOnEarlyCardLog>;
    beforeEach(() => {
        log = spyOnEarlyCardLog();
    });
    afterEach(() => jest.restoreAllMocks());

    describe('запись в таймлайн карточки ранней записи', () => {
        it('у каждой ранней записи с карточкой — одна запись: число записей и ссылка на разбор главной', async () => {
            const { service, resolution, timeline, callPageLinks } =
                makeEarlyCardService({ records: withCards() });

            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(timeline.addTimelineComment).toHaveBeenCalledTimes(2);
            expect(timeline.addTimelineComment).toHaveBeenNthCalledWith(1, {
                ENTITY_ID: 601,
                ENTITY_TYPE: 'DYNAMIC_1056',
                COMMENT: NOTE_TEXT,
                AUTHOR_ID: '17',
            });
            expect(timeline.addTimelineComment).toHaveBeenNthCalledWith(2, {
                ENTITY_ID: 602,
                ENTITY_TYPE: 'DYNAMIC_1056',
                COMMENT: NOTE_TEXT,
                AUTHOR_ID: '17',
            });
            // Ссылка — на страницу разбора ГЛАВНОЙ записи.
            expect(callPageLinks.urlFor).toHaveBeenCalledTimes(1);
            expect(callPageLinks.urlFor).toHaveBeenCalledWith('3');
        });

        it('после записи в пометке стоит признак «записано»; остальное содержимое пометки прежнее', async () => {
            const { service, resolution, rows } = makeEarlyCardService({
                records: withCards(),
            });

            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(rows.find(row => row.id === '210')?.user_result).toEqual({
                mainTranscriptionId: 3,
                order: 1,
                cardNoted: true,
            });
            expect(rows.find(row => row.id === '220')?.user_result).toEqual({
                mainTranscriptionId: 3,
                order: 2,
                cardNoted: true,
            });
        });

        it('повторный вызов запись в таймлайн не дублирует', async () => {
            const { service, resolution, timeline } = makeEarlyCardService({
                records: withCards(),
            });

            await service.noteEarlyRecords(resolution, MAIN_ITEM);
            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(timeline.addTimelineComment).toHaveBeenCalledTimes(2);
        });

        it('разговор вырос и пометка заменена новой (без признака): запись делается заново — ссылка другая', async () => {
            const { service, resolution, timeline, rows } =
                makeEarlyCardService({ records: withCards() });
            await service.noteEarlyRecords(resolution, MAIN_ITEM);
            // Прежняя пометка снята, создана новая — признака на ней нет.
            for (const row of rows) {
                if (row.type === 'conversation-record') {
                    row.status = 'superseded';
                }
            }
            rows.push(earlyMarker('1', { id: '211' }));

            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(timeline.addTimelineComment).toHaveBeenCalledTimes(3);
        });

        it('нет адреса страницы разбора (нет секрета ссылок): запись без ссылки', async () => {
            for (const pageUrl of [null, new Error('нет секрета')]) {
                const { service, resolution, timeline } = makeEarlyCardService({
                    records: withCards(),
                    pageUrl,
                });

                await service.noteEarlyRecords(resolution, MAIN_ITEM);

                expect(timeline.addTimelineComment).toHaveBeenCalledTimes(2);
                expect(
                    timeline.addTimelineComment.mock.calls[0][0].COMMENT,
                ).toBe(
                    'Этот звонок — часть разговора из 3 записей: связь прервалась, разговор продолжился следующим звонком.',
                );
            }
        });
    });

    describe('привязка дела к карточке главной записи', () => {
        it('дело звонка каждой ранней записи привязывается к карточке главной', async () => {
            const { service, resolution, activity } = makeEarlyCardService({
                records: withCards(),
            });

            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(activity.addBinding).toHaveBeenCalledTimes(2);
            expect(activity.addBinding).toHaveBeenNthCalledWith(
                1,
                501,
                SMART_INFO.entityTypeId,
                MAIN_ITEM,
            );
            expect(activity.addBinding).toHaveBeenNthCalledWith(
                2,
                502,
                SMART_INFO.entityTypeId,
                MAIN_ITEM,
            );
        });

        it('«уже привязано» — успех: предупреждений нет', async () => {
            const { service, resolution } = makeEarlyCardService({
                records: withCards(),
                bindError: new Error('ALREADY_BOUND'),
            });

            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(log.warn).not.toHaveBeenCalled();
            expect(log.error).not.toHaveBeenCalled();
        });

        it('у главной нет карточки: дело не привязывается, запись в таймлайн ранней карточки идёт', async () => {
            const { service, resolution, activity, timeline } =
                makeEarlyCardService({ records: withCards() });

            await service.noteEarlyRecords(resolution, null);

            expect(activity.addBinding).not.toHaveBeenCalled();
            expect(timeline.addTimelineComment).toHaveBeenCalledTimes(2);
        });

        it('у ранней записи нет карточки: только привязка дела, в таймлайн ничего', async () => {
            const { service, resolution, activity, timeline, rows } =
                makeEarlyCardService({
                    records: [earlyMarker('1'), earlyMarker('2')],
                });

            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(timeline.addTimelineComment).not.toHaveBeenCalled();
            expect(activity.addBinding).toHaveBeenCalledTimes(2);
            expect(anyNoted(rows)).toBe(false);
        });

        it('карточка есть у одной ранней записи из двух: запись только ей, привязка обеим', async () => {
            const { service, resolution, activity, timeline } =
                makeEarlyCardService({
                    records: [
                        earlyAnalysis('2', '602'),
                        earlyMarker('1'),
                        earlyMarker('2'),
                    ],
                });

            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(timeline.addTimelineComment).toHaveBeenCalledTimes(1);
            expect(timeline.addTimelineComment.mock.calls[0][0].ENTITY_ID).toBe(
                602,
            );
            expect(activity.addBinding).toHaveBeenCalledTimes(2);
        });
    });

    describe('сбой Битрикса не роняет и ничего не отменяет', () => {
        it('запись в таймлайн не удалась: метод не бросает, признак не ставится, привязка делается, в журнале предупреждение', async () => {
            const { service, resolution, activity, rows } =
                makeEarlyCardService({
                    records: withCards(),
                    commentError: new Error('Битрикс недоступен'),
                });

            await expect(
                service.noteEarlyRecords(resolution, MAIN_ITEM),
            ).resolves.toBeUndefined();

            expect(activity.addBinding).toHaveBeenCalledTimes(2);
            expect(anyNoted(rows)).toBe(false);
            expect(log.warn).toHaveBeenCalledWith(
                expect.stringContaining('Битрикс недоступен'),
            );
        });

        it('привязка дела не удалась: метод не бросает, запись в таймлайн уже сделана', async () => {
            const { service, resolution, timeline } = makeEarlyCardService({
                records: withCards(),
                bindError: new Error('дело удалено'),
            });

            await expect(
                service.noteEarlyRecords(resolution, MAIN_ITEM),
            ).resolves.toBeUndefined();

            expect(timeline.addTimelineComment).toHaveBeenCalledTimes(2);
            expect(log.warn).toHaveBeenCalledWith(
                expect.stringContaining('дело удалено'),
            );
        });

        it('подготовка Битрикса упала: метод не бросает, ошибка в журнале', async () => {
            const { service, resolution } = makeEarlyCardService({
                records: withCards(),
                initError: new Error('нет доступа к порталу'),
            });

            await expect(
                service.noteEarlyRecords(resolution, MAIN_ITEM),
            ).resolves.toBeUndefined();

            expect(log.error).toHaveBeenCalledWith(
                expect.stringContaining('нет доступа к порталу'),
            );
        });

        it('сбой чтения записей ais: метод не бросает, ошибка в журнале', async () => {
            const { service, resolution, ai } = makeEarlyCardService({
                records: withCards(),
            });
            ai.findByTranscriptionIds.mockRejectedValue(new Error('база'));

            await expect(
                service.noteEarlyRecords(resolution, MAIN_ITEM),
            ).resolves.toBeUndefined();

            expect(log.error).toHaveBeenCalledWith(
                expect.stringContaining('база'),
            );
        });
    });

    describe('когда в Битрикс не ходим совсем', () => {
        it('смарт «AI-анализ звонков» на портале не установлен', async () => {
            const { service, resolution, pbxService, ai } =
                makeEarlyCardService({ records: withCards(), noSmart: true });

            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(pbxService.init).not.toHaveBeenCalled();
            expect(ai.findByTranscriptionIds).not.toHaveBeenCalled();
        });

        it('карточки главной нет и в ранние карточки писать нечего: Битрикс не готовится', async () => {
            const { service, resolution, pbxService } = makeEarlyCardService({
                records: [earlyMarker('1'), earlyMarker('2')],
            });

            await service.noteEarlyRecords(resolution, null);

            expect(pbxService.init).not.toHaveBeenCalled();
        });

        it('ранних записей нет (разговор из одной записи): ни базы, ни Битрикса', async () => {
            const { service, ai, pbxService, resolution } =
                makeEarlyCardService({ records: withCards() });
            const single = { ...resolution, rows: resolution.rows.slice(2) };

            await service.noteEarlyRecords(single, MAIN_ITEM);

            expect(pbxService.init).not.toHaveBeenCalled();
            expect(ai.findByTranscriptionIds).not.toHaveBeenCalled();
        });

        it('Битрикс берётся у PBXService на вызов: на домене главной записи', async () => {
            const { service, resolution, pbxService } = makeEarlyCardService({
                records: withCards(),
            });

            await service.noteEarlyRecords(resolution, MAIN_ITEM);

            expect(pbxService.init).toHaveBeenCalledTimes(1);
            expect(pbxService.init).toHaveBeenCalledWith('test.bitrix24.ru');
        });
    });
});
