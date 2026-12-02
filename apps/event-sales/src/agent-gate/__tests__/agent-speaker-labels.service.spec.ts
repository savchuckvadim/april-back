import { Logger } from '@nestjs/common';
import type {
    TranscriptSegment,
    TranscriptionPipelineView,
} from '@lib/call-lib';
import { AgentSpeakerLabelsService } from '../services/agent-speaker-labels.service';

/**
 * Подписи говорящих у внешнего агента: только при включённой разметке на
 * портале; настройка читается, только если подписи в строке есть; сбой
 * чтения или строка без домена — без подписей.
 */

const segments = (
    speaker: TranscriptSegment['speaker'],
): TranscriptSegment[] => [
    { startSec: 0, endSec: 4, speaker, text: 'Добрый день' },
];

const rowOf = (
    speaker: TranscriptSegment['speaker'],
    domain: string | null = 'test.bitrix24.ru',
): TranscriptionPipelineView =>
    ({
        id: '1',
        domain,
        text: 'Добрый день',
        segments: segments(speaker),
    }) as TranscriptionPipelineView;

function makeService(read: () => Promise<unknown>) {
    const settings = { getByDomain: jest.fn(read) };

    return {
        service: new AgentSpeakerLabelsService(settings as never),
        settings,
    };
}

describe('AgentSpeakerLabelsService', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('подписей нет — та же строка, настройки не читаются', async () => {
        const { service, settings } = makeService(() =>
            Promise.resolve({ speakerLabelsEnabled: true }),
        );
        const row = rowOf('unknown');

        await expect(service.rowOf(row)).resolves.toBe(row);
        expect(settings.getByDomain).not.toHaveBeenCalled();
    });

    it.each([
        ['включена', { speakerLabelsEnabled: true }, 'manager'],
        ['выключена', { speakerLabelsEnabled: false }, 'unknown'],
        ['не задана', { speakerLabelsEnabled: null }, 'unknown'],
        ['настроек портала нет', null, 'unknown'],
    ])('разметка %s — говорящий %s', async (_title, record, speaker) => {
        const { service } = makeService(() => Promise.resolve(record));

        const seen = await service.rowOf(rowOf('manager'));

        expect(seen.segments?.[0].speaker).toBe(speaker);
    });

    it('настройки не прочитались — без подписей, причина в журнале', async () => {
        const { service } = makeService(() =>
            Promise.reject(new Error('нет связи')),
        );

        const seen = await service.rowOf(rowOf('manager'));

        expect(seen.segments?.[0].speaker).toBe('unknown');
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('нет связи'));
    });

    it('у строки нет домена — без подписей, настройки не читаются', async () => {
        const { service, settings } = makeService(() =>
            Promise.resolve({ speakerLabelsEnabled: true }),
        );

        const seen = await service.rowOf(rowOf('manager', null));

        expect(seen.segments?.[0].speaker).toBe('unknown');
        expect(settings.getByDomain).not.toHaveBeenCalled();
    });

    it('transcriptOf: без сегментов — текст записи', async () => {
        const { service } = makeService(() => Promise.resolve(null));

        await expect(
            service.transcriptOf({
                ...rowOf('unknown'),
                segments: null,
            }),
        ).resolves.toBe('Добрый день');
    });
});
