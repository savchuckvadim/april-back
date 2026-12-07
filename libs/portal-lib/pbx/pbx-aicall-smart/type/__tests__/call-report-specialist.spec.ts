import {
    CALL_REPORT_SMART_FIELDS,
    CALL_REPORT_SPECIALIST_CODES,
    CALL_REPORT_SPECIALIST_ITEMS,
    CALL_REPORT_SPECIALIST_OTHER,
} from '../pbx-aicall-smart.type';

/**
 * Специальность собеседника (07.12.2026, звонок 5390): специалист по
 * закупкам попадал в «Юрист» — добавлен свой пункт перед «Другим
 * специалистом»; прежние коды, подписи и порядок не менялись.
 */
describe('специальность собеседника', () => {
    it('прежние коды на месте, procurement — перед other', () => {
        expect([...CALL_REPORT_SPECIALIST_CODES]).toEqual([
            'accountant',
            'lawyer',
            'hr',
            'director',
            'procurement',
            'other',
        ]);
    });

    it('подписи и сортировка: «Специалист по закупкам», SORT 450', () => {
        expect(
            CALL_REPORT_SPECIALIST_ITEMS.map(({ CODE, VALUE, SORT }) => [
                CODE,
                VALUE,
                SORT,
            ]),
        ).toEqual([
            ['accountant', 'Бухгалтер', 100],
            ['lawyer', 'Юрист', 200],
            ['hr', 'Кадровик', 300],
            ['director', 'Руководитель', 400],
            ['procurement', 'Специалист по закупкам', 450],
            ['other', 'Другой специалист', 500],
        ]);
    });

    it('у каждого кода есть пункт, запасной пункт — «Другой специалист»', () => {
        const codes = CALL_REPORT_SPECIALIST_ITEMS.map(item => item.CODE);
        expect(codes).toEqual([...CALL_REPORT_SPECIALIST_CODES]);
        expect(CALL_REPORT_SPECIALIST_OTHER).toBe('other');
    });

    it('поле карточки SPECIALIST берёт пункты из константы', () => {
        const field = CALL_REPORT_SMART_FIELDS.find(
            item => item.code === 'SPECIALIST',
        );
        expect(field?.items).toBe(CALL_REPORT_SPECIALIST_ITEMS);
    });
});
