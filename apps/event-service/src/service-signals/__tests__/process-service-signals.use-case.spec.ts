import { Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { PBXService } from '@/modules/pbx';
import {
    EnumOrkEventAction,
    EnumOrkEventCommunication,
    EnumOrkEventGoal,
    EnumOrkEventInitiative,
    EnumOrkEventType,
    EnumOrkResultStatus,
    EnumOrkWorkStatus,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import {
    orkItemId,
    orkProperty,
} from '../../ork-history/__tests__/ork-history.fixture';
import { SignalReportStore } from '../services/signal-report.store';
import { ProcessServiceSignalsUseCase } from '../use-cases/process-service-signals.use-case';
import { FakeSignalsPortal } from './helpers/fake-signals-portal';
import {
    signalDescription,
    signalLine,
    signalTask,
} from './helpers/signal-task.fixture';

const DOMAIN = 'service-test.bitrix24.ru';
const NOW = new Date('2026-12-28T10:00:00+03:00');
const later = (minutes: number): Date =>
    new Date(NOW.getTime() + minutes * 60_000);

/** Redis, который помнит ключи: `SET … NX` второй раз отдаёт null. */
const fakeRedis = (): RedisService => {
    const keys = new Set<string>();
    return {
        getClient: () => ({
            set: (key: string) => {
                const isNew = !keys.has(key);
                keys.add(key);
                return Promise.resolve(isNew ? 'OK' : null);
            },
        }),
    } as unknown as RedisService;
};

describe('обработка сервисных сигналов портала', () => {
    let portal: FakeSignalsPortal;
    let settings: Record<string, unknown>;
    let useCase: ProcessServiceSignalsUseCase;
    let init: jest.Mock;
    let summaries: string[];

    beforeEach(() => {
        portal = new FakeSignalsPortal();
        portal.tasks = [signalTask()];
        portal.contacts = [
            { ID: 71, COMPANY_ID: 999, email: 'user@example.com' },
            { ID: 72, COMPANY_ID: 100, email: 'user@example.com' },
        ];
        portal.deals = [{ ID: 31, COMPANY_ID: 100, CLOSED: 'N' }];
        settings = {
            signalsEnabled: true,
            signalsDryRun: false,
            signalsTaskGroupIds: '',
            signalsLookbackHours: 72,
        };
        init = jest.fn(() =>
            Promise.resolve({
                bitrix: portal.bitrix,
                PortalModel: portal.model,
            }),
        );
        useCase = new ProcessServiceSignalsUseCase(
            { init } as unknown as PBXService,
            {
                resolve: () => Promise.resolve(settings),
            } as unknown as PortalAppSettingsService,
            new SignalReportStore(fakeRedis()),
        );
        summaries = [];
        jest.spyOn(Logger.prototype, 'log').mockImplementation(
            (text: string) => {
                summaries.push(text);
            },
        );
    });

    afterEach(() => jest.restoreAllMocks());

    it('пишет связи задачи и строку «Создан» с полями старого обработчика', async () => {
        await useCase.execute(DOMAIN, NOW);

        expect(portal.tasks[0].ufCrmTask).toEqual(['CO_100', 'D_31', 'C_72']);
        const title = String(portal.tasks[0].title);
        expect(portal.rows).toEqual([
            {
                ID: 1,
                CODE: 'service_ork_history_ss_create_501',
                NAME: title,
                [orkProperty('event_title')]: title,
                [orkProperty('manager_comment')]: title,
                [orkProperty('ork_event_date')]: '28.12.2026 09:30:00',
                [orkProperty('ork_plan_date')]: '30.12.2026 19:00:00',
                [orkProperty('ork_event_type')]: orkItemId(
                    'ork_event_type',
                    EnumOrkEventType.et_ork_signal,
                ),
                [orkProperty('ork_event_action')]: orkItemId(
                    'ork_event_action',
                    EnumOrkEventAction.ea_ork_act_create,
                ),
                [orkProperty('event_communication')]: orkItemId(
                    'event_communication',
                    EnumOrkEventCommunication.ec_ork_signal,
                ),
                [orkProperty('ork_event_initiative')]: orkItemId(
                    'ork_event_initiative',
                    EnumOrkEventInitiative.ei_ork_incoming,
                ),
                [orkProperty('ork_event_goal')]: orkItemId(
                    'ork_event_goal',
                    EnumOrkEventGoal.eg_ork_signal,
                ),
                [orkProperty('ork_work_status')]: orkItemId(
                    'ork_work_status',
                    EnumOrkWorkStatus.ork_work_status_signal,
                ),
                [orkProperty('ork_result_status')]: orkItemId(
                    'ork_result_status',
                    EnumOrkResultStatus.ork_call_result_yes,
                ),
                [orkProperty('responsible')]: 42,
                [orkProperty('ork_crm_company')]: ['CO_100'],
                [orkProperty('crm')]: ['CO_100', 'D_31'],
                [orkProperty('ork_crm_contact')]: 72,
                [orkProperty('ork_evemt_tag')]: 'Важная',
            },
        ]);
        expect(summaries).toHaveLength(1);
        expect(summaries[0]).toContain('✅ Записано: 1');
    });

    it('повторный запуск ничего не пишет и молчит', async () => {
        await useCase.execute(DOMAIN, NOW);
        const { length } = portal.writes;
        await useCase.execute(DOMAIN, later(10));
        expect(portal.writes).toHaveLength(length);
        expect(portal.rows).toHaveLength(1);
        expect(summaries).toHaveLength(1);
    });

    it('строка старого обработчика узнаётся по номеру сигнала', async () => {
        portal.rows = [
            {
                ID: 1,
                CODE: 'service_ork_history_5f0c',
                NAME: '(7000001) Понижение активности (другой текст)',
            },
        ];
        await useCase.execute(DOMAIN, NOW);
        expect(portal.writes).toEqual([]);
        expect(summaries).toEqual([]);
    });

    it('две задачи с одним номером: наша строка закрывает только свою', async () => {
        await useCase.execute(DOMAIN, NOW);
        portal.tasks.push(signalTask({ id: 502 }));
        await useCase.execute(DOMAIN, later(10));
        expect(portal.rows.map(row => row.CODE)).toEqual([
            'service_ork_history_ss_create_501',
            'service_ork_history_ss_create_502',
        ]);
    });

    it('читает все группы из настройки, свежие задачи не трогает', async () => {
        settings.signalsTaskGroupIds = '34, 66';
        settings.signalsLookbackHours = 24;
        await useCase.execute(DOMAIN, NOW);
        expect(portal.getAllTasks.mock.calls.map(([filter]) => filter)).toEqual(
            [34, 66].map(GROUP_ID => ({
                GROUP_ID,
                '>=CREATED_DATE': '2026-12-27T07:00:00.000Z',
                '<=CREATED_DATE': '2026-12-28T06:55:00.000Z',
            })),
        );
    });

    it('группы не выбраны, а портал коду незнаком — понятная ошибка', async () => {
        jest.spyOn(portal.model, 'getServiceSignalTaskGroupId').mockReturnValue(
            undefined,
        );
        await expect(useCase.execute(DOMAIN, NOW)).rejects.toThrow(
            'Не выбраны группы задач',
        );
        expect(portal.getAllTasks).not.toHaveBeenCalled();
    });

    it('строки истории отбираются точным фильтром по типу и действию', async () => {
        await useCase.execute(DOMAIN, NOW);
        const [[{ filter }]] = portal.getAllRows.mock.calls;
        expect(filter).toEqual({
            [`=${orkProperty('ork_event_type')}`]: orkItemId(
                'ork_event_type',
                EnumOrkEventType.et_ork_signal,
            ),
            [`=${orkProperty('ork_event_action')}`]: orkItemId(
                'ork_event_action',
                EnumOrkEventAction.ea_ork_act_create,
            ),
            '>=DATE_CREATE': '2026-12-24T07:00:00.000Z',
        });
    });

    it('уже стоящие связи задачи не стираются, своя сделка главнее', async () => {
        portal.tasks = [signalTask({ ufCrmTask: ['CO_100', 'D_8', 'T9c_4'] })];
        await useCase.execute(DOMAIN, NOW);
        expect(portal.tasks[0].ufCrmTask).toEqual([
            'CO_100',
            'D_8',
            'T9c_4',
            'C_72',
        ]);
        expect(portal.rows[0][orkProperty('crm')]).toEqual(['CO_100', 'D_8']);
    });

    it('открытая сделка важнее более новой закрытой', async () => {
        portal.deals.push({ ID: 40, COMPANY_ID: 100, CLOSED: 'Y' });
        await useCase.execute(DOMAIN, NOW);
        expect(portal.rows[0][orkProperty('crm')]).toEqual(['CO_100', 'D_31']);
    });

    it('спецсимволы названия и почты доходят до Битрикса целиком', async () => {
        const title = '(7000001) Скидка 50% & «Гарант+» #1 (комплект)';
        portal.tasks = [
            signalTask({
                title,
                description: signalDescription(
                    signalLine('Логин пользователя', 'a+b@example.com'),
                ),
            }),
        ];
        portal.contacts = [
            { ID: 73, COMPANY_ID: 100, email: 'a+b@example.com' },
        ];
        await useCase.execute(DOMAIN, NOW);
        expect(portal.rows[0].NAME).toBe(title);
        expect(portal.rows[0][orkProperty('ork_crm_contact')]).toBe(73);
    });

    it('без контакта и сделки строка всё равно пишется', async () => {
        portal.contacts = [];
        portal.deals = [];
        portal.tasks = [signalTask({ deadline: null })];
        await useCase.execute(DOMAIN, NOW);
        expect(portal.writes.map(({ method }) => method)).toEqual(['row.add']);
        expect(portal.rows[0]).not.toHaveProperty(
            orkProperty('ork_crm_contact'),
        );
        expect(portal.rows[0]).not.toHaveProperty(orkProperty('ork_plan_date'));
    });

    it('задача без компании не пишется, в сводке — один раз', async () => {
        portal.tasks = [signalTask({ ufCrmTask: false })];
        await useCase.execute(DOMAIN, NOW);
        await useCase.execute(DOMAIN, later(10));
        expect(portal.writes).toEqual([]);
        expect(summaries).toHaveLength(1);
        expect(summaries[0]).toContain('Без компании, пропущено: 1');
    });

    describe('сбои', () => {
        const DENIED = {
            error: 'ACCESS_DENIED',
            error_description: 'Нет прав',
        };

        it('связи не записались — строка ждёт следующего запуска', async () => {
            portal.errors.set('bind_501', DENIED);
            await useCase.execute(DOMAIN, NOW);
            expect(portal.rows).toEqual([]);
            expect(summaries[0]).toContain('Не записано');
            expect(summaries[0]).toContain('Нет прав');

            portal.errors.clear();
            await useCase.execute(DOMAIN, later(10));
            expect(portal.rows).toHaveLength(1);
            expect(portal.tasks[0].ufCrmTask).toContain('D_31');
        });

        it('связи не записываются дольше часа — строка пишется без них', async () => {
            portal.errors.set('bind_501', DENIED);
            await useCase.execute(DOMAIN, later(40));
            expect(portal.rows).toHaveLength(1);
            expect(summaries[0]).toContain('связи в задачу не записаны');
        });

        it('контакт не прочитался — задача ждёт, а не пишется без контакта', async () => {
            portal.errors.set('contacts_501_0', DENIED);
            await useCase.execute(DOMAIN, NOW);
            expect(portal.rows).toEqual([]);
        });

        it('строка не записалась — повтор, в сводке ошибка один раз', async () => {
            portal.errors.set('row_501', DENIED);
            await useCase.execute(DOMAIN, NOW);
            await useCase.execute(DOMAIN, later(10));
            expect(summaries).toHaveLength(1);

            portal.errors.clear();
            await useCase.execute(DOMAIN, later(20));
            expect(portal.rows).toHaveLength(1);
            expect(summaries[1]).toContain('✅ Записано: 1');
        });

        it('негодная строка не задерживает остальные', async () => {
            portal.tasks.push(
                signalTask({ id: 502, title: '(7000002) Новый сигнал' }),
            );
            portal.errors.set('row_501', {
                error: 'ERROR_CORE',
                error_description: 'SQL query error!',
            });
            await useCase.execute(DOMAIN, NOW);
            expect(portal.rows.map(row => row.CODE)).toContain(
                'service_ork_history_ss_create_502',
            );
            expect(summaries[0]).toContain('✅ Записано: 1');
            expect(summaries[0]).toContain('Не записано');
        });

        it('нет списка «ОРК История» — понятная ошибка', async () => {
            Object.assign(portal.model, { getListByCode: () => undefined });
            await expect(useCase.execute(DOMAIN, NOW)).rejects.toThrow(
                'ОРК История',
            );
        });
    });

    describe('пробный режим', () => {
        beforeEach(() => {
            settings.signalsDryRun = true;
        });

        it('в Битрикс ничего не пишет, сводка приходит один раз', async () => {
            await useCase.execute(DOMAIN, NOW);
            await useCase.execute(DOMAIN, later(10));
            expect(portal.writes).toEqual([]);
            expect(summaries).toHaveLength(1);
            expect(summaries[0]).toContain('Пробный режим');
            expect(summaries[0]).toContain('Будет записано: 1');
            expect(summaries[0]).toContain('Контакт найден у 1 из 1');
        });

        it('показывает и записанные старым обработчиком', async () => {
            portal.rows = [{ ID: 1, NAME: '(7000001) Любой текст' }];
            await useCase.execute(DOMAIN, NOW);
            expect(summaries[0]).toContain('Уже записал старый обработчик: 1');
            expect(summaries[0]).not.toContain('Будет записано');
        });

        it('после выключения режима задачи из окна записываются', async () => {
            await useCase.execute(DOMAIN, NOW);
            settings.signalsDryRun = false;
            await useCase.execute(DOMAIN, later(10));
            expect(portal.rows).toHaveLength(1);
            expect(summaries[1]).toContain('✅ Записано: 1');
        });
    });

    it('обработка выключена — в Битрикс не ходим', async () => {
        settings.signalsEnabled = false;
        await useCase.execute(DOMAIN, NOW);
        expect(init).not.toHaveBeenCalled();
    });
});
