import { withoutResetKeys } from '../services/call-report-smart-reset-fallback';
import {
    COLD_REANALYSIS,
    makeBitrix,
    NOT_ASSESSED_TEXTS,
    RESETS,
    rowSizeError,
    sentOf,
    writerOf,
} from './fixtures/smart-writer.fixture';

/**
 * Страховка сбросов (03.12.2026): пустая строка и 0 в полях «не оценено»
 * на портале проверены не для всех типов полей. Портал отверг запрос со
 * сбросами не по лимиту строки — один повтор того же запроса без ключей
 * сброса и предупреждение в журнал; разбор записан, тревоги «Элемент не
 * обновлён» нет. Лимит строки и запрос без сбросов — как раньше.
 */

const RESET_KEYS = Object.keys(RESETS);

/** Отказ Битрикса с телом ответа (не лимит строки). */
const fieldError = () =>
    Object.assign(new Error('Request failed with status code 400'), {
        response: {
            status: 400,
            data: {
                error: 'ERROR_CORE',
                error_description: 'Field value is not valid',
            },
        },
    });

/** Безликий 400 («Internal server error») — деградация считает его лимитом строки. */
const opaqueError = () =>
    Object.assign(new Error('Request failed with status code 400'), {
        response: {
            status: 400,
            data: { error: '400', error_description: 'Internal server error.' },
        },
    });

describe('withoutResetKeys', () => {
    it('убирает только ключи сброса, остальные поля и значения как были', () => {
        expect(
            withoutResetKeys({ a: 0, b: '', c: 'текст', d: 0 }, ['a', 'b']),
        ).toEqual({ c: 'текст', d: 0 });
    });
});

describe('CallReportSmartWriterService: повтор без сбросов', () => {
    it('отказ 400 со сбросами: второй запрос без сбросов и с остальными полями, предупреждение, без тревоги', async () => {
        const bitrix = makeBitrix(42);
        bitrix.item.update
            .mockRejectedValueOnce(fieldError())
            .mockResolvedValue({ result: {} });
        const { writer, warn, error } = writerOf(bitrix);

        await expect(writer.updateExisting(COLD_REANALYSIS)).resolves.toBe(42);

        expect(bitrix.item.update).toHaveBeenCalledTimes(2);
        const first = sentOf(bitrix.item.update, 0);
        const second = sentOf(bitrix.item.update, 1);
        expect(first).toMatchObject(RESETS);
        RESET_KEYS.forEach(key => expect(second).not.toHaveProperty(key));
        expect(second).toEqual(withoutResetKeys(first, RESET_KEYS));
        expect(second).toMatchObject({
            ...NOT_ASSESSED_TEXTS,
            ufCrm128CallType: 50,
        });
        const message = (warn.mock.calls as unknown as [string][])
            .map(([text]) => text)
            .find(text => text.includes('повторяю без них'));
        expect(message).toContain('#42');
        expect(message).toContain('test.bitrix24.ru');
        expect(message).toContain('ufCrm128HvostDone');
        expect(message).toContain('ERROR_CORE: Field value is not valid');
        expect(error).not.toHaveBeenCalled();
        expect(writer.lastUpdateFailure).toBeNull();
    });

    it('повтор тоже не прошёл — тревога «не обновлён» с текстом повтора', async () => {
        const bitrix = makeBitrix(42);
        bitrix.item.update
            .mockRejectedValueOnce(fieldError())
            .mockRejectedValueOnce(new Error('ACCESS_DENIED'));
        const { writer, error } = writerOf(bitrix);

        await writer.updateExisting(COLD_REANALYSIS);

        expect(bitrix.item.update).toHaveBeenCalledTimes(2);
        expect(writer.lastUpdateFailure).toBe('ACCESS_DENIED');
        expect((error.mock.calls[0] as unknown as [string])[0]).toContain(
            'Элемент #42 не обновлён',
        );
    });

    it('отказ по лимиту строки: прежняя деградация, сбросы во всех вариантах, повтора без них нет', async () => {
        const bitrix = makeBitrix(42);
        bitrix.item.update.mockRejectedValue(rowSizeError());
        const { writer, warn, error } = writerOf(bitrix);

        await writer.updateExisting(COLD_REANALYSIS);

        // Пять вариантов деградации — и ни одного шестого запроса.
        expect(bitrix.item.update).toHaveBeenCalledTimes(5);
        for (let call = 0; call < 5; call++) {
            expect(sentOf(bitrix.item.update, call)).toMatchObject(RESETS);
        }
        expect(
            (warn.mock.calls as unknown as [string][]).some(([text]) =>
                text.includes('повторяю без них'),
            ),
        ).toBe(false);
        expect(error).toHaveBeenCalledTimes(1);
        expect(writer.lastUpdateFailure).toContain('Row size too large');
    });

    it('безликий 400 по всем вариантам: затем один круг без сбросов', async () => {
        const bitrix = makeBitrix(42);
        bitrix.item.update
            .mockRejectedValueOnce(opaqueError())
            .mockRejectedValueOnce(opaqueError())
            .mockRejectedValueOnce(opaqueError())
            .mockRejectedValueOnce(opaqueError())
            .mockRejectedValueOnce(opaqueError())
            .mockResolvedValue({ result: {} });
        const { writer, error } = writerOf(bitrix);

        await writer.updateExisting(COLD_REANALYSIS);

        expect(bitrix.item.update).toHaveBeenCalledTimes(6);
        const retry = sentOf(bitrix.item.update, 5);
        RESET_KEYS.forEach(key => expect(retry).not.toHaveProperty(key));
        expect(error).not.toHaveBeenCalled();
        expect(writer.lastUpdateFailure).toBeNull();
    });

    it('отказ без сбросов в запросе: прежнее поведение — один запрос и тревога', async () => {
        const bitrix = makeBitrix(42);
        bitrix.item.update.mockRejectedValue(fieldError());
        const { writer, error } = writerOf(bitrix);

        await writer.updateExisting({
            activityId: '101',
            recommendations: 'Отправить КП',
        });

        expect(bitrix.item.update).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledTimes(1);
        expect(writer.lastUpdateFailure).toContain('Field value is not valid');
    });

    it('создание новой карточки: сбросов нет, отказ уходит наружу без повтора', async () => {
        const bitrix = makeBitrix(null);
        bitrix.item.add.mockRejectedValue(fieldError());
        const { writer } = writerOf(bitrix);

        await expect(writer.addItem(COLD_REANALYSIS)).rejects.toThrow(
            'Field value is not valid',
        );
        expect(bitrix.item.add).toHaveBeenCalledTimes(1);
    });
});
