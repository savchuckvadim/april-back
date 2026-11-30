import {
    YandexCallRecognizer,
    type YandexCallInput,
} from '../provider/yandex-call-recognizer';
import { yandexBufferInput } from '../provider/yandex-call-input.util';
import { yandexGuardKeys } from '../provider/yandex-submission-guard.service';
import { YandexOperationPendingError } from '../services/streaming-transcription.service';
import { makeGuard } from './yandex-fake-redis.fixture';

/**
 * Повторное распознавание из админки (`fresh`): сохранённая операция Яндекса
 * по звонку забывается, запись отправляется заново. Без флага повторный
 * запуск продолжает ждать прежнюю операцию (19.11.2026) — иначе перезапуск
 * звонка с заглушкой снова отдал бы заглушку.
 */
const KEY = 'gsr.bitrix24.ru:101';
const OLD = { text: 'Пожалуйста подождите завершение обработки', segments: [] };
const NEW = { text: 'Добрый день, это компания Альфа', segments: [] };

const makeInput = (fresh?: boolean): YandexCallInput => ({
    call: {
        key: KEY,
        domain: 'gsr.bitrix24.ru',
        label: `${KEY} (call.mp3)`,
        durationSec: 700,
    },
    channels: 1,
    ...(fresh === undefined ? {} : { fresh }),
    upload: jest.fn().mockResolvedValue({
        objectKey: 'transcription/audio/call.mp3',
        uri: 'https://s3/call.mp3',
    }),
});

const makeRecognizer = () => {
    const { guard, redis } = makeGuard();
    const yandex = {
        transcribeAudio: jest.fn().mockResolvedValue('op-new'),
        getTranscriptionDetailed: jest
            .fn()
            .mockImplementation((operationId: string) =>
                Promise.resolve(operationId === 'op-old' ? OLD : NEW),
            ),
    };
    const recognizer = new YandexCallRecognizer({
        storage: { deleteFile: jest.fn().mockResolvedValue(undefined) },
        yandex,
        guard,
        logger: { log: jest.fn(), warn: jest.fn() },
    });
    redis.values.set(
        yandexGuardKeys.operation(KEY),
        JSON.stringify({ operationId: 'op-old', channels: 1, objectKey: null }),
    );
    return { recognizer, yandex, redis };
};

describe('YandexCallRecognizer: fresh (повторное распознавание)', () => {
    it('без флага продолжает сохранённую операцию и повторно не отправляет', async () => {
        const { recognizer, yandex } = makeRecognizer();
        await expect(recognizer.recognize(makeInput())).resolves.toEqual(OLD);
        expect(yandex.transcribeAudio).not.toHaveBeenCalled();
    });

    it('с флагом забывает старую операцию и отправляет запись заново', async () => {
        const { recognizer, yandex, redis } = makeRecognizer();
        await expect(recognizer.recognize(makeInput(true))).resolves.toEqual(
            NEW,
        );
        expect(yandex.transcribeAudio).toHaveBeenCalledTimes(1);
        expect(yandex.getTranscriptionDetailed).toHaveBeenCalledWith('op-new');
        expect(yandex.getTranscriptionDetailed).not.toHaveBeenCalledWith(
            'op-old',
        );
        // Новая операция сохранена стражем — таймаут опроса не оплатит звонок третий раз.
        expect(
            JSON.parse(
                redis.values.get(yandexGuardKeys.operation(KEY)) ?? '{}',
            ),
        ).toMatchObject({ operationId: 'op-new' });
    });

    it('отправка всё равно идёт через стража: счётчик отправок растёт, лимит действует', async () => {
        const { recognizer, redis } = makeRecognizer();
        await recognizer.recognize(makeInput(true));
        expect(redis.values.get(yandexGuardKeys.sends(KEY))).toBe('1');
    });

    it('новая операция не дождалась ответа — следующий запуск продолжит её, а не прежнюю', async () => {
        const { recognizer, yandex } = makeRecognizer();
        yandex.getTranscriptionDetailed.mockRejectedValueOnce(
            new YandexOperationPendingError('не завершил'),
        );
        await expect(recognizer.recognize(makeInput(true))).rejects.toThrow();
        yandex.getTranscriptionDetailed.mockClear();
        await expect(recognizer.recognize(makeInput())).resolves.toEqual(NEW);
        expect(yandex.getTranscriptionDetailed).toHaveBeenCalledWith('op-new');
    });
});

describe('yandexBufferInput: флаг fresh', () => {
    const call = {
        buffer: Buffer.from('mp3'),
        fileName: 'call.mp3',
        domain: 'gsr.bitrix24.ru',
        callKey: KEY,
    };
    const storage = { uploadFile: jest.fn() };

    it('передаётся из входа роутера во вход Яндекс-пути', () => {
        expect(yandexBufferInput({ ...call, fresh: true }, storage).fresh).toBe(
            true,
        );
    });

    it('не задан — остаётся не заданным', () => {
        expect(yandexBufferInput(call, storage).fresh).toBeUndefined();
    });
});
