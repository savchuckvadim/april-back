import { Logger } from '@nestjs/common';
import {
    fakeGateway,
    permanentError,
    transientError,
    type ModelHandler,
} from '../../conversation/__tests__/conversation-model.fixture';
import { SpeakerLabelsService } from '../speaker-labels.service';
import {
    alternatingLabels,
    DOMAIN,
    expectedLabel,
    rowWith,
    unlabelledSegments,
} from './speaker-labels.fixture';

/**
 * SpeakerLabelsService.ensureSpeakerLabels: когда разметка зовёт модель и
 * пишет подписи в строку, а когда отдаёт строку как есть — и что любой сбой
 * не роняет разбор.
 */

interface SettingsOptions {
    enabled?: boolean;
    ownOrgNames?: string[];
    deepAnalysisModel?: string | null;
}

function makeService(
    handler: ModelHandler = alternatingLabels,
    settingsOptions: SettingsOptions = {},
) {
    const settings = {
        resolve: jest.fn().mockResolvedValue({
            speakerLabelsEnabled: settingsOptions.enabled ?? true,
            ownOrgNames: settingsOptions.ownOrgNames ?? [],
            deepAnalysisModel:
                settingsOptions.deepAnalysisModel === undefined
                    ? 'bitrix/deep'
                    : settingsOptions.deepAnalysisModel,
        }),
    };
    const model = fakeGateway(handler);
    const store = { saveSegments: jest.fn().mockResolvedValue(undefined) };
    const service = new SpeakerLabelsService(
        settings as never,
        model.gateway as never,
        store as never,
    );

    return { service, settings, store, ...model };
}

