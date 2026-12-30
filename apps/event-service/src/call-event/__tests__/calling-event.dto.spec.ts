import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { CallingEventDto } from '../dto/calling-event.dto';

const kind = (code: string, name: string) => ({ id: 1, code, name });

/** Тело запроса в том виде, в каком его шлёт старый фронт. */
const oldFrontBody = () => ({
    bx: { taskGroupId: 34, companyId: '10', dealId: null },
    domain: 'example.bitrix24.ru',
    plan: {
        responsibility: { ID: '8', NAME: 'Иван', ACTIVE: true },
        createdBy: { ID: 7 },
        type: {
            items: [kind('edu', 'Обучение')],
            current: kind('edu', 'Обучение'),
            isChanged: false,
        },
        name: 'Новый поиск',
        deadline: '30.12.2026 11:00:00',
        contact: null,
        isActive: true,
        isExpired: false,
        communication: {
            type: kind('call', 'Звонок'),
            initiative: kind('outgoing', 'Исходящая'),
        },
    },
    report: {
        resultStatus: 'result',
        description: '',
        noresultReason: { items: [], current: null, isActive: false },
        contact: { ID: '15', NAME: 'Анна' },
        results: {
            edu: false,
            edu_first: false,
            presentation: true,
            signal: false,
        },
        spontaneous: [{ code: 'presentation', name: 'Презентация' }],
        communication: {
            type: kind('call', 'Звонок'),
            initiative: kind('outgoing', 'Исходящая'),
        },
    },
    placement: { placement: 'CRM_COMPANY_DETAIL_TAB', options: { ID: '10' } },
    currentTask: {
        id: '30',
        ufCrmTask: ['CO_10'],
        title: 'Обучение: Новый поиск',
        deadline: '2026-12-28T12:00:00+03:00',
        stageId: '0',
        responsibleId: '6',
        eventType: 'edu',
        type: 'Обучение',
        name: 'Новый поиск',
    },
    departament: { currentUser: { ID: '5', NAME: 'Пётр' } },
});

const accept = (body: object): Promise<CallingEventDto> =>
    createGlobalValidationPipe().transform(body, {
        type: 'body',
        metatype: CallingEventDto,
    }) as Promise<CallingEventDto>;

describe('тело отчёта старого фронта', () => {
    it('проходит проверку: номера строками становятся числами', async () => {
        const dto = await accept(oldFrontBody());
        expect(dto.bx.companyId).toBe(10);
        expect(dto.placement.options.ID).toBe(10);
        expect(dto.plan.responsibility.ID).toBe(8);
        expect(dto.report.contact?.ID).toBe(15);
        expect(dto.currentTask).toMatchObject({ id: 30, responsibleId: 6 });
        expect(dto.departament.currentUser.ID).toBe(5);
    });

    it('пустые сделка и контакт плана допустимы', async () => {
        const dto = await accept(oldFrontBody());
        expect(dto.bx.dealId ?? 0).toBe(0);
        expect(dto.plan.contact ?? null).toBeNull();
    });

    it('отчёт без задачи допустим', async () => {
        const dto = await accept({ ...oldFrontBody(), currentTask: null });
        expect(dto.currentTask ?? null).toBeNull();
    });

    it('признак «дальше четырёх месяцев» можно не присылать', async () => {
        const body = oldFrontBody();
        const dto = await accept({
            ...body,
            plan: { ...body.plan, isExpired: undefined },
        });
        expect(dto.plan.isActive).toBe(true);
    });

    it('номер отправки необязателен, но если есть — это UUID', async () => {
        const body = oldFrontBody();
        expect((await accept(body)).operationId).toBeUndefined();

        const operationId = '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d';
        expect((await accept({ ...body, operationId })).operationId).toBe(
            operationId,
        );

        // Одинаковый мусор вместо номера склеил бы разные отчёты в один.
        for (const broken of ['undefined', {}, '']) {
            await expect(
                accept({ ...body, operationId: broken }),
            ).rejects.toThrow();
        }
    });

    it('лишние поля карточек дальше не идут', async () => {
        const dto = await accept(oldFrontBody());
        expect(dto.departament.currentUser).toEqual({ ID: 5 });
        expect(Object.keys(dto.currentTask ?? {})).not.toContain('stageId');
    });
});
