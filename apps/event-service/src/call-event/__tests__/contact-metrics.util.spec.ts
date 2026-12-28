import { contactMetric, roundMetric } from '../lib/contact-metrics.util';
import { ServiceContactFieldCode as Field } from '../types/service-contact-field.enum';

const FREQUENCY = [
    { ID: '701', VALUE: 'Раз в месяц' },
    { ID: '702', VALUE: 'раз  в квартал ' },
    { ID: '703', VALUE: 'Не трогать' },
    { ID: '704', VALUE: 'По настроению' },
];
const NEEDS = [{ ID: 801, VALUE: 'Почти удовлетворены' }];

describe('частота звонков и потребности контакта', () => {
    it('номер варианта переводится в число по его названию', () => {
        expect(contactMetric(Field.ork_call_frequency, '701', FREQUENCY)).toBe(
            1,
        );
        expect(contactMetric(Field.ork_needs, '801', NEEDS)).toBe(66);
    });

    it('регистр и лишние пробелы в названии не мешают', () => {
        expect(
            contactMetric(Field.ork_call_frequency, 702, FREQUENCY),
        ).toBeCloseTo(1 / 3);
    });

    it('поле не заполнено — ноль, как и «Не трогать»', () => {
        for (const empty of ['', null, undefined, false]) {
            expect(
                contactMetric(Field.ork_call_frequency, empty, FREQUENCY),
            ).toBe(0);
        }
        expect(contactMetric(Field.ork_call_frequency, '703', FREQUENCY)).toBe(
            0,
        );
    });

    it('незнакомый вариант отличается от нуля', () => {
        expect(
            contactMetric(Field.ork_call_frequency, '704', FREQUENCY),
        ).toBeNull();
        expect(
            contactMetric(Field.ork_call_frequency, '999', FREQUENCY),
        ).toBeNull();
    });

    it('доли месяца округляются до сотых', () => {
        expect(roundMetric(1 / 3)).toBe(0.33);
        expect(roundMetric(2)).toBe(2);
    });
});
