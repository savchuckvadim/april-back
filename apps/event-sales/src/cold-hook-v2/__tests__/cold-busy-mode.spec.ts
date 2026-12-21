import { IBXDeal } from '@/modules/bitrix';
import { IBXTask } from '@/modules/bitrix/domain/tasks/task';
import { XO_START_BUSY_DUPLICATE_TASK } from '@lib/portal-lib/store/app-settings/portal-app-settings.schema';
import {
    buildColdBusyDuplicateNote,
    buildColdSkipBusyNote,
    decideColdAssign,
    findBusyBaseDeals,
    findWorkerOpenTasks,
    isBusyAwareColdCall,
    pickBusyWorker,
    toOpenTaskRef,
} from '../lib/cold-busy-mode';
import { isXoTaskTitle, XO_TASK_TITLE_PREFIX } from '../lib/xo-task-title';

/**
 * Режим «клиент в работе» (`busy`, владелец 16.12.2026): клиент с открытой
 * основной сделкой либо обходится (`skip`), либо обзвон ставится тому, кто
 * его ведёт (`assign`). Без режима — прежнее поведение по force.
 */
const deal = (
    ID: number,
    ASSIGNED_BY_ID: string,
    CLOSED: IBXDeal['CLOSED'] = 'N',
): Pick<IBXDeal, 'ID' | 'ASSIGNED_BY_ID' | 'CLOSED'> => ({
    ID,
    ASSIGNED_BY_ID,
    CLOSED,
});

const task = (row: Record<string, unknown>): IBXTask =>
    row as unknown as IBXTask;

const SKIP = { busyMode: 'skip' } as const;
const ASSIGN = { busyMode: 'assign' } as const;

describe('isBusyAwareColdCall', () => {
    it('смотрит на занятость только в skip и assign', () => {
        expect(isBusyAwareColdCall(SKIP)).toBe(true);
        expect(isBusyAwareColdCall(ASSIGN)).toBe(true);
        expect(isBusyAwareColdCall({ busyMode: 'take' })).toBe(false);
        expect(isBusyAwareColdCall({ busyMode: null })).toBe(false);
    });
});

describe('findBusyBaseDeals', () => {
    it('режима нет (или take) — обхода нет, даже при чужой открытой основной', () => {
        expect(
            findBusyBaseDeals({ busyMode: null }, [deal(700, '448')]),
        ).toEqual([]);
        expect(
            findBusyBaseDeals({ busyMode: 'take' }, [deal(700, '448')]),
        ).toEqual([]);
    });

    it('открытых основных нет — обхода нет', () => {
        expect(findBusyBaseDeals(SKIP, [])).toEqual([]);
    });

    it('чужая открытая основная — клиент занят', () => {
        expect(findBusyBaseDeals(SKIP, [deal(700, '448')])).toEqual([
            { dealId: 700, responsibleId: 448 },
        ]);
    });

    it('основная без ответственного тоже считается работой для skip', () => {
        expect(findBusyBaseDeals(SKIP, [deal(700, '0')])).toEqual([
            { dealId: 700, responsibleId: 0 },
        ]);
    });

    it('несколько основных — свежие первыми; закрытая не считается', () => {
        expect(
            findBusyBaseDeals(ASSIGN, [
                deal(700, '448'),
                deal(900, '447'),
                deal(800, '449', 'Y'),
            ]),
        ).toEqual([
            { dealId: 900, responsibleId: 447 },
            { dealId: 700, responsibleId: 448 },
        ]);
    });
});

describe('pickBusyWorker', () => {
    it('работающий — ответственный самой свежей основной с ответственным', () => {
        expect(
            pickBusyWorker([
                { dealId: 900, responsibleId: 0 },
                { dealId: 700, responsibleId: 448 },
                { dealId: 600, responsibleId: 447 },
            ]),
        ).toEqual({ dealId: 700, responsibleId: 448 });
    });

    it('все основные без ответственного — null, клиент свободен', () => {
        expect(pickBusyWorker([{ dealId: 900, responsibleId: 0 }])).toBeNull();
        expect(pickBusyWorker([])).toBeNull();
    });

    it('с множеством работающих — свежая основная работающего, уволенные пропускаются', () => {
        const deals = [
            { dealId: 900, responsibleId: 448 },
            { dealId: 700, responsibleId: 449 },
        ];
        expect(pickBusyWorker(deals, new Set([449]))).toEqual({
            dealId: 700,
            responsibleId: 449,
        });
        expect(pickBusyWorker(deals, new Set([448, 449]))).toEqual(deals[0]);
        expect(pickBusyWorker(deals, new Set())).toBeNull();
        // null — проверить не удалось: считаем работающими всех.
        expect(pickBusyWorker(deals, null)).toEqual(deals[0]);
    });
});

