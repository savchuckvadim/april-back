import {
    speakerLabelsDiffer,
    withRetestSpeakerLabels,
} from '../use-cases/call-report-retest.util';

/**
 * Записи test-retest и подписи говорящих (S8): повторный прогон с подписями
 * несёт метку, и рядом лежат обе метки — разбор с подписями не сравнивается
 * молча с разбором без них.
 */
describe('speakerLabelsDiffer (R6)', () => {
    const labelled = { extra: { speakerLabels: true } };

    it('один с подписями, другой без — несравнимы; оба одинаковые — сравнимы', () => {
        expect(speakerLabelsDiffer({}, labelled)).toBe(true);
        expect(speakerLabelsDiffer(labelled, {})).toBe(true);
        expect(speakerLabelsDiffer(labelled, labelled)).toBe(false);
        expect(speakerLabelsDiffer({}, {})).toBe(false);
    });
});

describe('withRetestSpeakerLabels', () => {
    const payload = { summary: 'итог', extra: { longCall: { parts: 2 } } };

    it('подписей нет ни у исходного разбора, ни у прогона — нагрузка как есть', () => {
        expect(
            withRetestSpeakerLabels(payload, { summary: 'было' }, false),
        ).toBe(payload);
    });

    it('прогон с подписями, исходный без — метка прогона и обе метки рядом', () => {
        expect(
            withRetestSpeakerLabels(payload, { summary: 'было' }, true),
        ).toEqual({
            summary: 'итог',
            extra: { longCall: { parts: 2 }, speakerLabels: true },
            retestSpeakerLabels: { original: false, rerun: true },
        });
    });

    it('исходный с подписями, прогон без — обе метки, метки прогона нет', () => {
        const result = withRetestSpeakerLabels(
            payload,
            { extra: { speakerLabels: true } },
            false,
        );

        expect(result.retestSpeakerLabels).toEqual({
            original: true,
            rerun: false,
        });
        expect(result.extra).toEqual({ longCall: { parts: 2 } });
    });
});
