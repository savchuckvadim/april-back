import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type { InitSupplyDto } from '../dto/init-supply.dto';
import { PbxCompanyDto } from '../dto/pbx-company.dto';
import { PbxDealDto } from '../dto/pbx-deal.dto';
import { InitSupplyRpaPbxItemsFieldsService } from '../services/rpa-fields/pbx-items-fields.service';

/** Поле экрана, как его шлёт конструктор; `bitrixId` пуст — на портале поля нет. */
const item = (code: string, current: string | null, bitrixId = '1684') => ({
    field: {
        id: bitrixId ? 5 : 0,
        name: code,
        title: code,
        code,
        type: 'date',
        bitrixId,
        bitrixCamelId: bitrixId && `ufCrm${bitrixId}`,
        entity_id: 1,
        parent_type: '',
        items: [],
    },
    bitrixId,
    current,
    isRequired: false,
    items: [],
});

/** Те же настройки, что в libs/core bootstrap-app: whitelist режет свойства без валидаторов. */
const parse = async (body: Record<string, unknown>) => {
    const dto = plainToInstance(PbxDealDto, body, {
        enableImplicitConversion: true,
    });
    const errors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: false,
        forbidUnknownValues: false,
    });
    return { dto, failed: errors.map(error => error.property) };
};

/**
 * «Период в подарок» терялся по дороге в заявку: кодов не было в DTO, и
 * whitelist молча срезал значение (gsr, 31.12.2026).
 */
describe('PbxDealDto: «Период в подарок»', () => {
    it('значение доходит до сборки полей заявки', async () => {
        const { dto, failed } = await parse({
            contract_start: item('contract_start', '2027-03-01'),
            contract_present_start: item(
                'contract_present_start',
                '2027-01-01',
            ),
            contract_present_end: item('contract_present_end', '2027-02-01'),
        });

        expect(failed).toEqual([]);
        expect(dto.contract_present_start?.current).toBe('2027-01-01');
        expect(dto.contract_present_end?.current).toBe('2027-02-01');
    });

    it('полей на портале нет: заглушка заявку не отменяет', async () => {
        const { failed } = await parse({
            contract_present_start: item('contract_present_start', null, ''),
            contract_present_end: item('contract_present_end', null, ''),
        });

        expect(failed).toEqual([]);
    });

    it('в заявку пишется, когда у RPA портала есть такие поля; непришедшие поля сборку не роняют', async () => {
        const rpaFields: Record<string, string> = {
            contract_start: 'UF_RPA_9_START',
            contract_present_start: 'UF_RPA_9_PRESENT_START',
        };
        const { dto } = await parse({
            contract_start: item('contract_start', '2027-03-01'),
            contract_present_start: item(
                'contract_present_start',
                '2027-01-01',
            ),
            contract_present_end: item('contract_present_end', '2027-02-01'),
        });
        const log = jest.spyOn(console, 'log').mockImplementation();

        const fields = await new InitSupplyRpaPbxItemsFieldsService().get(
            {
                bxDealItems: dto,
                bxCompanyItems: new PbxCompanyDto(),
            } as InitSupplyDto,
            {
                getRpaByCode: () => ({ bitrixId: 9 }),
                getRpaFieldBitrixIdByCode: (_rpa: string, code: string) =>
                    rpaFields[code] ?? '',
            } as unknown as PortalModel,
        );
        log.mockRestore();

        expect(fields).toEqual({
            UF_RPA_9_START: '2027-03-01',
            UF_RPA_9_PRESENT_START: '2027-01-01',
        });
    });
});
