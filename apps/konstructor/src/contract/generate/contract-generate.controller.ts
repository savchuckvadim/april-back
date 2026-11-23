import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBody,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { ContractGenerateDto } from './dto/contract-generate.dto';
import { ContractGenerateResponseDto } from './dto/contract-generate-response.dto';
import {
    ContractTemplateCapabilitiesDto,
    ContractTemplateCapabilitiesRequestDto,
} from './dto/contract-template-capabilities.dto';
import { ContractTemplateCapabilitiesService } from './services/contract-template-capabilities.service';
import type {
    ContractGenerateResult,
    ContractTemplateCapabilitiesResult,
} from './type/contract-generate.type';
import { ContractGenerateUseCase } from './use-case/contract-generate.use-case';

@ApiTags('Konstructor')
@Controller('contract')
export class ContractGenerateController {
    constructor(
        private readonly contractUseCase: ContractGenerateUseCase,
        private readonly capabilitiesService: ContractTemplateCapabilitiesService,
    ) {}

    @Post('generate')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сформировать договор',
        description:
            'Собирает DOCX договора по шаблону поставщика, кладёт ссылку в ' +
            'таймлайн компании и сделки. Один договор за вызов.\n\n' +
            'Необязательное поле `complects` печатает отдельный блок спецификации ' +
            'на каждый Гарант набора (цикл `{#garants}` шаблона). Поле `variants` ' +
            '(два варианта и больше) собирает все варианты одним договором: ' +
            'у каждого варианта своя спецификация (цикл `{#specifications}`), ' +
            'стоимость договора — сумма вариантов. Запрос без этих полей и старые ' +
            'шаблоны работают как раньше.',
    })
    @ApiBody({ type: ContractGenerateDto })
    @ApiOkResponse({
        type: ContractGenerateResponseDto,
        description: 'Ссылка на документ и данные, ушедшие в шаблон.',
    })
    @ApiBadRequestResponse({
        description:
            'Варианты нельзя объединить в один договор: у них разный срок или вид поставки, ' +
            'либо шаблон договора не поддерживает несколько спецификаций (нет цикла `{#specifications}`).',
    })
    @ApiNotFoundResponse({
        description:
            'Для договора нет подходящего шаблона (его нужно завести в админке «Шаблоны договоров»).',
    })
    async generateContract(
        @Body() dto: ContractGenerateDto,
    ): Promise<ContractGenerateResult> {
        return this.contractUseCase.getContract(dto);
    }

    @Post('template-capabilities')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Какие циклы печатает шаблон договора',
        description:
            'Выбирает шаблон теми же признаками, что `POST contract/generate` ' +
            '(домен, поставщик, вид договора, тип клиента, вид поставки), и проверяет ' +
            'его текст на циклы: `{#specifications}` (несколько спецификаций, режим ' +
            '«все варианты одним договором»), `{#garants}` (блок на каждый Гарант) и ' +
            '`{#products}` (строки товаров). Фронт по ответу решает, какие режимы ' +
            'предложить менеджеру. Документ не создаётся.',
    })
    @ApiBody({ type: ContractTemplateCapabilitiesRequestDto })
    @ApiOkResponse({
        type: ContractTemplateCapabilitiesDto,
        description: 'Выбранный шаблон и циклы, которые он содержит.',
    })
    @ApiNotFoundResponse({
        description:
            'Для таких признаков нет шаблона договора: тот же ответ, что у генерации.',
    })
    async templateCapabilities(
        @Body() dto: ContractTemplateCapabilitiesRequestDto,
    ): Promise<ContractTemplateCapabilitiesResult> {
        return this.capabilitiesService.getCapabilities(dto);
    }
}
