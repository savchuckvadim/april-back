import type { TranscriptionPipelineView } from '@lib/call-lib';
import {
    conversationRows,
    makeResolution,
} from './conversation-analysis.fixture';
import {
    SMART_INFO,
    earlyAnalysis,
    earlyMarker,
    makeEarlyCardService,
    spyOnEarlyCardLog,
} from './conversation-early-card.fixture';

/**
 * След в Битриксе у ранних записей разговора, записи которого привязаны к
 * разным сущностям CRM (склейка по ослабленному ключу): запись в таймлайн
 * карточки самой ранней записи делается как обычно, а её дело к карточке
 * главной (она у другой сущности) не привязывается — строка в журнал.
 * Настоящего Битрикса нет: подставки.
 */

const MAIN_ITEM = 777;

/** Разговор из трёх записей: первая — из карточки контакта, вторая и главная — по сделке. */
function mixedRows(): TranscriptionPipelineView[] {
    const rows = conversationRows(3);
    rows[0] = { ...rows[0], entityType: 'contact', entityId: '55' };

    return rows;
}

/** Ранние записи 1 и 2 с карточками 601 и 602 и пометками (дела звонков — 501 и 502). */
const withCards = () => [
    earlyAnalysis('1', '601'),
    earlyAnalysis('2', '602'),
    earlyMarker('1'),
    earlyMarker('2'),
];

const SKIP_LINE =
    'Запись 1: дело звонка не привязано к карточке #777 главной записи 3 — записи разговора привязаны к разным сущностям CRM (contact:55 и deal:9001)';

describe('ConversationEarlyCardService — записи разных сущностей CRM', () => {
    let log: ReturnType<typeof spyOnEarlyCardLog>;
    beforeEach(() => {
        log = spyOnEarlyCardLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('дело записи другой сущности к карточке главной не привязывается, записи той же сущности — привязывается', async () => {
        const { service, activity } = makeEarlyCardService({
            records: withCards(),
        });

        await service.noteEarlyRecords(makeResolution(mixedRows()), MAIN_ITEM);

        expect(activity.addBinding).toHaveBeenCalledTimes(1);
        expect(activity.addBinding).toHaveBeenCalledWith(
            502,
            SMART_INFO.entityTypeId,
            MAIN_ITEM,
        );
        expect(log.log).toHaveBeenCalledWith(SKIP_LINE);
        expect(log.warn).not.toHaveBeenCalled();
    });

    it('запись в таймлайн своей карточки делается обеим ранним записям', async () => {
        const { service, timeline } = makeEarlyCardService({
            records: withCards(),
        });

        await service.noteEarlyRecords(makeResolution(mixedRows()), MAIN_ITEM);

        expect(
            timeline.addTimelineComment.mock.calls.map(
                ([comment]) => comment.ENTITY_ID,
            ),
        ).toEqual([601, 602]);
    });

    it('все ранние записи — другой сущности и писать в их карточки нечего: Битрикс не готовится', async () => {
        const rows = conversationRows(2);
        rows[0] = { ...rows[0], entityType: 'contact', entityId: '55' };
        const { service, pbxService, activity } = makeEarlyCardService({
            records: [earlyMarker('1')],
        });

        await service.noteEarlyRecords(makeResolution(rows), MAIN_ITEM);

        expect(pbxService.init).not.toHaveBeenCalled();
        expect(activity.addBinding).not.toHaveBeenCalled();
        expect(log.log).toHaveBeenCalledWith(
            expect.stringContaining(
                'Запись 1: дело звонка не привязано к карточке #777',
            ),
        );
    });

    it('другая сделка — тоже другая сущность', async () => {
        const rows = conversationRows(2);
        rows[0] = { ...rows[0], entityId: '9002' };
        const { service, activity } = makeEarlyCardService({
            records: [earlyMarker('1')],
        });

        await service.noteEarlyRecords(makeResolution(rows), MAIN_ITEM);

        expect(activity.addBinding).not.toHaveBeenCalled();
        expect(log.log).toHaveBeenCalledWith(
            expect.stringContaining('(deal:9002 и deal:9001)'),
        );
    });

    it('у главной нет карточки — привязывать некуда, строки о пропуске нет', async () => {
        const { service, activity, timeline } = makeEarlyCardService({
            records: withCards(),
        });

        await service.noteEarlyRecords(makeResolution(mixedRows()), null);

        expect(activity.addBinding).not.toHaveBeenCalled();
        expect(timeline.addTimelineComment).toHaveBeenCalledTimes(2);
        expect(log.log).not.toHaveBeenCalledWith(
            expect.stringContaining('разным сущностям CRM'),
        );
    });
});
