import {
    isPortalStubTranscript,
    normalizeForStubCheck,
    PORTAL_STUB_PHRASES,
} from '../lib/portal-stub-transcript.util';

/**
 * Запись-заглушка портала (ноябрь 2026): вместо разговора оба распознавателя
 * возвращали «Пожалуйста подождите завершение обработки».
 */
describe('isPortalStubTranscript', () => {
    const STUB = 'Пожалуйста подождите завершение обработки';

    it('в списке служебных фраз — фраза из заметок прода', () => {
        expect(PORTAL_STUB_PHRASES).toContain(STUB);
    });

    it('голая фраза — заглушка', () => {
        expect(isPortalStubTranscript(STUB)).toBe(true);
    });

    it('без учёта регистра и знаков препинания', () => {
        expect(
            isPortalStubTranscript(
                'ПОЖАЛУЙСТА, подождите — завершение обработки!',
            ),
        ).toBe(true);
        expect(
            isPortalStubTranscript(
                'пожалуйста подождите завершение обработки.',
            ),
        ).toBe(true);
    });

    it('повтор фразы — тоже заглушка', () => {
        expect(isPortalStubTranscript(`${STUB}. ${STUB}. ${STUB}`)).toBe(true);
        expect(isPortalStubTranscript(`${STUB}\n${STUB}`)).toBe(true);
    });

    it('с таймкодами и метками говорящих — заглушка', () => {
        expect(isPortalStubTranscript(`[00:02] ${STUB}`)).toBe(true);
        expect(
            isPortalStubTranscript(
                `[00:00] Менеджер: ${STUB}\n[00:04] Клиент: ${STUB}`,
            ),
        ).toBe(true);
        expect(isPortalStubTranscript(`Спикер 1: ${STUB}`)).toBe(true);
    });

    it('буква «ё» и «е» не различаются при сравнении', () => {
        expect(normalizeForStubCheck('Ёлка')).toBe(
            normalizeForStubCheck('елка'),
        );
    });

    it('обычная короткая реплика — не заглушка', () => {
        expect(isPortalStubTranscript('Алло')).toBe(false);
        expect(isPortalStubTranscript('Да, слушаю вас')).toBe(false);
        expect(isPortalStubTranscript('Пожалуйста, подождите минутку')).toBe(
            false,
        );
    });

    it('разговор, в котором звучит фраза, — не заглушка', () => {
        expect(
            isPortalStubTranscript(
                `${STUB}. Здравствуйте, это компания Альфа, мы звонили по поводу счёта.`,
            ),
        ).toBe(false);
    });

    it('пустой текст и одни знаки — не заглушка (это другая ошибка)', () => {
        expect(isPortalStubTranscript('')).toBe(false);
        expect(isPortalStubTranscript('   ')).toBe(false);
        expect(isPortalStubTranscript('...')).toBe(false);
        expect(isPortalStubTranscript('[00:01]')).toBe(false);
    });
});
