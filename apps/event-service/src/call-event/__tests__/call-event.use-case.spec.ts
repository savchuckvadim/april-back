import { Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { orkProperty } from '../../ork-history/__tests__/ork-history.fixture';
import { CallEventStep } from '../types/call-event.type';
import { CallingResultStatus } from '../types/calling-event.enum';
import { CallEventUseCase } from '../use-cases/call-event.use-case';
import {
    callEvent,
    callingEventDto,
    TASK_ID,
} from './helpers/call-event.fixture';
import { FakeServicePortal, uf } from './helpers/fake-service-portal';
import { monthField, portalModel } from './helpers/service-portal.fixture';

const setup = (portal = new FakeServicePortal(), model = portal.model) => {
    const init = jest.fn(() =>
        Promise.resolve({ bitrix: portal.bitrix, PortalModel: model }),
    );
    const useCase = new CallEventUseCase({ init } as unknown as PBXService);
    return { portal, useCase };
};

const CARDS = ['item.add', 'item.update'];

describe('обработка отчёта менеджера', () => {
    let log: jest.SpyInstance;

    beforeEach(() => {
        log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('запись отчёта → чтение → карточки: событие видно во всех счётчиках', async () => {
        const { portal, useCase } = setup();
        portal.contacts.push({ ID: '15', NAME: 'Анна' });
        await useCase.execute(
            callEvent(callingEventDto({ report: { contact: { ID: 15 } } })),
        );

        expect(portal.sentMethods[0]).toEqual([
            'task.commentAdd',
            'task.complete',
            'task.add',
            'timeline.addTimelineComment',
            'timeline.addTimelineComment',
            'listItem.add',
            'listItem.add',
        ]);
        expect(portal.sentMethods[1]).toEqual(['company.get', 'task.getList']);
        expect(portal.sentMethods.at(-1)).toEqual(['item.add', 'item.add']);

        // Следующий звонок — новая задача, а не та, что отчёт закрыл.
        expect(uf(portal.company, 'ork_next_call_name')).toBe(
            'Презентация: Обзор комплекта',
        );
        expect(uf(portal.deals[0], 'ork_next_call_date')).toBe(
            '30.12.2026 11:00',
        );
        // Карточка месяца посчитала строку, записанную этим же событием.
        const [person, company] = portal.cards;
        expect(person[monthField('count_edu')]).toBe(1);
        expect(company[monthField('count_communication_fact')]).toBe(1);
        expect(company[monthField('date_next_call')]).toBe('30.12.2026 11:00');
    });

    it('новая задача: срок, группа, связи, постановщик и ответственный', async () => {
        const { portal, useCase } = setup();
        await useCase.execute(
            callEvent(callingEventDto({ plan: { contact: { ID: 16 } } })),
        );
        expect(portal.newTasks).toEqual([
            {
                TITLE: 'Презентация: Обзор комплекта',
                DESCRIPTION: [
                    'Инициатива: Входящая',
                    'Тип коммуникации: Выезд',
                    '',
                    'Показали новый поиск',
                ].join('\n'),
                DEADLINE: '2026-12-30 11:00:00',
                UF_CRM_TASK: ['CO_10', 'D_20', 'C_16'],
                CREATED_BY: 7,
                RESPONSIBLE_ID: 8,
                GROUP_ID: 34,
            },
        ]);
        expect(portal.taskComments).toEqual([
            {
                taskId: TASK_ID,
                AUTHOR_ID: 5,
                POST_MESSAGE: 'Показали новый поиск',
            },
        ]);
    });

    it('спецсимволы в комментарии доходят до Битрикса как есть', async () => {
        const { portal, useCase } = setup();
        const description = 'Скидка 10% + «Проверка & Ко»\nвторая строка #1';
        await useCase.execute(
            callEvent(callingEventDto({ report: { description } })),
        );
        expect(portal.taskComments[0].POST_MESSAGE).toBe(description);
        expect(portal.rows[0][orkProperty('manager_comment')]).toBe(
            description,
        );
        expect(portal.timeline[0].COMMENT).toContain(description);
    });

    it('перенос: срок двигается, задача открыта, новой нет', async () => {
        const { portal, useCase } = setup();
        await useCase.execute(
            callEvent(
                callingEventDto({
                    report: { resultStatus: CallingResultStatus.noresult },
                }),
            ),
        );
        expect(portal.newTasks).toEqual([]);
        expect(portal.tasks[0]).toMatchObject({ status: 2 });
        expect(portal.tasks[0].deadline).toBe('2026-12-30T11:00:00+03:00');
        expect(uf(portal.company, 'ork_next_call_date')).toBe(
            '30.12.2026 11:00',
        );
    });

    describe('план дальше четырёх месяцев — как любой другой', () => {
        const plan = { deadline: '15.06.2027 11:00:00', isExpired: true };
        const nextTask = {
            TITLE: 'Презентация: Обзор комплекта',
            DEADLINE: '2027-06-15 11:00:00',
        };

        it('отчёт по задаче: она закрывается, следующая ставится', async () => {
            const { portal, useCase } = setup();
            await useCase.execute(callEvent(callingEventDto({ plan })));

            expect(portal.sentMethods[0]).toContain('task.complete');
            expect(portal.newTasks).toEqual([
                expect.objectContaining(nextTask),
            ]);
            expect(portal.rows).toHaveLength(2);
        });

        it('новое событие без задачи: план не теряется', async () => {
            const { portal, useCase } = setup();
            await useCase.execute(
                callEvent(
                    callingEventDto({
                        plan,
                        currentTask: null,
                        report: { resultStatus: CallingResultStatus.new },
                    }),
                ),
            );

            expect(portal.newTasks).toEqual([
                expect.objectContaining(nextTask),
            ]);
            expect(portal.rows).toHaveLength(1);
        });
    });

    it('сводка в Telegram — одна, со всеми записями', async () => {
        const { useCase } = setup();
        await useCase.execute(callEvent());
        const summaries = log.mock.calls.filter(
            ([, options]) => (options as { telegram?: boolean })?.telegram,
        );
        expect(summaries).toHaveLength(1);
        const [text] = summaries[0] as [string];
        const [, records] = text.split('\n\n');
        expect(records.split('\n')).toEqual([
            '☑️ задача 30 завершена',
            '🗓 создана задача: Презентация до 30.12.2026 11:00',
            '✅ Обучение Состоялся',
            '📝 Презентация Запланирован',
            '🏢 компания 10 обновлена (факт коммуникаций: 1)',
            '📊 «Отчёт за месяц»: записано карточек — 1',
        ]);
    });

    describe('повтор после сбоя', () => {
        it('ответ на запись потерян — второй задачи и строк нет', async () => {
            const { portal, useCase } = setup();
            const event = callEvent();
            portal.loseAnswer('task.add');
            await expect(useCase.execute(event)).rejects.toThrow();
            await useCase.execute(event);

            expect(portal.newTasks).toHaveLength(1);
            expect(portal.taskComments).toHaveLength(1);
            expect(portal.timeline).toHaveLength(2);
            expect(portal.rows).toHaveLength(2);
            expect(uf(portal.company, 'ork_communication_fact_count')).toBe(1);
            expect(event.progress.done.report).toEqual([
                expect.stringContaining('ответ Битрикса потерялся'),
                '✅ Обучение Состоялся',
                '📝 Презентация Запланирован',
            ]);
        });

        it('запись не дошла — второй раз уходит целиком', async () => {
            const { portal, useCase } = setup();
            const event = callEvent();
            portal.dropBatch('task.add');
            await expect(useCase.execute(event)).rejects.toThrow();
            expect(portal.rows).toEqual([]);
            await useCase.execute(event);
            expect(portal.newTasks).toHaveLength(1);
            expect(portal.rows).toHaveLength(2);
        });

        it('компания не обновилась — отчёт второй раз не пишется', async () => {
            const { portal, useCase } = setup();
            const event = callEvent();
            portal.errors.set('update_company', 'ACCESS_DENIED');
            await expect(useCase.execute(event)).rejects.toThrow(
                'компания — ACCESS_DENIED',
            );
            // Карточки месяца от полей компании не зависят.
            expect(portal.cards).toHaveLength(1);

            portal.errors.clear();
            await useCase.execute(event);
            expect(portal.newTasks).toHaveLength(1);
            expect(portal.timeline).toHaveLength(2);
            expect(uf(portal.company, 'ork_communication_fact_count')).toBe(1);
            expect(portal.cards).toHaveLength(1);
        });

        it('ответ по компании потерян — счётчики не растут второй раз', async () => {
            const { portal, useCase } = setup();
            const event = callEvent();
            portal.loseAnswer('company.update');
            await expect(useCase.execute(event)).rejects.toThrow();
            await useCase.execute(event);
            expect(uf(portal.company, 'ork_communication_fact_count')).toBe(1);
            expect(event.progress.done.clientFields).toEqual([
                '🏢 компания 10 обновлена (факт коммуникаций: 1)',
            ]);
        });

        it('карточки месяца не записались — повторяются только они', async () => {
            const { portal, useCase } = setup();
            const event = callEvent();
            portal.errors.set('card_company', 'ACCESS_DENIED');
            await expect(useCase.execute(event)).rejects.toThrow(
                'карточки месяца, 1 из 1',
            );
            expect(Object.keys(event.progress.done)).toEqual([
                CallEventStep.report,
                CallEventStep.clientFields,
            ]);

            portal.errors.clear();
            const before = portal.sent.length;
            await useCase.execute(event);
            const writes = portal.sentMethods
                .slice(before)
                .flat()
                .filter(method => /add|update|complete/i.test(method));
            expect(writes).toEqual(['item.add']);
        });
    });

    it('сделка не обновилась — строка в сводке, без повтора', async () => {
        const { portal, useCase } = setup();
        portal.errors.set('update_deal', 'ACCESS_DENIED');
        const event = callEvent();
        await useCase.execute(event);
        expect(event.progress.done.clientFields).toContain(
            '⚠️ ОШИБКА записи «сделка 20»: ACCESS_DENIED: отказ',
        );
    });

    it('Битрикс отказал одной записи — остальные дошли, отказ виден', async () => {
        const { portal, useCase } = setup();
        portal.errors.set('task_new', 'ACCESS_DENIED');
        const event = callEvent();
        await useCase.execute(event);
        expect(event.progress.done.report).toContain(
            '⚠️ ОШИБКА записи «новая задача «Презентация»»: ACCESS_DENIED: отказ',
        );
        expect(portal.rows).toHaveLength(2);
    });

    it('смарта «Отчёт за месяц» на портале нет — остальное работает', async () => {
        const { portal, useCase } = setup(
            new FakeServicePortal(),
            portalModel({ smarts: [] }),
        );
        await useCase.execute(callEvent());
        expect(portal.rows).toHaveLength(2);
        expect(
            portal.sentMethods.flat().filter(name => CARDS.includes(name)),
        ).toEqual([]);
        // Молчаливый пропуск никто бы не заметил.
        expect(log).toHaveBeenLastCalledWith(
            expect.stringContaining('📊 «Отчёт за месяц» на портале не найден'),
            expect.anything(),
        );
    });

    it('списка истории нет — ошибка до первой записи', async () => {
        const { portal, useCase } = setup(
            new FakeServicePortal(),
            portalModel({ lists: [] }),
        );
        const event = callEvent();
        await expect(useCase.execute(event)).rejects.toThrow('ОРК История');
        expect(portal.sent).toEqual([]);
        expect(event.progress.started).toEqual([]);
    });
});
