import { createCallEventContext } from '../lib/call-event.context';
import {
    CallingEventType,
    CallingResultStatus,
} from '../types/calling-event.enum';
import {
    callEvent,
    callingEventDto,
    COMPANY_ID,
    DEAL_ID,
    MANAGER_ID,
} from './helpers/call-event.fixture';
import { eventContext, portalModel } from './helpers/service-portal.fixture';

const contextOf = (...args: Parameters<typeof callingEventDto>) =>
    eventContext(callingEventDto(...args));

describe('разбор события звонка', () => {
    it('компания, сделка, сотрудник и срок плана', () => {
        const ctx = contextOf();
        expect(ctx).toMatchObject({
            companyId: COMPANY_ID,
            dealId: DEAL_ID,
            managerId: MANAGER_ID,
            taskGroupId: 34,
            isNoResult: false,
            isNewTask: true,
        });
        expect(ctx.deadline?.toCrmDateTime()).toBe('30.12.2026 11:00:00');
        expect(ctx.receivedAt.toCrmDateTime()).toBe('28.12.2026 15:04:05');
    });

    it('компании нет в карточке — берётся из места, где открыто приложение', () => {
        const ctx = contextOf({
            bx: { companyId: undefined, dealId: undefined },
            companyInPlacement: 11,
        });
        expect(ctx.companyId).toBe(11);
        expect(ctx.dealId).toBe(0);
    });

    it('группа задач — из приложения, а без неё «ОС Звонки» из админки', () => {
        const portal = portalModel({
            callingGroups: [{ group: 'service', bitrixId: 45 }],
        });
        const groupOf = (taskGroupId: number | undefined, model = portal) =>
            eventContext(callingEventDto({ bx: { taskGroupId } }), model)
                .taskGroupId;

        expect(groupOf(34)).toBe(34);
        expect(groupOf(undefined)).toBe(45);
        expect(groupOf(undefined, portalModel())).toBeUndefined();
    });

    it('план выключен или звонок не состоялся — новой задачи нет', () => {
        expect(contextOf({ plan: { isActive: false } }).isNewTask).toBe(false);
        expect(
            contextOf({
                report: { resultStatus: CallingResultStatus.noresult },
            }).isNewTask,
        ).toBe(false);
    });

    it('план дальше четырёх месяцев — обычный, задача ставится', () => {
        const ctx = contextOf({
            plan: { deadline: '15.06.2027 11:00:00', isExpired: true },
        });
        expect(ctx.isNewTask).toBe(true);
        expect(ctx.deadline?.toCrmDateTime()).toBe('15.06.2027 11:00:00');
    });

    it('план выключен — его дата не читается, даже неразборчивая', () => {
        const ctx = contextOf({
            plan: { isActive: false, deadline: 'Invalid Date' },
        });
        expect(ctx.deadline).toBeNull();
    });

    it('спонтанные: без повтора типа текущей задачи', () => {
        const ctx = contextOf({
            report: {
                spontaneous: [
                    { code: CallingEventType.edu, name: 'Обучение' },
                    { code: CallingEventType.info, name: 'Инфоповод' },
                ],
            },
        });
        expect(ctx.spontaneous.map(({ code }) => code)).toEqual(['info']);
    });

    it('без компании, списка истории или даты плана — понятная ошибка', () => {
        expect(() =>
            contextOf({ bx: { companyId: undefined }, companyInPlacement: 0 }),
        ).toThrow('в событии нет компании');
        expect(() => contextOf({ plan: { deadline: 'завтра' } })).toThrow();
        expect(() =>
            createCallEventContext(callEvent(), portalModel({ lists: [] })),
        ).toThrow('нет списка «ОРК История»');
    });
});
