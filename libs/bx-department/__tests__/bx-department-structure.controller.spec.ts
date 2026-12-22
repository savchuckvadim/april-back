import { BxDepartmentStructureController } from '../controllers/bx-department-structure.controller';
import { BX_DEPARTMENT_STRUCTURE_REQUESTED_EVENT } from '../lib/structure-requested.event';

const DTO = {
    domain: 'april-garant.bitrix24.ru',
    department: 'sales',
    userId: 7,
    resetCache: false,
    applyEmployeeDefault: true,
};

describe('BxDepartmentStructureController: событие «запросили структуру»', () => {
    it('шлёт событие с доменом и отдаёт ответ сервиса', async () => {
        const service = {
            getStructure: jest.fn(() => Promise.resolve({ ok: true })),
        };
        const events = { emit: jest.fn() };
        const controller = new BxDepartmentStructureController(
            service as never,
            events as never,
        );
        expect(await controller.getStructure(DTO as never)).toEqual({
            ok: true,
        });
        expect(events.emit).toHaveBeenCalledWith(
            BX_DEPARTMENT_STRUCTURE_REQUESTED_EVENT,
            { domain: DTO.domain },
        );
    });

    it('в приложении без EventEmitterModule работает как раньше', async () => {
        const service = {
            getStructure: jest.fn(() => Promise.resolve({ ok: true })),
        };
        const controller = new BxDepartmentStructureController(
            service as never,
        );
        expect(await controller.getStructure(DTO as never)).toEqual({
            ok: true,
        });
    });
});
