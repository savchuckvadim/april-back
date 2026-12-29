import { IBXCompany } from '@/modules/bitrix';
import { ETimeZone } from '@lib/shared/lib/date';
import { ClientFieldsBuilder } from '../lib/client-fields';
import { toOpenTasks } from '../lib/open-tasks.util';
import { callingEventDto } from './helpers/call-event.fixture';
import { eventContext, ufName } from './helpers/service-portal.fixture';

type Dto = Parameters<typeof callingEventDto>[0];

const builder = (
    dto: Dto = {},
    company: Record<string, unknown> = {},
    tasks: { title: string; deadline?: string }[] = [],
): ClientFieldsBuilder =>
    new ClientFieldsBuilder(
        eventContext(callingEventDto(dto)),
        Object.fromEntries(
            Object.entries(company).map(([code, value]) => [
                ufName(code),
                value,
            ]),
        ) as unknown as IBXCompany,
        toOpenTasks(tasks, ETimeZone.EUROPE_MOSCOW),
    );

const ENTRY = '28.12.2026 в 15:04 Показали новый поиск';
const flat = (value: unknown): string =>
    decodeURIComponent(String(value)).replace(/\s+/g, ' ');

describe('поля компании и сделки по отчёту', () => {
    it('следующий звонок — ближайшая открытая задача, прошлый — бывший следующий', () => {
        const fields = builder(
            {},
            { ork_next_call_name: 'Обучение: Новый поиск' },
            [
                {
                    title: 'Звонок: Потом',
                    deadline: '2027-01-15T10:00:00+03:00',
                },
                {
                    title: 'Презентация: Обзор',
                    deadline: '2026-12-30T11:00:00+03:00',
                },
            ],
        ).build();
        expect(fields).toMatchObject({
            ork_next_call_name: 'Презентация: Обзор',
            ork_next_call_date: '30.12.2026 11:00',
            ork_last_call_name: 'Обучение: Новый поиск',
            ork_last_call_date: '28.12.2026 15:04',
        });
    });

    it('открытых задач нет — следующий звонок очищается', () => {
        expect(builder().build()).toMatchObject({
            ork_next_call_name: '',
            ork_next_call_date: '',
            ork_last_call_name: '',
        });
    });

    it('счётчик коммуникаций растёт на новую задачу и каждое спонтанное', () => {
        const spontaneous = [
            { code: 'info', name: 'Инфоповод' },
            { code: 'signal', name: 'Сигнал' },
        ];
        const company = {
            ork_communication_fact_count: '4',
            ork_last_call_date: '2026-12-01T10:00:00+03:00',
        };
        expect(
            builder({ report: { spontaneous } }, company).build()
                .ork_communication_fact_count,
        ).toBe(7);
        expect(
            builder({ plan: { isActive: false } }, company).build()
                .ork_communication_fact_count,
        ).toBe(4);
    });

    it.each([
        ['в прошлом месяце', '2026-11-30T18:00:00+03:00'],
        ['неизвестно когда', ''],
    ])(
        'последний звонок был %s — счётчик за месяц начинается заново',
        (_, lastCall) => {
            expect(
                builder(
                    {},
                    {
                        ork_communication_fact_count: '40',
                        ork_last_call_date: lastCall,
                    },
                ).build().ork_communication_fact_count,
            ).toBe(1);
        },
    );

    it('запись события — первая в истории, хранятся восемь последних', () => {
        const old = Array.from({ length: 8 }, (_, n) => `запись ${n}`);
        const history = builder({}, { ork_last_history: old }).build()
            .ork_last_history as string[];
        expect(history).toHaveLength(8);
        expect(flat(history[0])).toBe(ENTRY);
        expect(history[1]).toBe('запись 0');
        expect(history).not.toContain('запись 7');
    });

    it('пустая история приходит как false', () => {
        const history = builder({}, { ork_last_history: false }).build()
            .ork_last_history as string[];
        expect(history.map(flat)).toEqual([ENTRY]);
    });

    it('событие узнаётся по своей записи в истории', () => {
        expect(builder().isApplied).toBe(false);
        const applied = builder().build().ork_last_history;
        expect(builder({}, { ork_last_history: applied }).isApplied).toBe(true);
    });

    describe('презентации и обучения', () => {
        const presentation = {
            edu: false,
            edu_first: false,
            presentation: true,
            signal: false,
        };

        it('проведена презентация: счётчик, тема, дата и следующая из задач', () => {
            const fields = builder(
                {
                    report: { results: presentation },
                    plan: { isActive: false },
                },
                { ork_pres_count: '2' },
                [
                    {
                        title: 'Звонок: Раньше',
                        deadline: '2026-12-29T10:00:00+03:00',
                    },
                    {
                        title: 'Презентация: Обзор',
                        deadline: '2026-12-30T11:00:00+03:00',
                    },
                ],
            ).build();
            expect(fields).toMatchObject({
                ork_pres_count: 3,
                ork_last_pres_name: 'Показали новый поиск',
                ork_last_pres_date: '28.12.2026 15:04',
                ork_next_pres_name: 'Обзор',
                ork_next_pres_date: '30.12.2026 11:00',
            });
            expect(fields.ork_edu_count).toBeUndefined();
        });

        it('спонтанная презентация из списка считается так же', () => {
            const fields = builder({
                report: {
                    spontaneous: [
                        { code: 'presentation', name: 'Презентация' },
                    ],
                },
                plan: { isActive: false },
            }).build();
            expect(fields.ork_pres_count).toBe(1);
        });

        it('запланирована презентация — её тема и срок, счётчик не растёт', () => {
            const fields = builder().build();
            expect(fields).toMatchObject({
                ork_next_pres_name: 'Обзор комплекта',
                ork_next_pres_date: '30.12.2026 11:00:00',
            });
            expect(fields.ork_pres_count).toBeUndefined();
        });

        it('первичное обучение планируется в поля обучения', () => {
            const fields = builder({
                plan: {
                    type: {
                        current: {
                            code: 'edu_first',
                            name: 'Обучение первичное',
                        },
                    },
                },
            }).build();
            expect(fields.ork_next_edu_name).toBe('Обзор комплекта');
            expect(fields.ork_next_pres_name).toBeUndefined();
        });

        it('план выключен — темы не трогаются', () => {
            const fields = builder({ plan: { isActive: false } }).build();
            expect(fields.ork_next_pres_name).toBeUndefined();
        });
    });
});
