import { Logger } from '@nestjs/common';
import type { TranscriptSegment } from '@lib/call-lib';
import { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { prepareAgentAnalysis } from '../services/agent-analysis-prepare.util';
import {
    readSpeakerLabelsMark,
    SPEAKER_LABELS_MARK_KEY,
    withSpeakerLabelsMark,
} from '../services/agent-analysis-speaker-mark.util';

/**
 * Метка «разбор по расшифровке с подписями говорящих» (`extra.speakerLabels`):
 * ставится по сегментам, которые видела модель, и только когда подписи есть.
 */

const REQUIRED = {
    callType: 'presentation',
    summary: 'Итог разбора',
    needsFound: false,
    presentationDone: false,
} as AgentCallAnalysisDto;

const LABELLED: TranscriptSegment[] = [
    { startSec: 0, endSec: 3, speaker: 'manager', text: 'Добрый день' },
    { startSec: 4, endSec: 6, speaker: 'client', text: 'Слушаю' },
];

const UNLABELLED: TranscriptSegment[] = LABELLED.map(segment => ({
    ...segment,
    speaker: 'unknown',
}));

const logger = () => {
    const instance = new Logger('test');
    jest.spyOn(instance, 'log').mockImplementation(() => undefined);
    jest.spyOn(instance, 'warn').mockImplementation(() => undefined);

    return instance;
};

describe('withSpeakerLabelsMark', () => {
    it('ключ метки — speakerLabels', () => {
        expect(SPEAKER_LABELS_MARK_KEY).toBe('speakerLabels');
    });

    it('подписи есть — метка в extra, прочие ключи extra целы', () => {
        const dto = {
            ...REQUIRED,
            extra: { longCall: { parts: 2 } },
        } as AgentCallAnalysisDto;

        expect(withSpeakerLabelsMark(dto, LABELLED).extra).toEqual({
            longCall: { parts: 2 },
            speakerLabels: true,
        });
        // Исходный разбор не меняется.
        expect(dto.extra).toEqual({ longCall: { parts: 2 } });
    });

    it('подписей нет или сегментов нет — тот же разбор, без метки', () => {
        expect(withSpeakerLabelsMark(REQUIRED, UNLABELLED)).toBe(REQUIRED);
        expect(withSpeakerLabelsMark(REQUIRED, null)).toBe(REQUIRED);
    });
});

describe('readSpeakerLabelsMark', () => {
    it('метка есть — true; нет, другая форма или не объект — false', () => {
        expect(readSpeakerLabelsMark({ extra: { speakerLabels: true } })).toBe(
            true,
        );
        expect(readSpeakerLabelsMark({ extra: { speakerLabels: 'да' } })).toBe(
            false,
        );
        expect(readSpeakerLabelsMark({ extra: {} })).toBe(false);
        expect(readSpeakerLabelsMark({})).toBe(false);
        expect(readSpeakerLabelsMark(null)).toBe(false);
    });
});

describe('prepareAgentAnalysis: метка разметки говорящих', () => {
    afterEach(() => jest.restoreAllMocks());

    it('по размеченным сегментам — extra.speakerLabels = true', () => {
        const prepared = prepareAgentAnalysis(
            '42',
            'call-report-analyzer',
            REQUIRED,
            60,
            logger(),
            LABELLED,
        );

        expect(prepared.extra).toEqual({ speakerLabels: true });
    });

    it('без подписей — разбор без метки, как раньше', () => {
        const prepared = prepareAgentAnalysis(
            '42',
            'call-report-analyzer',
            REQUIRED,
            60,
            logger(),
            UNLABELLED,
        );

        expect(prepared.extra).toBeUndefined();
    });
});
