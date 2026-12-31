import type { ContractDto } from '@app/konstructor/dto/contract.dto';
import { InitSupplyDto, InitSupplyFlow } from '../dto/init-supply.dto';

/**
 * Поля заявки RPA, которые зависят от сценария: поставка это или
 * перезаключение.
 *
 * Вынесено из `InitSupplyRpaFieldsService` отдельной функцией, потому что
 * именно здесь сотрудник отдела сервиса отличает одно от другого: по названию
 * заявки и по галке «Перезаключение». Ошибка тут не видна в коде, но сразу
 * видна в работе — заявки перестают фильтроваться.
 */
export interface InitSupplyFlowFieldIds {
    /** UF-имя поля «Название» заявки. */
    nameField: string | undefined;
    /** UF-имя поля «Перезаключение» (галка). */
    extensionField: string | undefined;
    /** UF-имя поля «Тип договора». */
    contractTypeField: string | undefined;
}

/**
 * Имя портального договора: источник правды здесь `portal_contracts`, подписи
 * из состояния фронта нужны, когда его нет.
 */
const contractNameOf = (contract: ContractDto | undefined): string =>
    contract?.contract?.name ||
    contract?.bitrixName ||
    contract?.aprilName ||
    '';

/**
 * Тип договора для заявки. Вариантов продаётся несколько — названы договоры
 * всех, одинаковые по одному разу.
 */
export const resolveSupplyContractTypeName = (
    dto: InitSupplyDto,
): string | null => {
    const variants = dto.variants ?? [];
    const contracts =
        variants.length > 1
            ? variants.map(({ contract }) => contract)
            : [dto.contract];
    const names = new Set(contracts.map(contractNameOf).filter(Boolean));
    return [...names].join(', ') || null;
};

export const buildInitSupplyFlowFields = (
    dto: InitSupplyDto,
    fieldIds: InitSupplyFlowFieldIds,
): Record<string, string | boolean> => {
    const isSupply = dto.flow === InitSupplyFlow.SUPPLY;
    const result: Record<string, string | boolean> = {};

    if (fieldIds.nameField) {
        result[fieldIds.nameField] = isSupply
            ? `Поставка "${dto.companyName}"`
            : `Перезаключение ${dto.companyName}`;
    }
    if (fieldIds.extensionField) {
        result[fieldIds.extensionField] = !isSupply;
    }

    const contractTypeName = resolveSupplyContractTypeName(dto);
    if (fieldIds.contractTypeField && contractTypeName) {
        result[fieldIds.contractTypeField] = contractTypeName;
    }

    return result;
};
