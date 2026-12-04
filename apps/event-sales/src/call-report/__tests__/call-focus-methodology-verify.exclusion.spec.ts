import { evaluateMethodologyOfDto } from '../services/call-focus-methodology.util';
import {
    DTO,
    answering,
    checkpoint,
    done,
    makeDeps,
    methodologyOf,
    verify,
} from './call-focus-methodology-verify.fixture';

/**
 * Проверка цитат идёт до взаимоисключения (04.12.2026): порядок расчёта —
 * ответы модели → проверка цитат → взаимоисключение → применимость. Пункт,
 * который исключила бы ещё не оспоренная ошибка, всё равно проверяется:
 * если ошибку оспорят, пункт остаётся «выполнен» уже проверенным.
 */
describe('проверка вердиктов и взаимоисключение', () => {
    const resolved = methodologyOf({}, [
        checkpoint('pres.decision', { excludedBy: ['pres.err.feedback'] }),
        checkpoint('pres.err.feedback', { kind: 'error' }),
    ]);
    // Обе цитаты выдуманы — обе «цитата не найдена».
    const pass = {
        checkpoints: [
            done('pres.decision', 'Перезвоню в пятницу узнать ваше решение'),
            done('pres.err.feedback', 'Звоню спросить про нашу рассылку'),
        ],
        spirals: null,
    };

    it('исключаемый пункт проверяется наравне с ошибкой; ошибка спорная — пункт не исключён и тоже спорный', async () => {
        const outcome = await verify(resolved, makeDeps(answering({})), pass);
        expect(outcome.verification?.disputes).toEqual({
            'pres.decision': ['quote_not_found'],
            'pres.err.feedback': ['quote_not_found'],
        });

        const checkpoints =
            evaluateMethodologyOfDto(
                DTO,
                resolved,
                pass,
                null,
                outcome.verification,
            ).methodology?.checkpoints ?? [];
        expect(checkpoints[0]).toMatchObject({
            code: 'pres.decision',
            status: 'done',
            disputed: true,
        });
        expect(checkpoints[0]).not.toHaveProperty('excludedBy');
    });

    it('без проверки ошибка известна — пункт исключён', () => {
        const checkpoints =
            evaluateMethodologyOfDto(DTO, resolved, pass, null).methodology
                ?.checkpoints ?? [];
        expect(checkpoints[0]).toMatchObject({
            code: 'pres.decision',
            status: 'missed',
            excludedBy: 'pres.err.feedback',
        });
    });
});
