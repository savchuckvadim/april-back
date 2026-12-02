import { PRESENTATION_SURVEY_FIELD_CODES } from '../../../event-report/services/entity/event-report-entity-fields.model';
import {
    isPresentationSurveyEmpty,
    normalizePresentationSurvey,
    presentationSurveyAnswersByCode,
    PRESENTATION_SURVEY_CODES,
    PRESENTATION_SURVEY_FIVE_K_CODES,
    PRESENTATION_REPORT_NEW_FIELD_CODES,
    PRESENTATION_SURVEY_SUMMARY_CODES,
    PRESENTATION_SURVEY_TALK_CODES,
    PRESENTATION_SURVEY_XVOST_CODES,
    PRESENTATION_SURVEY_VALUE_MAX_LENGTH,
} from '..';

/**
 * Общий whitelist анкеты «5К/Хвост» и её нормализация.
 *
 * Смысл модуля — ОДИН список кодов и ОДИН формат ответа у обоих писателей:
 * легаси-ручки `/event-sales/presentation-survey` и основного потока
 * отчёта, куда ответы приезжают в payload. Разъехавшиеся копии списка и
 * были тем классом ошибок, ради которого анкету увели в payload.
 */
describe('Общий whitelist кодов анкеты', () => {
    it('состав: пять «5К», пять «Хвоста», два новых пункта отчёта, два сводных', () => {
        expect(PRESENTATION_SURVEY_FIVE_K_CODES).toHaveLength(5);
        expect(PRESENTATION_SURVEY_XVOST_CODES).toHaveLength(5);
        expect([...PRESENTATION_REPORT_NEW_FIELD_CODES]).toEqual([
            'op_pres_interlocutor_post',
            'op_pres_company_plan',
        ]);
        expect(Object.values(PRESENTATION_SURVEY_SUMMARY_CODES)).toEqual([
            'op_presentation_xvost',
            'op_presentation_5k',
        ]);
        expect(PRESENTATION_SURVEY_CODES).toHaveLength(14);
        expect(new Set(PRESENTATION_SURVEY_CODES).size).toBe(14);
    });

    /*
     * Новые коды дописаны В КОНЕЦ: порядок прежних двенадцати не сдвинут
     * (по нему идут перенос «лид → сделки» и запись в заявку).
     */
    it('весь список — объединение сводных, «Хвоста», «5К» и новых пунктов', () => {
        expect([...PRESENTATION_SURVEY_CODES]).toEqual([
            PRESENTATION_SURVEY_SUMMARY_CODES.xvost,
            PRESENTATION_SURVEY_SUMMARY_CODES.fiveKSummary,
            ...PRESENTATION_SURVEY_XVOST_CODES,
            ...PRESENTATION_SURVEY_FIVE_K_CODES,
            ...PRESENTATION_REPORT_NEW_FIELD_CODES,
        ]);
    });

    it('блок провода `talk` — «Хвост» плюс новые пункты отчёта', () => {
        expect([...PRESENTATION_SURVEY_TALK_CODES]).toEqual([
            ...PRESENTATION_SURVEY_XVOST_CODES,
            ...PRESENTATION_REPORT_NEW_FIELD_CODES,
        ]);
    });

    /*
     * Поток (перенос «лид → сделки» и запись из payload) и ручка обязаны
     * ходить по ОДНОМУ списку: собственный список у любой из сторон — это
     * поле, которое молча перестаёт доезжать до карточки.
     */
    it('поток и ручка пользуются одним и тем же списком', () => {
        expect(PRESENTATION_SURVEY_FIELD_CODES).toBe(PRESENTATION_SURVEY_CODES);
    });
});

