import { IBXDeal } from '@/modules/bitrix';
import { PBX_SALES_KONSTRUCTOR_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/konstructor/pbx-sales-konstructor-field.type';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';

type ContractPeriodEdge = 'start' | 'end';

const FIELD_CODES = {
    start: PBX_SALES_KONSTRUCTOR_FIELD_CODES.contract_start,
    end: PBX_SALES_KONSTRUCTOR_FIELD_CODES.contract_end,
} as const satisfies Record<ContractPeriodEdge, string>;

/** Имя поля сделки с датой договора на портале; поля нет — пустая строка. */
export const getContractPeriodFieldBitrixId = (
    portal: PortalModel,
    type: ContractPeriodEdge,
): string => portal.getDealFieldBitrixIdByCode(FIELD_CODES[type]);

/**
 * Имена обоих полей. Поля не установлены — ошибка: иначе у каждой сделки
 * «нет дат», и ответственные получат по предупреждению о каждой.
 */
export const requireContractPeriodFields = (
    portal: PortalModel,
): Record<ContractPeriodEdge, string> => {
    const start = getContractPeriodFieldBitrixId(portal, 'start');
    const end = getContractPeriodFieldBitrixId(portal, 'end');
    if (!start || !end) {
        throw new Error('у сделок портала нет полей с датами договора');
    }
    return { start, end };
};

export const getContractPeriodDealValue = (
    deal: IBXDeal,
    portal: PortalModel,
    type: ContractPeriodEdge,
): IBXDeal[string] => deal[getContractPeriodFieldBitrixId(portal, type)];

export const getContractPeriodDealData = (
    deal: IBXDeal,
    portal: PortalModel,
): { from: string; to: string } => ({
    from: getContractPeriodDealValue(deal, portal, 'start') as string,
    to: getContractPeriodDealValue(deal, portal, 'end') as string,
});
