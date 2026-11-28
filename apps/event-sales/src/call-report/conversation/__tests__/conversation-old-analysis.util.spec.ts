import type { AiEntityDto } from '@lib/call-lib';
import { replacedAnalysisOf } from '../conversation-old-analysis.util';

/**
 * Какой прежний разбор главной записи заменяется разбором разговора:
 * действующий; у записи, только что переставшей быть ранней, — последний
 * снятый.
 */

const record = (id: string, over: Record<string, unknown> = {}): AiEntityDto =>
    ({
        id,
        type: 'agent-analysis',
        status: 'done',
        transcription_id: '2',
        ...over,
    }) as unknown as AiEntityDto;

describe('replacedAnalysisOf', () => {
    it('есть действующий разбор: он и заменяется, замена зависит от состава', () => {
        const active = record('70');

        for (const released of [false, true]) {
            expect(
                replacedAnalysisOf(
                    [record('60', { status: 'superseded' }), active],
                    released,
                ),
            ).toEqual({ old: active, always: false });
        }
    });

    it('действующего нет, запись не освобождалась от пометки — заменять нечего', () => {
        expect(
            replacedAnalysisOf([record('60', { status: 'superseded' })], false),
        ).toBeNull();
        expect(replacedAnalysisOf([], false)).toBeNull();
    });

    it('запись освободилась от пометки: заменяется последний снятый разбор, замена обязательна', () => {
        const older = record('60', { status: 'superseded' });
        const latest = record('72', { status: 'superseded' });

        expect(replacedAnalysisOf([older, latest], true)).toEqual({
            old: latest,
            always: true,
        });
    });

    it('номера сравниваются как числа (9 меньше 10)', () => {
        const nine = record('9', { status: 'superseded' });
        const ten = record('10', { status: 'superseded' });

        expect(replacedAnalysisOf([ten, nine], true)?.old).toBe(ten);
    });

    it('записи других типов (пометка, классификация) не считаются разбором', () => {
        expect(
            replacedAnalysisOf(
                [
                    record('30', { type: 'conversation-record' }),
                    record('31', { type: 'call-classify' }),
                ],
                true,
            ),
        ).toBeNull();
    });
});