describe('SpeakerLabelsService.ensureSpeakerLabels', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    describe('ничего не делает', () => {
        it('настройка выключена — ни модели, ни записи, та же строка', async () => {
            const { service, calls, store } = makeService(alternatingLabels, {
                enabled: false,
            });
            const row = rowWith(unlabelledSegments(4));

            await expect(
                service.ensureSpeakerLabels(row, DOMAIN),
            ).resolves.toBe(row);
            expect(calls).toHaveLength(0);
            expect(store.saveSegments).not.toHaveBeenCalled();
        });

        it('сегментов нет (null или пусто) — настройки даже не читаются', async () => {
            const { service, settings, calls } = makeService();

            for (const segments of [null, []]) {
                const row = rowWith(segments);
                await expect(
                    service.ensureSpeakerLabels(row, DOMAIN),
                ).resolves.toBe(row);
            }
            expect(settings.resolve).not.toHaveBeenCalled();
            expect(calls).toHaveLength(0);
        });

        it('подписи уже есть хотя бы у одного сегмента — повторно не размечает', async () => {
            const { service, settings, calls, store } = makeService();
            const segments = unlabelledSegments(3);
            segments[1] = { ...segments[1], speaker: 'client' };
            const row = rowWith(segments);

            await expect(
                service.ensureSpeakerLabels(row, DOMAIN),
            ).resolves.toBe(row);
            expect(settings.resolve).not.toHaveBeenCalled();
            expect(calls).toHaveLength(0);
            expect(store.saveSegments).not.toHaveBeenCalled();
        });
    });

    describe('разметка удалась', () => {
        it('подписи — в строку через хранилище и в возвращённую строку', async () => {
            const { service, store } = makeService();
            const row = rowWith(unlabelledSegments(4));

            const result = await service.ensureSpeakerLabels(row, DOMAIN);

            const expected = unlabelledSegments(4).map((segment, index) => ({
                ...segment,
                speaker: expectedLabel(index),
            }));
            expect(result).toEqual({ ...row, segments: expected });
            expect(store.saveSegments).toHaveBeenCalledWith('42', expected);
            // Исходная строка не меняется.
            expect(row.segments?.[0].speaker).toBe('unknown');
        });

        it('один запрос: роль, домен, модель портала, тревога отложена, наши названия во входе', async () => {
            const { service, calls } = makeService(alternatingLabels, {
                ownOrgNames: ['Альфа-центр'],
            });

            await service.ensureSpeakerLabels(
                rowWith(unlabelledSegments(4)),
                DOMAIN,
            );

            expect(calls).toHaveLength(1);
            expect(calls[0]).toMatchObject({
                schemaName: 'call_speaker_labels',
                domain: DOMAIN,
                options: { model: 'bitrix/deep', deferExhaustedAlert: true },
            });
            expect(calls[0].user).toContain('«Альфа-центр»');
            expect(calls[0].user).toContain('РАЗМЕТЬ СТРОКИ 0–3:');
        });

        it('модели портала нет — модель не передаётся', async () => {
            const { service, calls } = makeService(alternatingLabels, {
                deepAnalysisModel: null,
            });

            await service.ensureSpeakerLabels(
                rowWith(unlabelledSegments(2)),
                DOMAIN,
            );

            expect(calls[0].options).toEqual({ deferExhaustedAlert: true });
        });

        it('длинная расшифровка — по окну на запрос, подписи строк контекста не берутся', async () => {
            const { service, calls, store } = makeService();

            const result = await service.ensureSpeakerLabels(
                rowWith(unlabelledSegments(320)),
                DOMAIN,
            );

            expect(calls).toHaveLength(3);
            expect(result.segments?.map(segment => segment.speaker)).toEqual(
                Array.from({ length: 320 }, (_, index) => expectedLabel(index)),
            );
            expect(store.saveSegments).toHaveBeenCalledTimes(1);
        });

        it('пропущенные строки ответа — unknown, остальные подписаны', async () => {
            const { service } = makeService(() => ({
                labels: [{ i: 0, s: 'manager' }],
            }));

            const result = await service.ensureSpeakerLabels(
                rowWith(unlabelledSegments(3)),
                DOMAIN,
            );

            expect(result.segments?.map(segment => segment.speaker)).toEqual([
                'manager',
                'unknown',
                'unknown',
            ]);
        });

        it('ответ не той формы, затем верный — повтор одного окна', async () => {
            const { service, calls } = makeService((call, index) =>
                index === 1 ? { wrong: true } : alternatingLabels(call, index),
            );

            const result = await service.ensureSpeakerLabels(
                rowWith(unlabelledSegments(2)),
                DOMAIN,
            );

            expect(calls).toHaveLength(2);
            expect(result.segments?.[0].speaker).toBe('manager');
        });

        it('временный сбой поставщика, затем ответ — повтор одного окна', async () => {
            const { service, calls } = makeService((call, index) => {
                if (index === 1) throw transientError();
                return alternatingLabels(call, index);
            });

            const result = await service.ensureSpeakerLabels(
                rowWith(unlabelledSegments(2)),
                DOMAIN,
            );

            expect(calls).toHaveLength(2);
            expect(result.segments?.[1].speaker).toBe('client');
        });
    });

    describe('сбой не роняет разбор: строка как была, ничего не записано', () => {
        it('модель недоступна (постоянная ошибка) — без повтора', async () => {
            const { service, calls, store } = makeService(() => {
                throw permanentError();
            });
            const row = rowWith(unlabelledSegments(2));

            await expect(
                service.ensureSpeakerLabels(row, DOMAIN),
            ).resolves.toBe(row);
            expect(calls).toHaveLength(1);
            expect(store.saveSegments).not.toHaveBeenCalled();
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('Разметка говорящих'),
            );
        });

        it('ответ не той формы обе попытки', async () => {
            const { service, calls, store } = makeService(() => ({
                labels: 'manager',
            }));
            const row = rowWith(unlabelledSegments(2));

            await expect(
                service.ensureSpeakerLabels(row, DOMAIN),
            ).resolves.toBe(row);
            expect(calls).toHaveLength(2);
            expect(store.saveSegments).not.toHaveBeenCalled();
        });

        it('одно окно из нескольких не разметилось — частичная разметка не сохраняется', async () => {
            const { service, store } = makeService((call, index) =>
                call.user.includes('РАЗМЕТЬ СТРОКИ 150–')
                    ? { nope: index }
                    : alternatingLabels(call, index),
            );
            const row = rowWith(unlabelledSegments(200));

            await expect(
                service.ensureSpeakerLabels(row, DOMAIN),
            ).resolves.toBe(row);
            expect(store.saveSegments).not.toHaveBeenCalled();
        });

        it('модель не определила ни одной стороны — подписи не сохраняются', async () => {
            const { service, store } = makeService(() => ({
                labels: [
                    { i: 0, s: 'unknown' },
                    { i: 1, s: 'unknown' },
                ],
            }));
            const row = rowWith(unlabelledSegments(2));

            await expect(
                service.ensureSpeakerLabels(row, DOMAIN),
            ).resolves.toBe(row);
            expect(store.saveSegments).not.toHaveBeenCalled();
        });

        it('запись в базу упала — строка как была', async () => {
            const { service, store } = makeService();
            store.saveSegments.mockRejectedValue(new Error('база недоступна'));
            const row = rowWith(unlabelledSegments(2));

            await expect(
                service.ensureSpeakerLabels(row, DOMAIN),
            ).resolves.toBe(row);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('база недоступна'),
            );
        });

        it('настройки не прочитались — строка как была', async () => {
            const { service, settings, calls } = makeService();
            settings.resolve.mockRejectedValue(new Error('нет связи'));
            const row = rowWith(unlabelledSegments(2));

            await expect(
                service.ensureSpeakerLabels(row, DOMAIN),
            ).resolves.toBe(row);
            expect(calls).toHaveLength(0);
        });
    });
});
