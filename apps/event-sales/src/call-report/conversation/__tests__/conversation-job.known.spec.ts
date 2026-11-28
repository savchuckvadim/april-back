import { knownRecordIdsOf, mainAnalyzePayload } from '../conversation-job.util';
import { analyzePayload } from './conversation-analysis.fixture';
import { makeRow } from './conversation-source.fixture';

/**
 * Подтверждённый состав разговора в задании ANALYZE главной записи: его кладёт
 * ранняя запись, а главная читает: состав годится, если в нём не меньше двух
 * номеров, они целые и последняя запись — та, что разбирается.
 */

const main = makeRow(3, { activityId: '503' });

describe('mainAnalyzePayload: состав разговора', () => {
    it('состав попадает в задание копией: номера записей по порядку', () => {
        const ids = ['1', '2', '3'];

        const payload = mainAnalyzePayload(analyzePayload('1'), main, ids);

        expect(payload?.conversationRecordIds).toEqual(['1', '2', '3']);
        expect(payload?.conversationRecordIds).not.toBe(ids);
        expect(payload).toMatchObject({
            transcriptionId: '3',
            activityId: 503,
        });
    });

    it('состава не передали — в задании поля нет совсем', () => {
        const payload = mainAnalyzePayload(analyzePayload('1'), main);

        expect(payload).not.toBeNull();
        expect(payload).not.toHaveProperty('conversationRecordIds');
    });

    it('главную запись нельзя собрать (нет номера активности) — null и со составом', () => {
        expect(
            mainAnalyzePayload(
                analyzePayload('1'),
                makeRow(3, { activityId: null }),
                ['1', '3'],
            ),
        ).toBeNull();
    });
});

describe('knownRecordIdsOf', () => {
    const payloadWith = (conversationRecordIds: unknown) =>
        analyzePayload('3', { conversationRecordIds }) as never;

    it('состав из двух и более записей, последняя — разбираемая: числа по порядку', () => {
        expect(knownRecordIdsOf(payloadWith(['2', '3']), '3')).toEqual([2, 3]);
        expect(knownRecordIdsOf(payloadWith(['1', '2', '3']), '3')).toEqual([
            1, 2, 3,
        ]);
    });

    it('состава в задании нет (одиночная запись, старое задание) — null', () => {
        expect(knownRecordIdsOf(analyzePayload('3') as never, '3')).toBeNull();
        expect(knownRecordIdsOf(payloadWith(undefined), '3')).toBeNull();
    });

    it('запись в составе не последняя или её в составе нет — null', () => {
        expect(knownRecordIdsOf(payloadWith(['3', '4']), '3')).toBeNull();
        expect(knownRecordIdsOf(payloadWith(['1', '2']), '3')).toBeNull();
    });

    it('меньше двух записей — null', () => {
        expect(knownRecordIdsOf(payloadWith(['3']), '3')).toBeNull();
        expect(knownRecordIdsOf(payloadWith([]), '3')).toBeNull();
    });

    it('не массив или в нём не номера (задание из Redis испорчено) — null', () => {
        expect(knownRecordIdsOf(payloadWith('1,2,3'), '3')).toBeNull();
        expect(knownRecordIdsOf(payloadWith(['1', 'x', '3']), '3')).toBeNull();
        expect(knownRecordIdsOf(payloadWith(['1', 2, '3']), '3')).toBeNull();
        expect(knownRecordIdsOf(payloadWith(['-1', '3']), '3')).toBeNull();
    });
});
