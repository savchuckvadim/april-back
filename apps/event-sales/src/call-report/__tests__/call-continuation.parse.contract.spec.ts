import { CONVERSATION_REASON_MAX_CHARS } from '../conversation/conversation.const';
import { parseCallContinuationResponse } from '../contracts/call-continuation.contract';

describe('parseCallContinuationResponse', () => {
    it('continuation true и confidence high — склеивать можно', () => {
        expect(
            parseCallContinuationResponse({
                continuation: true,
                confidence: 'high',
                reason: 'первая запись оборвалась на полуслове',
            }),
        ).toEqual({
            continuation: true,
            reason: 'первая запись оборвалась на полуслове',
        });
    });

    it('continuation true, но confidence low — не склеивать', () => {
        expect(
            parseCallContinuationResponse({
                continuation: true,
                confidence: 'low',
                reason: 'судить не по чему',
            }),
        ).toEqual({ continuation: false, reason: 'судить не по чему' });
    });

    it('continuation false — не склеивать при любой уверенности', () => {
        for (const confidence of ['high', 'low']) {
            expect(
                parseCallContinuationResponse({
                    continuation: false,
                    confidence,
                    reason: 'попрощались',
                }),
            ).toEqual({ continuation: false, reason: 'попрощались' });
        }
    });

    it('нет уверенности или она неизвестная — не склеивать', () => {
        for (const confidence of [undefined, null, 'HIGH', 'medium', 1, true]) {
            expect(
                parseCallContinuationResponse({
                    continuation: true,
                    confidence,
                    reason: '',
                })?.continuation,
            ).toBe(false);
        }
    });

    it('континуация не boolean — запрос не удался: null', () => {
        for (const continuation of ['true', 1, null, undefined, {}, []]) {
            expect(
                parseCallContinuationResponse({
                    continuation,
                    confidence: 'high',
                    reason: 'x',
                }),
            ).toBeNull();
        }
    });

    it('не объект — null', () => {
        for (const raw of [null, undefined, 'ответ', 42, true, [], ['x']]) {
            expect(parseCallContinuationResponse(raw)).toBeNull();
        }
    });

    it('reason: крайние пробелы убираются, пустая и не строка допустимы, длинная обрезается до 300', () => {
        const base = { continuation: true, confidence: 'high' };

        expect(
            parseCallContinuationResponse({ ...base, reason: '  причина  ' })
                ?.reason,
        ).toBe('причина');
        expect(
            parseCallContinuationResponse({ ...base, reason: '' })?.reason,
        ).toBe('');
        expect(parseCallContinuationResponse(base)?.reason).toBe('');
        expect(
            parseCallContinuationResponse({ ...base, reason: 123 })?.reason,
        ).toBe('');
        const long = parseCallContinuationResponse({
            ...base,
            reason: 'я'.repeat(1000),
        });
        expect(CONVERSATION_REASON_MAX_CHARS).toBe(300);
        expect(long?.reason).toBe('я'.repeat(300));
        expect(long?.continuation).toBe(true);
    });
});