describe('findWorkerOpenTasks — вторая задача работающему', () => {
    const tasks = [
        task({
            id: '31',
            title: `${XO_TASK_TITLE_PREFIX} ООО Ромашка`,
            responsibleId: '448',
        }),
        task({
            id: '32',
            title: 'Презентация ООО Ромашка',
            responsibleId: '448',
        }),
        task({
            ID: '33',
            TITLE: `${XO_TASK_TITLE_PREFIX} старый ответ`,
            RESPONSIBLE_ID: '448',
        }),
        task({
            id: '34',
            title: `${XO_TASK_TITLE_PREFIX} чужая`,
            responsibleId: '449',
        }),
    ];

    it('always — ничего не мешает', () => {
        expect(
            findWorkerOpenTasks(
                tasks,
                448,
                XO_START_BUSY_DUPLICATE_TASK.always,
            ),
        ).toEqual([]);
    });

    it('skip_xo — только открытые «Холодный обзвон …» работающего, обе формы ключей', () => {
        expect(
            findWorkerOpenTasks(
                tasks,
                448,
                XO_START_BUSY_DUPLICATE_TASK.skipXo,
            ).map(item => item.id),
        ).toEqual([31, 33]);
    });

    it('skip_any — любая открытая задача работающего', () => {
        expect(
            findWorkerOpenTasks(
                tasks,
                448,
                XO_START_BUSY_DUPLICATE_TASK.skipAny,
            ).map(item => item.id),
        ).toEqual([31, 32, 33]);
    });

    it('у работающего задач нет — пусто; без работающего — пусто', () => {
        expect(
            findWorkerOpenTasks(
                tasks,
                450,
                XO_START_BUSY_DUPLICATE_TASK.skipAny,
            ),
        ).toEqual([]);
        expect(
            findWorkerOpenTasks(tasks, 0, XO_START_BUSY_DUPLICATE_TASK.skipAny),
        ).toEqual([]);
    });

    it('строка задачи читается из camelCase и из ВЕРХНИХ ключей', () => {
        expect(toOpenTaskRef(tasks[0])).toEqual({
            id: 31,
            title: 'Холодный обзвон ООО Ромашка',
            responsibleId: 448,
        });
        expect(toOpenTaskRef(tasks[2])).toEqual({
            id: 33,
            title: 'Холодный обзвон старый ответ',
            responsibleId: 448,
        });
    });

    it('isXoTaskTitle — по префиксу, пробелы не мешают', () => {
        expect(isXoTaskTitle('  Холодный обзвон ООО')).toBe(true);
        expect(isXoTaskTitle('Презентация')).toBe(false);
        expect(isXoTaskTitle(undefined)).toBe(false);
    });
});

describe('decideColdAssign', () => {
    it('режим assign, адресат — работающий, foreign пуст (коллегам ничего не пишем)', () => {
        const decision = decideColdAssign({ dealId: 700, responsibleId: 448 });
        expect(decision).toMatchObject({
            mode: 'assign',
            foreign: [],
            takenEntry: null,
            assigned: { dealId: 700, responsibleId: 448 },
        });
        expect(decision.reason).toContain('#448');
        expect(decision.reason).toContain('#700');
    });
});

describe('buildColdSkipBusyNote', () => {
    const names = { 448: 'Иван Петров' };

    it('одна сделка: что случилось, чья сделка со ссылкой, что не тронуто', () => {
        const note = buildColdSkipBusyNote({
            domain: 'd.b24.ru',
            deals: [{ dealId: 700, responsibleId: 448 }],
            names,
        });
        expect(note.split('\n')).toEqual([
            '<b>Холодный обзвон не поставлен</b>: клиент уже в работе.',
            'Открытая основная сделка: <a href="https://d.b24.ru/crm/deal/details/700/" target="_blank">#700</a> — Иван Петров.',
            'Сделки и задачи клиента не изменены.',
        ]);
    });

    it('имя не нашлось — честный номер сотрудника; без ответственного — так и пишем', () => {
        const note = buildColdSkipBusyNote({
            domain: 'd.b24.ru',
            deals: [
                { dealId: 900, responsibleId: 450 },
                { dealId: 700, responsibleId: 0 },
            ],
            names,
        });
        expect(note).toContain('Открытые основные сделки: ');
        expect(note).toContain('#900</a> — сотрудник #450; ');
        expect(note).toContain('#700</a> — без ответственного.');
    });

    it('больше пяти сделок — остальные числом', () => {
        const deals = [7, 6, 5, 4, 3, 2, 1].map(n => ({
            dealId: n * 100,
            responsibleId: 448,
        }));
        const note = buildColdSkipBusyNote({
            domain: 'd.b24.ru',
            deals,
            names,
        });
        expect(note).toContain('#300</a> — Иван Петров и ещё 2.');
        expect(note).not.toContain('#200');
    });
});

describe('buildColdBusyDuplicateNote', () => {
    it('кто, какая сделка, какая задача — со ссылками', () => {
        const note = buildColdBusyDuplicateNote({
            domain: 'd.b24.ru',
            worker: { dealId: 700, responsibleId: 448 },
            tasks: [
                {
                    id: 31,
                    title: 'Холодный обзвон ООО Ромашка',
                    responsibleId: 448,
                },
            ],
            names: { 448: 'Иван Петров' },
        });
        expect(note.split('\n')).toEqual([
            '<b>Холодный обзвон не поставлен</b>: у сотрудника Иван Петров уже есть открытая задача по клиенту (<a href="https://d.b24.ru/crm/deal/details/700/" target="_blank">сделка #700</a>).',
            'Задача: <a href="https://d.b24.ru/company/personal/user/0/tasks/task/view/31/" target="_blank">#31 «Холодный обзвон ООО Ромашка»</a>.',
            'Сделки и задачи клиента не изменены.',
        ]);
    });

    it('несколько задач — множественное число и «и ещё N» после пяти', () => {
        const tasks = [1, 2, 3, 4, 5, 6].map(n => ({
            id: n,
            title: '',
            responsibleId: 448,
        }));
        const note = buildColdBusyDuplicateNote({
            domain: 'd.b24.ru',
            worker: { dealId: 700, responsibleId: 448 },
            tasks,
            names: {},
        });
        expect(note).toContain(
            'у сотрудника сотрудник #448 уже есть открытые задачи',
        );
        expect(note).toContain('Задачи: ');
        expect(note).toContain('#5</a> и ещё 1.');
        expect(note).not.toContain('view/6/');
    });
});
