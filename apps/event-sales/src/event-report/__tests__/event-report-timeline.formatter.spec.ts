import {
    buildEventReportTimelineComment,
    IEventReportTimelineSource,
} from '../services/timeline/event-report-timeline.formatter';

/**
 * Запись таймлайна основного потока отчёта: что произошло, с кем говорили,
 * какой следующий шаг и куда идти — кликабельными HTML-ссылками.
 */
const source = (
    over: Partial<IEventReportTimelineSource> = {},
): IEventReportTimelineSource => ({
    domain: 'd.b24.ru',
    reportEventType: 'presentation',
    reportEventName: 'Разбор договора',
    isResult: true,
    reportContact: { id: 56, name: 'Иванов Иван' },
    planEventType: 'hot',
    planEventName: '',
    planAt: '23 сентября 2026, 16:20',
    isExpired: false,
    planContact: { id: 57, name: 'Петров Пётр' },
    isUnplannedPresentation: false,
    comment: 'договорились созвониться после совета директоров',
    outcome: null,
    cards: [
        {
            section: 'deal',
            label: 'Сделка',
            id: 34,
            title: 'ООО «Ромашка» — СПС',
        },
        {
            section: 'company',
            label: 'Компания',
            id: 12,
            title: 'ООО «Ромашка»',
        },
    ],
    ...over,
});

const lines = (over: Partial<IEventReportTimelineSource> = {}): string[] =>
    buildEventReportTimelineComment(source(over)).split('\n');

const IVANOV =
    '<a href="https://d.b24.ru/crm/contact/details/56/" target="_blank">Иванов Иван</a>';
const PETROV =
    '<a href="https://d.b24.ru/crm/contact/details/57/" target="_blank">Петров Пётр</a>';
const DEAL_LINK =
    'Сделка: <a href="https://d.b24.ru/crm/deal/details/34/" target="_blank">ООО «Ромашка» — СПС</a>';
const COMPANY_LINK =
    'Компания: <a href="https://d.b24.ru/crm/company/details/12/" target="_blank">ООО «Ромашка»</a>';
const NEXT_STEP =
    'Следующий шаг: Запланирован Звонок по решению на 23 сентября 2026, 16:20';

