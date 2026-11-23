import { Injectable } from '@nestjs/common';
import PizZip from 'pizzip';
import { StorageService } from '@lib/core/storage';
import { ContractTemplateCapabilitiesRequestDto } from '../dto/contract-template-capabilities.dto';
import { templateCapabilitiesOf } from '../lib/template-capabilities.util';
import type { ContractTemplateCapabilitiesResult } from '../type/contract-generate.type';
import { ContractTemplateSourceService } from './contract-template-source.service';

/**
 * Возможности шаблона договора: какие циклы он печатает. Шаблон выбирается
 * теми же признаками, что у генерации, поэтому ответ описывает ровно тот
 * файл, который поедет в договор. Нет шаблона — тот же ответ 404, что у
 * генерации.
 */
@Injectable()
export class ContractTemplateCapabilitiesService {
    constructor(
        private readonly storage: StorageService,
        private readonly templateSource: ContractTemplateSourceService,
    ) {}

    async getCapabilities(
        request: ContractTemplateCapabilitiesRequestDto,
    ): Promise<ContractTemplateCapabilitiesResult> {
        const template = await this.templateSource.resolveScope({
            domain: request.domain,
            providerId: request.providerId,
            contractType: request.contractType,
            clientType: request.clientType,
            supplyType: request.supplyType,
        });
        const content = await this.storage.readFile(template.path);
        return {
            templateId: template.templateId,
            ...templateCapabilitiesOf(new PizZip(content)),
        };
    }
}
