import { transcriptionProviderRecordOf } from '../provider/transcription-provider-record.util';
import { spendProviderOf } from '../lib/transcription-spend.util';
import { input, makeRouter, makeWhisper } from './transcription-router.fixture';

/**
 * 08.12.2026: облачный Whisper пишется в `transcriptions.provider` с
 * облаком, чтобы расход отличал платный Cloud.ru от бесплатного Groq. Коды
 * маршрутов (TranscriptionProvider) не меняются — только запись в базу.
 */
describe('transcriptionProviderRecordOf — запись распознавателя в базу', () => {
    it('облачный Whisper — с облаком', () => {
        expect(
            transcriptionProviderRecordOf({
                provider: 'local-whisper',
                whisperCloud: 'groq',
            }),
        ).toBe('local-whisper:groq');
        expect(
            transcriptionProviderRecordOf({
                provider: 'local-whisper',
                whisperCloud: 'cloudru',
            }),
        ).toBe('local-whisper:cloudru');
    });

    it('свой сервер Whisper и остальные распознаватели — как раньше', () => {
        expect(
            transcriptionProviderRecordOf({ provider: 'local-whisper' }),
        ).toBe('local-whisper');
        expect(transcriptionProviderRecordOf({ provider: 'yandex' })).toBe(
            'yandex',
        );
        expect(
            transcriptionProviderRecordOf({ provider: 'bitrix-vibecode' }),
        ).toBe('bitrix-vibecode');
    });

    it('облако у не-Whisper не дописывается', () => {
        expect(
            transcriptionProviderRecordOf({
                provider: 'yandex',
                whisperCloud: 'cloudru',
            }),
        ).toBe('yandex');
    });

    it('записанное читается расходом в нужную строку', () => {
        expect(
            spendProviderOf(
                transcriptionProviderRecordOf({
                    provider: 'local-whisper',
                    whisperCloud: 'cloudru',
                }),
            ),
        ).toBe('whisper-cloudru');
        expect(
            spendProviderOf(
                transcriptionProviderRecordOf({
                    provider: 'local-whisper',
                    whisperCloud: 'groq',
                }),
            ),
        ).toBe('whisper-groq');
        expect(
            spendProviderOf(
                transcriptionProviderRecordOf({ provider: 'local-whisper' }),
            ),
        ).toBe('whisper');
    });
});

describe('TranscriptionRouterService — облако Whisper в итоге звонка', () => {
    const routeToWhisper = (cloud: 'groq' | 'cloudru' | null) => {
        const whisper = makeWhisper(true);
        whisper.transcribeDetailed.mockResolvedValueOnce({
            text: 'whisper text',
            segments: null,
            cloud,
        });
        return makeRouter({ TRANSCRIPTION_PROVIDER: 'whisper' }, { whisper })
            .router;
    };

    it('ответил Cloud.ru — whisperCloud в итоге, в базу local-whisper:cloudru', async () => {
        const result = await routeToWhisper('cloudru').transcribe(input);
        expect(result).toEqual({
            text: 'whisper text',
            provider: 'local-whisper',
            segments: null,
            whisperCloud: 'cloudru',
        });
        expect(transcriptionProviderRecordOf(result)).toBe(
            'local-whisper:cloudru',
        );
    });

    it('ответил Groq — local-whisper:groq', async () => {
        const result = await routeToWhisper('groq').transcribe(input);
        expect(transcriptionProviderRecordOf(result)).toBe(
            'local-whisper:groq',
        );
    });

    it('ответил свой сервер — облака нет, в базу local-whisper', async () => {
        const result = await routeToWhisper(null).transcribe(input);
        expect(result).not.toHaveProperty('whisperCloud');
        expect(transcriptionProviderRecordOf(result)).toBe('local-whisper');
    });
});
