import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { StorageService } from '@lib/core/storage';
import { DocumentTemplateService } from '@lib/portal-lib/konstructor/document-template';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { ContractGenerateDto } from '../dto/contract-generate.dto';

export type ContractTemplateFile = {
    /** Путь к .docx внутри storage. */
    path: string;
    /** id строки шаблона в contract_templates. */
    templateId: string;
};

/** Признаки выбора шаблона договора: у генерации и у проверки возможностей они одни. */
export type ContractTemplateScope = {
    domain: string;
    providerId: number;
    contractType: CONTRACT_LTYPE;
    clientType: ClientTypeEnum;
    supplyType?: string | null;
};

/**
 * Откуда брать шаблон договора: портальный или общий шаблон из БД по типу
 * договора, поставке, типу клиента и поставщику (админка «Шаблоны
 * договоров»). Нет подходящего — `DocumentTemplateService` отвечает 404 с
 * текстом, какой шаблон завести; подмены «общим» файлом нет.
 */
@Injectable()
export class ContractTemplateSourceService {
    private readonly logger = new Logger(ContractTemplateSourceService.name);

    constructor(
        private readonly storage: StorageService,
        private readonly documentTemplateService: DocumentTemplateService,
    ) {}

    /** Шаблон для генерации договора. */
    async resolve(dto: ContractGenerateDto): Promise<ContractTemplateFile> {
        return this.resolveScope({
            domain: dto.domain,
            providerId: dto.providerId,
            contractType: dto.contractType,
            clientType: dto.clientType,
            supplyType: dto.supply?.type,
        });
    }

    /** Шаблон по признакам выбора: домен, поставщик, вид договора, клиент, поставка. */
    async resolveScope(
        scope: ContractTemplateScope,
    ): Promise<ContractTemplateFile> {
        const resolved = await this.documentTemplateService.resolveContract({
            domain: scope.domain,
            providerId: scope.providerId,
            contractType: scope.contractType,
            clientType: scope.clientType,
            supplyType: scope.supplyType,
        });
        // без шаблона resolveContract уже ответил 404 с подробностями
        if (!resolved.match) {
            throw new NotFoundException('Шаблон договора не найден');
        }
        const { candidate, reason } = resolved.match;

        if (!(await this.storage.fileExists(candidate.filePath))) {
            throw new NotFoundException(
                `Файл шаблона договора #${candidate.id} не найден в хранилище. ` +
                    'Загрузите файл заново в админке: «Шаблоны договоров».',
            );
        }

        this.logger.log(
            `Шаблон договора #${candidate.id} (домен ${scope.domain}, тип ${scope.contractType}). ${reason}`,
        );
        return { path: candidate.filePath, templateId: candidate.id };
    }
}
