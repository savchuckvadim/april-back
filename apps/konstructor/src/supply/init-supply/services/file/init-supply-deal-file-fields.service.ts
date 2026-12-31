import { Injectable } from '@nestjs/common';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { InitSupplyDto } from '../../dto/init-supply.dto';
import { SupplyReportCodeEnum } from '../../dto/supply-fields/supply-fields.dto';

/** Если в pbx поле сделки не заведено — имена из легаси-версии на питоне. */
const DEAL_FILE_FIELD_FALLBACK: Record<string, string> = {
    [SupplyReportCodeEnum.current_contract]: 'UF_CRM_CURRENT_CONTRACT',
    [SupplyReportCodeEnum.current_invoice]: 'UF_CRM_CURRENT_INVOICE',
};

/** Файлы формы, которые живут в полях сделки: договор и счёт. */
export const DEAL_FILE_CODES = [
    SupplyReportCodeEnum.current_contract,
    SupplyReportCodeEnum.current_invoice,
] as const;

/** Имя поля сделки под файл формы; поля нет ни в pbx, ни в легаси — пусто. */
export const dealFileFieldId = (
    code: string,
    portalModel: PortalModel,
): string =>
    portalModel.getDealFieldBitrixIdByCode(code) ||
    DEAL_FILE_FIELD_FALLBACK[code] ||
    '';

export type DealFileFields = Record<string, { fileData: [string, string] }>;

/**
 * Поля СДЕЛКИ с файлами договора и счёта.
 *
 * Пишем только то, что менеджер приложил в конструкторе (`dto.files`): файл,
 * пришедший как `downloadUrl`, уже лежит в этой сделке — его достаточно
 * скопировать в RPA (см. InitSupplyRpaSupplyReportFieldsService). Приложенный
 * файл конструктор пишет в сделку сам и помечает `isStored`: повторная запись
 * сменила бы id файла, а по нему конструктор помнит имя.
 *
 * «Следующий период» сервисного отдела (`dto.serviceSmartId`) сделку не
 * трогает: в её полях лежат договор и счёт действующего периода.
 */
@Injectable()
export class InitSupplyDealFileFieldsService {
    public get(dto: InitSupplyDto, portalModel: PortalModel): DealFileFields {
        const result: DealFileFields = {};
        if (dto.serviceSmartId || !dto.files?.length) {
            return result;
        }

        for (const code of DEAL_FILE_CODES) {
            const uploaded = dto.files.find(file => file.code === code);
            if (!uploaded?.base64 || uploaded.isStored) {
                continue;
            }

            const dealFieldBitrixId = dealFileFieldId(code, portalModel);
            if (!dealFieldBitrixId) {
                continue;
            }

            result[dealFieldBitrixId] = {
                fileData: [uploaded.filename, uploaded.base64],
            };
        }

        return result;
    }
}
