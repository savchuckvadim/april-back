import { Injectable } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@lib/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { InitSupplyDto } from '../../init-supply/dto/init-supply.dto';
import {
    DEAL_FILE_CODES,
    dealFileFieldId,
} from '../../init-supply/services/file/init-supply-deal-file-fields.service';
import { InitSupplyFileService } from '../../init-supply/services/file/init-supply-file.service';
import { HandoverSteps } from '../lib/handover-steps';

/**
 * Коды поля сделки «Текущий отчёт о поставке». На порталах встречается и код
 * с опечаткой (`current_suply`), его же чистит init-deal.
 */
const REPORT_FIELD_CODES = ['current_supply', 'current_suply'] as const;

/** `[имя, base64]`, как файл принимает поле Битрикса. */
type FileValue = [string, string];

interface DealFile {
    /** Название для менеджера: «Отчёт о поставке». */
    title: string;
    fieldId: string;
    value: FileValue;
}

export interface ServiceDealFilesParams {
    dto: InitSupplyDto;
    bitrix: BitrixService;
    portalModel: PortalModel;
    serviceDealId: number;
    steps: HandoverSteps;
}

/**
 * Отчёт о поставке, договор и счёт в файловых полях сервисной сделки: по
 * заявке RPA их туда кладёт робот (init-deal, шаг `files`).
 *
 * Поля на портале нет: файл пропускается, документы всё равно лежат в папке
 * сделки на Диске.
 */
@Injectable()
export class ServiceDealFilesService {
    constructor(private readonly files: InitSupplyFileService) {}

    async upload(params: ServiceDealFilesParams): Promise<void> {
        const { bitrix, serviceDealId, steps } = params;
        const found = await Promise.all([
            this.report(params),
            ...DEAL_FILE_CODES.map(code => this.formFile(params, code)),
        ]);
        // по одному: пачка кодирует файлы неверно, а сделка у всех одна
        for (const file of found) {
            if (!file) continue;
            await steps.run(
                `Файл «${file.title}» не записан в сервисную сделку`,
                () =>
                    bitrix.deal.update(serviceDealId, {
                        // fileData не описан в IBXDeal: там только скаляры
                        [file.fieldId]: { fileData: file.value },
                    } as unknown as Partial<IBXDeal>),
            );
        }
    }

    private async report(
        params: ServiceDealFilesParams,
    ): Promise<DealFile | null> {
        const { dto, portalModel, steps } = params;
        const fieldId = REPORT_FIELD_CODES.map(code =>
            portalModel.getDealFieldBitrixIdByCode(code),
        ).find(Boolean);
        if (!fieldId || !dto.file) return null;
        const title = 'Отчёт о поставке';
        const value = await steps.run(`Файл «${title}» не скачан`, () =>
            this.files.downloadFileAndConvertToBase64(dto.file),
        );
        return value ? { title, fieldId, value } : null;
    }

    /** Договор или счёт: приложен в конструкторе или уже лежал в сделке. */
    private async formFile(
        params: ServiceDealFilesParams,
        code: (typeof DEAL_FILE_CODES)[number],
    ): Promise<DealFile | null> {
        const { dto, portalModel, steps } = params;
        const item = dto.supplyReport?.find(entry => entry.code === code);
        const fieldId = dealFileFieldId(code, portalModel);
        if (!item || !fieldId) return null;
        const value = await steps.run(`Файл «${item.name}» не скачан`, () =>
            this.files.resolveFormFile(item, dto),
        );
        return value ? { title: item.name, fieldId, value } : null;
    }
}
