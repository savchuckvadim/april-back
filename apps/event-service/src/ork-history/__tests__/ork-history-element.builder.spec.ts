import {
    EnumOrkEventAction,
    EnumOrkEventGoal,
    EnumOrkEventType,
    EnumOrkFieldCode,
    EnumOrkWorkStatus,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import {
    IOrkHistoryElementParams,
    OrkFieldResolver,
    OrkHistoryElementBuilder,
    OrkHistoryRowReader,
} from '../index';
import { orkHistoryList, orkItemId, orkProperty } from './ork-history.fixture';

const resolver = new OrkFieldResolver(orkHistoryList());
const builder = new OrkHistoryElementBuilder(resolver);

const base: IOrkHistoryElementParams = {
    name: 'Обучение Состоялся',
    eventActionCode: EnumOrkEventAction.ea_ork_done,
    date: '28.12.2026 10:00:00',
    crmLinks: ['CO_10', 'D_20'],
    companyLink: ['CO_10'],
};

describe('сборка строки «ОРК История»', () => {
    it('автор и соисполнитель по умолчанию — ответственный', () => {
        const fields = builder.build({ ...base, responsibleId: 5 });
        expect(fields[orkProperty('responsible')]).toBe(5);
        expect(fields[orkProperty('author')]).toBe(5);
        expect(fields[orkProperty('su')]).toBe(5);
    });

    it('свой автор: ответственный и автор — разные люди', () => {
        const fields = builder.build({
            ...base,
            responsibleId: 5,
            authorId: 7,
        });
        expect(fields[orkProperty('responsible')]).toBe(5);
        expect(fields[orkProperty('author')]).toBe(7);
        expect(fields[orkProperty('su')]).toBe(7);
    });

    it('автор null — поля автора и соисполнителя не заполняются', () => {
        const fields = builder.build({
            ...base,
            responsibleId: 5,
            authorId: null,
        });
        expect(fields[orkProperty('responsible')]).toBe(5);
        expect(fields).not.toHaveProperty(orkProperty('author'));
        expect(fields).not.toHaveProperty(orkProperty('su'));
    });

    it('цель и статус работы пишутся номерами вариантов', () => {
        const fields = builder.build({
            ...base,
            goalCode: EnumOrkEventGoal.eg_ork_signal,
            workStatusCode: EnumOrkWorkStatus.ork_work_status_signal,
        });
        expect(fields[orkProperty('ork_event_goal')]).toBe(
            orkItemId('ork_event_goal', EnumOrkEventGoal.eg_ork_signal),
        );
        expect(fields[orkProperty('ork_work_status')]).toBe(
            orkItemId(
                'ork_work_status',
                EnumOrkWorkStatus.ork_work_status_signal,
            ),
        );
    });

    it('нет цели и статуса в параметрах — полей в записи нет', () => {
        const fields = builder.build(base);
        expect(fields).not.toHaveProperty(orkProperty('ork_event_goal'));
        expect(fields).not.toHaveProperty(orkProperty('ork_work_status'));
    });
});

describe('чтение строки «ОРК История»', () => {
    const reader = new OrkHistoryRowReader(resolver);

    it('значение как есть и в виде { id: значение }', () => {
        const property = orkProperty('ork_event_date');
        const date = '28.12.2026 10:00:00';
        for (const raw of [date, { '15': date }]) {
            expect(
                reader.value(
                    { [property]: raw },
                    EnumOrkFieldCode.ork_event_date,
                ),
            ).toBe(date);
        }
    });

    it('пустое поле — undefined, а не строка', () => {
        const property = orkProperty('ork_event_date');
        for (const raw of [undefined, null, {}, []]) {
            expect(
                reader.value(
                    { [property]: raw },
                    EnumOrkFieldCode.ork_event_date,
                ),
            ).toBeUndefined();
        }
    });

    it('вариант списка узнаётся по коду, число и строка равны', () => {
        const id = orkItemId('ork_event_type', EnumOrkEventType.et_ork_edu);
        for (const raw of [id, String(id), { '7': String(id) }]) {
            const row = { [orkProperty('ork_event_type')]: raw };
            expect(
                reader.is(
                    row,
                    EnumOrkFieldCode.ork_event_type,
                    EnumOrkEventType.et_ork_edu,
                ),
            ).toBe(true);
            expect(
                reader.is(
                    row,
                    EnumOrkFieldCode.ork_event_type,
                    EnumOrkEventType.et_ork_signal,
                ),
            ).toBe(false);
        }
    });

    it('ID сущности — с приставкой и без; чужая приставка — не ID', () => {
        const property = orkProperty('ork_crm_contact');
        const contact = (raw: unknown) =>
            reader.crmId(
                { [property]: raw },
                EnumOrkFieldCode.ork_crm_contact,
                'C',
            );
        expect(contact('C_55')).toBe(55);
        expect(contact('55')).toBe(55);
        expect(contact('CO_55')).toBeNull();
        expect(contact('')).toBeNull();
        expect(contact(undefined)).toBeNull();
    });
});
