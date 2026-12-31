import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { InitSupplyDto } from '../dto/init-supply.dto';
import type { FormFile } from '../lib/form-files';
import { InitSupplyRpaSupplyReportFieldsService } from '../services/rpa-fields/supply-report-fields.service';

/** Файловые поля заявки: содержимое приходит уже скачанным. */
describe('InitSupplyRpaSupplyReportFieldsService: договор и счёт', () => {
    const portalModel = {
        getRpaFieldByCode: () => undefined,
        getRpaFieldBitrixIdByCode: (_type: string, code: string) =>
            `UF_${code}`,
    } as unknown as PortalModel;
    const dtoWith = (value: unknown): InitSupplyDto =>
        ({
            supplyReport: [{ code: 'current_contract', type: 'file', value }],
        }) as unknown as InitSupplyDto;
    const fieldsOf = (value: unknown, files: FormFile[]) =>
        new InitSupplyRpaSupplyReportFieldsService().get(
            dtoWith(value),
            portalModel,
            files,
        );

    it('скачанный файл пишется в поле своего кода', () => {
        const contract: FormFile = {
            code: 'current_contract',
            value: ['Договор.pdf', 'RA=='],
            isLinked: true,
        };

        expect(fieldsOf({ id: 1 }, [contract])).toEqual({
            UF_current_contract: ['Договор.pdf', 'RA=='],
        });
    });

    it('файл не скачался: поле заявки не трогаем; значение очищено: поле очищаем', () => {
        expect(fieldsOf({ id: 1 }, [])).toEqual({});
        expect(fieldsOf(null, [])).toEqual({ UF_current_contract: '' });
    });
});