describe('buildEventReportTimelineComment', () => {
    it('порядок: комментарий, следующий шаг, остальное, связи внизу', () => {
        expect(lines()).toEqual([
            'договорились созвониться после совета директоров',
            NEXT_STEP,
            'Презентация проведена: Разбор договора',
            DEAL_LINK,
            COMPANY_LINK,
            `Контакт отчёта: ${IVANOV}`,
            `Контакт следующего шага: ${PETROV}`,
        ]);
    });

    it('даты отправки в тексте нет: ни заголовком, ни подписью «Комментарий»', () => {
        const comment = buildEventReportTimelineComment(source());
        expect(comment).not.toContain('15 сентября 2026');
        expect(comment).not.toContain('<b>');
        expect(comment).not.toContain('Комментарий:');
        // Срок ЗАПЛАНИРОВАННОГО события остаётся.
        expect(comment).toContain('23 сентября 2026, 16:20');
    });

    it('название целиком «от <дата>» не пишется ни у отчёта, ни у плана', () => {
        const rows = lines({
            reportEventType: 'xo',
            reportEventName: 'от 15 сентября 2026',
            planEventName: 'От 9 сентября 2026 г.',
        });
        expect(rows).toContain('Холодный звонок совершён');
        expect(rows).toContain(NEXT_STEP);
        expect(rows.join('\n')).not.toMatch(/от \d/i);
    });

    it('«от <дата>» с любой датой — тоже автоназвание', () => {
        expect(lines({ reportEventName: 'от 01 сентября 2025' })).toContain(
            'Презентация проведена',
        );
    });

    it('название с другим текстом и датой остаётся', () => {
        expect(
            lines({ reportEventName: 'Звонок от 10 декабря 2026' }),
        ).toContain('Презентация проведена: Звонок от 10 декабря 2026');
        expect(
            lines({ reportEventName: 'от 10 декабря 2026 повтор' }),
        ).toContain('Презентация проведена: от 10 декабря 2026 повтор');
    });

    it('перенос с названием события: тип, название, срок', () => {
        expect(
            lines({
                isExpired: true,
                planEventType: null,
                reportEventType: 'warm',
                planEventName: 'Уточнить бюджет',
            })[1],
        ).toBe(
            'Следующий шаг: Перенесён Звонок «Уточнить бюджет» на 23 сентября 2026, 16:20',
        );
    });

    it('руководитель и «Назначено сотруднику» — в общем порядке записи', () => {
        expect(
            lines({
                actingManager: {
                    id: 9,
                    name: 'Сидоров Сидор',
                    label: 'Отчитался руководитель',
                    profileUrl: 'https://d.b24.ru/company/personal/user/9/',
                    employee: {
                        name: 'Зрелова Анна',
                        profileUrl:
                            'https://d.b24.ru/company/personal/user/231/',
                    },
                },
                isUnplannedPresentation: true,
                outcome: 'success',
            }),
        ).toEqual([
            'договорились созвониться после совета директоров',
            NEXT_STEP,
            'Презентация проведена: Разбор договора',
            'Отчитался руководитель: <a href="https://d.b24.ru/company/personal/user/9/" target="_blank">Сидоров Сидор</a>',
            'Назначено сотруднику: <a href="https://d.b24.ru/company/personal/user/231/" target="_blank">Зрелова Анна</a>',
            'Дополнительно: проведена спонтанная презентация',
            'Итог работы: Продажа',
            DEAL_LINK,
            COMPANY_LINK,
            `Контакт отчёта: ${IVANOV}`,
            `Контакт следующего шага: ${PETROV}`,
        ]);
    });

    it('пустой комментарий и нет событий — только ссылки, без пустых строк', () => {
        expect(
            lines({
                comment: '',
                reportEventType: null,
                planEventType: null,
                planAt: null,
            }),
        ).toEqual([DEAL_LINK, COMPANY_LINK, `Контакт: ${IVANOV}`]);
    });

    it('следующий шаг: тип, название, срок', () => {
        expect(lines({ planEventName: 'Созвон по договору' })[1]).toBe(
            'Следующий шаг: Запланирован Звонок по решению «Созвон по договору» на 23 сентября 2026, 16:20',
        );
    });

    it('без комментария запись начинается со следующего шага — без пустых строк', () => {
        const rows = lines({ comment: '  ' });
        expect(rows[0]).toBe(NEXT_STEP);
        expect(rows.every(row => row.trim())).toBe(true);
    });

    it('без комментария и плана — с того, что есть', () => {
        expect(
            lines({
                comment: '',
                planEventType: null,
                planAt: null,
                planContact: null,
                outcome: 'fail',
            }),
        ).toEqual([
            'Презентация проведена: Разбор договора',
            'Итог работы: Отказ',
            DEAL_LINK,
            COMPANY_LINK,
            `Контакт: ${IVANOV}`,
        ]);
    });

    it('многострочный комментарий менеджера — целиком, первым', () => {
        expect(
            lines({ comment: 'первая строка\nвторая строка' }).slice(0, 3),
        ).toEqual(['первая строка', 'вторая строка', NEXT_STEP]);
    });

    it('режим ТМЦ: пометка подразделения один раз — на первой строке события', () => {
        const marked = lines({ departmentMarker: 'ТМЦ' });
        expect(marked[1]).toBe(`ТМЦ ${NEXT_STEP}`);
        expect(marked[2]).toBe('Презентация проведена: Разбор договора');

        // Без плана пометка уходит на строку отчёта.
        const reportOnly = lines({
            departmentMarker: 'ТМЦ',
            planEventType: null,
        });
        expect(reportOnly[1]).toBe(
            'ТМЦ Презентация проведена: Разбор договора',
        );

        // Отдел продаж — без пометки, запись прежняя.
        expect(lines({ departmentMarker: null })).toEqual(lines());
    });

    it('режим руководителя — в блоке «остальное», после строки отчёта', () => {
        const rows = lines({
            actingManager: {
                id: 9,
                name: 'Сидоров Сидор',
                label: 'Отчитался руководитель',
                profileUrl: 'https://d.b24.ru/company/personal/user/9/',
            },
        });
        expect(rows[3]).toBe(
            'Отчитался руководитель: <a href="https://d.b24.ru/company/personal/user/9/" target="_blank">Сидоров Сидор</a>',
        );
        expect(rows[4]).toBe(DEAL_LINK);
    });

    it('ссылки — HTML: BB-код таймлайн карточки показывает сырым текстом', () => {
        const comment = buildEventReportTimelineComment(source());
        expect(comment).not.toContain('[URL=');
        expect(comment).not.toContain('[B]');
    });

    it('один человек в обеих ролях печатается один раз — «Контакт»', () => {
        const contacts = lines({
            planContact: { id: 56, name: 'Иванов Иван' },
        }).filter(line => line.startsWith('Контакт'));
        expect(contacts).toEqual([`Контакт: ${IVANOV}`]);
    });

    it('только контакт плана — «Контакт»; без плана контакт плана не пишется', () => {
        expect(
            lines({ reportContact: null }).filter(l => l.startsWith('Контакт')),
        ).toEqual([`Контакт: ${PETROV}`]);
        expect(
            lines({ planEventType: null }).filter(l => l.startsWith('Контакт')),
        ).toEqual([`Контакт: ${IVANOV}`]);
    });

    it('несостоявшееся событие склоняется по роду типа', () => {
        expect(lines({ isResult: false })[2]).toBe(
            'Презентация не состоялась: Разбор договора',
        );
        expect(
            lines({
                isResult: false,
                reportEventType: 'warm',
                reportEventName: '',
            })[2],
        ).toBe('Звонок не состоялся');
    });

    it('перенос читается «Перенесён …», а не «Запланирован»', () => {
        const next = lines({
            isExpired: true,
            planEventType: null,
            reportEventType: 'warm',
        }).find(line => line.startsWith('Следующий шаг'));
        expect(next).toBe(
            'Следующий шаг: Перенесён Звонок на 23 сентября 2026, 16:20',
        );
    });

    it('название события не дублирует тип', () => {
        expect(lines({ reportEventName: 'Презентация' })[2]).toBe(
            'Презентация проведена',
        );
    });

    it('спонтанная презентация отмечается отдельной строкой', () => {
        expect(lines({ isUnplannedPresentation: true })).toContain(
            'Дополнительно: проведена спонтанная презентация',
        );
    });

    it('финал: итог работы вместо следующего шага', () => {
        const rows = lines({
            outcome: 'fail',
            planEventType: null,
            planAt: null,
            planContact: null,
        });
        expect(rows).toContain('Итог работы: Отказ');
        expect(rows.some(line => line.startsWith('Следующий шаг'))).toBe(false);
        expect(lines({ outcome: 'notCa' })).toContain(
            'Итог работы: Отказ — не целевой клиент',
        );
        expect(lines({ outcome: 'success' })).toContain('Итог работы: Продажа');
    });

    it('нет данных — пустая запись (сервис её не пишет)', () => {
        expect(
            buildEventReportTimelineComment(
                source({
                    reportEventType: null,
                    reportContact: null,
                    planEventType: null,
                    planAt: null,
                    planContact: null,
                    comment: '   ',
                    cards: [],
                }),
            ),
        ).toBe('');
    });

    it('контакт без имени — честная подпись по id, а не пустая ссылка', () => {
        expect(
            lines({ reportContact: { id: 56, name: '' } }).join('\n'),
        ).toContain('>контакт #56</a>');
    });

    it('угловые скобки комментария вырезаются — разметка не ломается', () => {
        expect(lines({ comment: 'цена <скидка>' })[0]).toBe('цена скидка');
    });
});