describe('Нормализация ответов анкеты', () => {
    it('оставляет только whitelisted коды, левые отбрасывает молча', () => {
        const values = normalizePresentationSurvey({
            fiveK: {
                op_5k_client: 'Хочет замену Консультанта',
                op_xvost_desire: 'не тот блок — не пишем',
                UF_CRM_HACK: 'чужое поле',
            },
            talk: {
                op_xvost_desire: 'Встретили хорошо',
                op_5k_criteria: 'не тот блок — не пишем',
            },
        });

        expect([...values.fiveK.keys()]).toEqual(['op_5k_client']);
        expect([...values.talk.keys()]).toEqual(['op_xvost_desire']);
    });

    it('пустые и нестроковые ответы не едут вовсе', () => {
        const values = normalizePresentationSurvey({
            fiveK: {
                op_5k_client: '   ',
                op_5k_criteria: undefined as unknown as string,
                op_5k_colleagues: 42 as unknown as string,
                op_5k_competitor: 'Консультант',
            },
            xvost: '\n \t ',
            fiveKSummary: '',
        });

        expect([...values.fiveK.keys()]).toEqual(['op_5k_competitor']);
        expect(values.xvost).toBeNull();
        expect(values.fiveKSummary).toBeNull();
    });

    it('обрезает по общему лимиту и снимает крайние пробелы', () => {
        const long = `  ${'я'.repeat(PRESENTATION_SURVEY_VALUE_MAX_LENGTH + 100)}  `;
        const values = normalizePresentationSurvey({
            xvost: '  Дожать через неделю  ',
            fiveKSummary: long,
        });

        expect(values.xvost).toBe('Дожать через неделю');
        expect(values.fiveKSummary).toHaveLength(
            PRESENTATION_SURVEY_VALUE_MAX_LENGTH,
        );
    });

    /*
     * Отчёт из восьми пунктов: два новых кода едут в `talk` и НЕ
     * отбрасываются — иначе ответ менеджера пропал бы молча.
     */
    it('новые пункты отчёта в `talk` принимаются, ничего не отброшено', () => {
        const values = normalizePresentationSurvey({
            fiveK: { op_5k_competitor: 'Консультант, до марта, 12 000' },
            talk: {
                op_pres_interlocutor_post: 'Главный бухгалтер',
                op_xvost_desire: 'Хочу — что понравилось: практика',
                op_pres_company_plan: 'Отправить КП',
            },
        });

        expect(Object.fromEntries(values.talk)).toEqual({
            op_xvost_desire: 'Хочу — что понравилось: практика',
            op_pres_interlocutor_post: 'Главный бухгалтер',
            op_pres_company_plan: 'Отправить КП',
        });
        expect(values.fiveK.get('op_5k_competitor')).toBe(
            'Консультант, до марта, 12 000',
        );
        expect(values.droppedCodes).toEqual([]);
    });

    it('новые коды не в своём блоке (`fiveK`) — отбрасываются и видны', () => {
        const values = normalizePresentationSurvey({
            fiveK: { op_pres_company_plan: 'не тот блок' },
        });

        expect(values.fiveK.size).toBe(0);
        expect(values.droppedCodes).toEqual(['op_pres_company_plan']);
    });

    /*
     * Старые сборки фрейма и незавершённые отчёты в очередях шлют прежний
     * состав целиком — ни один его ответ не должен потеряться.
     */
    it('прежний состав от старого фрейма проходит без потерь', () => {
        const fiveK = {
            op_5k_client: 'Задачи: кадры',
            op_5k_company: 'Три филиала',
            op_5k_colleagues: 'Бухгалтер Ольга',
            op_5k_competitor: 'Консультант',
            op_5k_criteria: 'Цена',
        };
        const talk = {
            op_xvost_desire: 'Понравилось',
            op_xvost_offered: 'Проф, 15 000',
            op_xvost_price_reaction: 'Дорого',
            op_xvost_decision_process: 'Решает директор',
            op_xvost_decision_way: 'Созвон в пятницу',
        };
        const values = normalizePresentationSurvey({
            fiveK,
            talk,
            xvost: 'Сводка хвоста',
            fiveKSummary: 'Сводка 5К',
        });

        expect(Object.fromEntries(values.fiveK)).toEqual(fiveK);
        expect(Object.fromEntries(values.talk)).toEqual(talk);
        expect(values.xvost).toBe('Сводка хвоста');
        expect(values.fiveKSummary).toBe('Сводка 5К');
        expect(values.droppedCodes).toEqual([]);
    });

    it('блока нет вовсе — пустая структура', () => {
        expect(isPresentationSurveyEmpty(normalizePresentationSurvey())).toBe(
            true,
        );
        expect(
            isPresentationSurveyEmpty(normalizePresentationSurvey(null)),
        ).toBe(true);
        expect(
            isPresentationSurveyEmpty(
                normalizePresentationSurvey({ fiveK: { левый: 'ответ' } }),
            ),
        ).toBe(true);
        expect(
            isPresentationSurveyEmpty(
                normalizePresentationSurvey({ xvost: 'Дожать' }),
            ),
        ).toBe(false);
    });
});

/**
 * Ответы одной картой «код поля → ответ»: этим адресом пользуются ВСЕ
 * писатели анкеты — запись в сущности (какой ответ уже пришёл в payload и
 * не нуждается в переносе с лида) и снимок для элемента смарта (перевод
 * кода реестра в код поля смарта по зеркалу).
 */
describe('Ответы анкеты одной картой', () => {
    it('сводные ложатся под своими кодами, детальные — под своими', () => {
        const answers = presentationSurveyAnswersByCode(
            normalizePresentationSurvey({
                xvost: 'Дожать через неделю',
                fiveKSummary: 'Решает директор',
                fiveK: { op_5k_client: 'Хочет замену' },
                talk: { op_xvost_desire: 'Слушали внимательно' },
            }),
        );

        expect(Object.fromEntries(answers)).toEqual({
            op_presentation_xvost: 'Дожать через неделю',
            op_presentation_5k: 'Решает директор',
            op_5k_client: 'Хочет замену',
            op_xvost_desire: 'Слушали внимательно',
        });
    });

    it('пустая анкета — пустая карта, без ключей-пустышек', () => {
        expect(
            presentationSurveyAnswersByCode(normalizePresentationSurvey()).size,
        ).toBe(0);
    });
});
