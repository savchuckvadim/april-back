import {
    REANALYSIS_TRANSCRIPT_REPLACED_FIELD,
    transcriptReplacedAtOf,
    withTranscriptReplacedMark,
} from '../reanalysis-transcript-replaced.types';

/**
 * Метка «расшифровка заменена» в `user_result` записи разбора: ставится
 * поверх прежней нагрузки, читается только непустой строкой.
 */
const AT = new Date('2026-12-07T09:30:00.000Z');

describe('метка «расшифровка заменена»', () => {
    it('ставится поверх нагрузки: остальные поля как были, время — ISO', () => {
        const before = {
            callType: 'cold',
            manualCallType: 'decision',
            reanalysisRun: 'list:3f9a1c0b7d2e',
            conversation: { records: [{ order: 1 }] },
        };
        const marked = withTranscriptReplacedMark(before, AT);
        expect(marked).toEqual({
            ...before,
            [REANALYSIS_TRANSCRIPT_REPLACED_FIELD]: '2026-12-07T09:30:00.000Z',
        });
        expect(before).not.toHaveProperty(REANALYSIS_TRANSCRIPT_REPLACED_FIELD);
        expect(transcriptReplacedAtOf(marked)).toBe('2026-12-07T09:30:00.000Z');
    });

    it('повторная замена обновляет время', () => {
        const later = new Date('2026-12-08T10:00:00.000Z');
        const twice = withTranscriptReplacedMark(
            withTranscriptReplacedMark({ callType: 'cold' }, AT),
            later,
        );
        expect(transcriptReplacedAtOf(twice)).toBe(later.toISOString());
    });

    it('нагрузка не объект — только метка', () => {
        for (const value of [null, undefined, 'текст', [1, 2]]) {
            expect(withTranscriptReplacedMark(value, AT)).toEqual({
                [REANALYSIS_TRANSCRIPT_REPLACED_FIELD]: AT.toISOString(),
            });
        }
    });

    it('метки нет, пустая или не строка — null', () => {
        expect(transcriptReplacedAtOf({ callType: 'cold' })).toBeNull();
        expect(transcriptReplacedAtOf(null)).toBeNull();
        expect(transcriptReplacedAtOf('строка')).toBeNull();
        expect(
            transcriptReplacedAtOf({
                [REANALYSIS_TRANSCRIPT_REPLACED_FIELD]: '',
            }),
        ).toBeNull();
        expect(
            transcriptReplacedAtOf({
                [REANALYSIS_TRANSCRIPT_REPLACED_FIELD]: 1,
            }),
        ).toBeNull();
    });
});
