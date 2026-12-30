import { UserInputException } from '@lib/core/filters/user-input.exception';
import { Injectable, Logger } from '@nestjs/common';
import { ContractGenerateDto } from '../dto/contract-generate.dto';
import { StorageService, StorageType } from '@lib/core/storage';
import { FileLinkService } from '@lib/core/file-link/file-link.service';
import { ConfigService } from '@nestjs/config';
import { contractFileName } from '../lib/contract-timeline.util';

import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { formatRu } from '@lib/shared/lib/date/format-ru';
import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import {
    ProviderService,
    RqEntity,
} from '@lib/portal-lib/konstructor/provider';
import {
    DocumentTotalRowService,
    IContractTotalData,
} from '../../../document-generate/product-rows/total-row.service';
import { getWithTax } from '../../../document-generate/lib/get-with-tax.util';
import {
    normalizeContractMonths,
    usesContractMonths,
} from '../../../document-generate/lib/contract-months.util';
import {
    blank,
    BLANK,
    BLANK_DATE,
    BLANK_NUMBER,
} from '../../../document-generate/bx-client-rq/bx-client-rq.service';

import {
    ContractGarantItem,
    ContractGenerateTemplateProps,
    ContractProductRow,
    ContractSpecificationData,
    ContractSpecificationScope,
} from '../type/contract-generate.type';
import { DocumentInfoblockService } from '../../../document-generate/infoblocks/infoblock.service';
import { DocumentProductRowService } from '../../../document-generate/product-rows/product-row.service';
import {
    SupplyEnrichMemo,
    SupplyPayloadEnricherService,
} from '../../../document-generate/supply/supply-payload-enricher.service';
import { ComplectDto } from '../../../document-generate/dto/complect/complect.dto';
import { ContractGarantSectionDto } from '../../../document-generate/dto/complect/contract-garant-section.dto';
import { DocumentVariantDto } from '../../../document-generate/dto/document-variant/document-variant.dto';
import { ProductRowDto } from '../../../document-generate/dto/product-row/product-row.dto';
import { RegionsDto } from '../../../document-generate/dto/region.dto';
import { ContractRqHeaderService } from './contract-rq-header.service';
import { ContractRqService } from './contract-rq.service';
import { ContractSpecificationService } from './contract-specification.service';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { ContractDto } from '@app/konstructor/dto/contract.dto';
import { SupplyDto } from '@app/konstructor/dto';
import { ContractTemplateSourceService } from './contract-template-source.service';
import { ContractGenerateResult } from '../type/contract-generate.type';
import {
    stripPhpTagDollars,
    TEMPLATE_TEXT_PARTS,
} from '../lib/template-dollar.util';
import { contractCityOf } from '../lib/contract-city.util';
import {
    assertVariantsFitOneContract,
    contractTitle,
    mergedVariantsTotal,
    multiSpecificationVariants,
} from '../lib/contract-variants.util';
import {
    buildGarants,
    garantSpecificationLines,
    garantSupplyTexts,
} from '../lib/garant-specification.util';
import type { SpecificationLine } from '../lib/specification-lines.util';
import {
    templateCapabilitiesOf,
    type ContractTemplateCapabilities,
} from '../lib/template-capabilities.util';

/**
 * Данные одного набора строк договора: верхний уровень запроса или один
 * вариант комплекта. По ним считается спецификация.
 */
type SpecificationSource = {
    /** Название варианта; у запроса без вариантов пусто */
    title: string;
    contract: ContractDto;
    complect: ComplectDto[];
    regions: RegionsDto;
    rows: ProductRowDto[];
    total: ProductRowDto;
    /** Строки спецификации набора: плоский разбор читает по ним поля договора */
    state: { items: readonly SpecificationLine[] };
    /** Разделы по Гарантам; без них спецификация печатает одного Гаранта */
    sections: ContractGarantSectionDto[] | undefined;
};

/** Итоги договора под именами меток шаблона: их считает `DocumentTotalRowService`. */
const totalKeysOf = (totals: IContractTotalData) => ({
    // общая сумма договора: у бюджетника на услугах — сумма за месяц ×
    // contractMonths, иначе цена × количество (аванс) или срок лицензии
    contract_total_sum: totals.contract_total_sum,
    contract_total_sum_string: totals.contract_total_sum_string,
    contract_total_sum_without_tax: totals.contract_total_sum_without_tax,
    contract_total_sum_without_tax_string:
        totals.contract_total_sum_without_tax_string,
    // НДС: фразы шаблона зависят от поставщика и вида договора
    with_tax: totals.with_tax,
    tax_rate: totals.tax_rate,
    tax_clause: totals.tax_clause,
    tax_note: totals.tax_note,
    tax_note_month: totals.tax_note_month,
    tax_sum: totals.tax_sum,
    tax_sum_string: totals.tax_sum_string,
    tax_sum_month: totals.tax_sum_month,
    tax_sum_month_string: totals.tax_sum_month_string,
    total_full_string: totals.total_full_string,
    // срок договора по товару прописью: количество × месяцев в единице
    // (от contractMonths не зависит, его может печатать спецификация)
    total_quantity_string: totals.total_month_quantity_string,
    // срок, за который посчитана общая сумма договора: для п. 4.5
    contract_months: totals.contract_months,
    contract_months_string: totals.contract_months_string,
    total_month_sum: totals.total_month_sum,
    total_month_sum_string: totals.total_month_sum_string,
    total_measure: totals.total_measure,
    total_prepayment_sum: totals.total_prepayment_sum,
    total_prepayment_sum_string: totals.total_prepayment_sum_string,
    total_prepayment_quantity_string: totals.total_prepayment_quantity_string,
});

/** Блоки Гарантов и признаки для условий шаблона: у спецификации и у корня одинаковые. */
const garantKeysOf = (garants: ContractGarantItem[]) => ({
    garants,
    garants_count: garants.length,
    is_multi_garant: garants.length >= 2,
});

/**
 * Тег шаблона без значения: простой плейсхолдер — прочерк под ручку («рыба»),
 * цикл или raw-xml — пусто. Без этого docxtemplater печатает «undefined».
 */
export const nullAsBlank = (part: MissingTagPart): string =>
    part.type === 'placeholder' && !part.module ? BLANK : '';

/** Тег шаблона, для которого в данных нет значения (часть, которую отдаёт docxtemplater). */
export type MissingTagPart = {
    module?: string | null;
    type?: string;
    /** Имя тега: `complect_name`, `garants` */
    value?: string;
};

@Injectable()
export class ContractGenerateService {
    private readonly logger = new Logger(ContractGenerateService.name);
    private readonly baseUrl: string;
    private currentYear: string;

    constructor(
        private readonly storage: StorageService,
        private readonly fileLinkService: FileLinkService,
        private readonly configService: ConfigService,
        private readonly providerService: ProviderService,

        private readonly documentInfoblockService: DocumentInfoblockService,

        private readonly documentProductRowService: DocumentProductRowService,
        private readonly supplyEnricher: SupplyPayloadEnricherService,
        private readonly headerService: ContractRqHeaderService,
        private readonly rqService: ContractRqService,
        private readonly specificationService: ContractSpecificationService,
        private readonly templateSource: ContractTemplateSourceService,
        private readonly totalRowService: DocumentTotalRowService,
    ) {
        dayjs.extend(localizedFormat);
        this.currentYear = dayjs().format('YYYY');

        this.baseUrl = this.configService.get('APP_URL') as string;
    }

    async generateContract(
        input: ContractGenerateDto,
    ): Promise<ContractGenerateResult> {
        return (await this.generateContractFile(input)).result;
    }

    /** Договор и путь к DOCX на сервере: файл дальше уходит на Диск Битрикса. */
    async generateContractFile(
        input: ContractGenerateDto,
    ): Promise<{ result: ContractGenerateResult; absolutePath: string }> {
        // Один договор — один вид договора, срок и вид поставки: расхождение
        // вариантов отсекается до чтения справочников и шаблона
        const variants = multiSpecificationVariants(input.variants);
        if (variants) assertVariantsFitOneContract(variants, input);

        // Тексты поставки (договор услуг/лицензионный/абонентский) — с бэка по
        // code; готовые тексты легаси-payload остаются как есть. Одна память на
        // запрос: одинаковая поставка читается из справочника один раз.
        const memo: SupplyEnrichMemo = new Map();
        const dto: ContractGenerateDto = {
            ...input,
            rows: await this.supplyEnricher.enrichRows(input.rows, memo),
            total: await this.supplyEnricher.enrichRow(input.total, memo),
            ...(variants
                ? { variants: await this.enrichVariants(variants, memo) }
                : {}),
        };
        const provider = await this.providerService.findById(dto.providerId);
        if (!provider) {
            throw new Error('Provider not found');
        }

        const resultPath = this.getDocumentPath(dto.domain, dto.userId);
        const { doc, capabilities } = await this.loadTemplate(dto);
        if (variants && !capabilities.supportsSpecifications) {
            throw new UserInputException(
                `Нельзя собрать один договор по вариантам комплекта (${variants.length}): шаблон договора не поддерживает несколько спецификаций, в нём нет цикла {#specifications}. Загрузите в админке «Шаблоны договоров» шаблон с циклом спецификаций или соберите отдельный договор на каждый вариант.`,
            );
        }

        const documentName = await this.getDocumentName(
            contractTitle(dto.total, variants),
            dto.contractNumber,
            resultPath,
        );

        const data = this.prepareDocumentData(dto, provider);

        const { rootLink, absolutePath } = await this.saveDoc(
            doc,
            dto,
            documentName,
            resultPath,
            data,
        );

        const link = `${this.baseUrl}${rootLink}`;

        return {
            absolutePath,
            result: {
                link,
                // `file` и `document` — та же ссылка под именами, которые ждёт
                // фронт (он типизирует ответ как {link, file, document}) и под
                // которыми её читает init-supply. Отдельного base64-роута, как в
                // Laravel, на несте нет — ровно как в отчёте о поставке.
                file: link,
                document: link,
                data,
                documentName,
                provider,
                bitrixLink: null,
                savedToDisk: false,
            },
        };
    }

    /**
     * Шаблон документа.
     *
     * Путь к файлу выбирает `ContractTemplateSourceService` — там же и
     * единственная проверка фиче-флага. Чтение файла асинхронное
     * (`StorageService.readFile`): синхронный `fs.readFileSync` блокировал
     * event loop на каждой генерации.
     */
    protected async loadTemplate(dto: ContractGenerateDto): Promise<{
        doc: Docxtemplater;
        capabilities: ContractTemplateCapabilities;
    }> {
        const template = await this.templateSource.resolve(dto);
        const content = await this.storage.readFile(template.path);
        const zip = new PizZip(content);
        // поля ${name} из Laravel-шаблонов: без этого $ остаётся в договоре
        for (const part of zip.file(TEMPLATE_TEXT_PARTS)) {
            zip.file(part.name, stripPhpTagDollars(part.asText()));
        }
        return {
            doc: this.createDocx(zip),
            capabilities: templateCapabilitiesOf(zip),
        };
    }

    /** Шаблонизатор документа. */
    protected createDocx(zip: PizZip): Docxtemplater {
        return new Docxtemplater(zip, {
            paragraphLoop: true,
            linebreaks: true,
            nullGetter: (part: MissingTagPart) => this.onMissingTag(part),
        });
    }

    /**
     * Тег без значения в данных: что печатать вместо него. Наследник (dev-скрипт
     * `contract:sample`) подсматривает такие теги, печать оставляет прежней.
     */
    protected onMissingTag(part: MissingTagPart): string {
        return nullAsBlank(part);
    }

    /** Поставки вариантов — теми же текстами с бэка, что у верхнего уровня. */
    private async enrichVariants(
        variants: DocumentVariantDto[],
        memo: SupplyEnrichMemo,
    ): Promise<DocumentVariantDto[]> {
        const result: DocumentVariantDto[] = [];
        for (const variant of variants) {
            result.push(await this.supplyEnricher.enrichPayload(variant, memo));
        }
        return result;
    }

    private async saveDoc(
        doc: Docxtemplater,
        dto: ContractGenerateDto,
        documentName: string,
        resultPath: string,
        data: ContractGenerateTemplateProps,
    ) {
        try {
            doc.render(data);
        } catch (error) {
            throw new Error(`Docx render error: ${error}`);
        }

        const buf = doc.toBuffer();
        const absolutePath = await this.storage.saveFile(
            buf,
            documentName,
            StorageType.PUBLIC,
            resultPath,
        );
        const rootLink = await this.fileLinkService.createPublicLink(
            dto.domain,
            dto.userId,
            'konstructor',
            'contract',
            this.currentYear,
            `${documentName}`,
        );
        return { rootLink, absolutePath };
    }
    private getDocumentPath(domain: string, userId: string | number) {
        return `konstructor/contract/${this.currentYear}/${domain}/${userId}`;
    }
    private async getDocumentName(
        name: string,
        number: string | undefined,
        resultPath: string,
    ) {
        const { documentCount } = await this.getDocumentCount(resultPath);
        return contractFileName(name, number, documentCount);
    }

    /**
     * Бюджетник на договоре услуг без `contractMonths`: сумма договора
     * считается как раньше (цена × количество). Фронт обязан присылать
     * месяцы, поэтому отсутствие поля попадает в лог.
     */
    private logMissingContractMonths(dto: ContractGenerateDto): void {
        if (!usesContractMonths(dto.clientType, dto.contractType)) return;
        if (normalizeContractMonths(dto.contractMonths) !== null) return;
        this.logger.warn(
            `Договор ${dto.domain}, сделка ${dto.dealId}: бюджетник, договор услуг, но contractMonths не пришёл (${String(dto.contractMonths)}). ` +
                'Общая сумма договора посчитана по-старому: цена × количество товара.',
        );
    }

    private formatDocumentDate(date: string): string {
        const formattedDate = formatRu(dayjs(date), 'D MMMM YYYY [г.]');
        return formattedDate;
    }

    private async getDocumentCount(
        resultPath: string,
    ): Promise<{ documentCount: number }> {
        const filesCount = await this.storage.countFilesInDirectory(
            StorageType.PUBLIC,
            resultPath,
        );
        const documentCount = filesCount + 1;
        return { documentCount };
    }

    /**
     * Данные рендера. Договор без вариантов даёт одну спецификацию, и её поля
     * лежат в корне под прежними именами. Режим «все варианты одним договором»
     * (два варианта и больше) даёт по спецификации на вариант, а общие итоги
     * и строки товаров корня считаются по сумме вариантов.
     */
    private prepareDocumentData(
        dto: ContractGenerateDto,
        provider: RqEntity,
    ): ContractGenerateTemplateProps {
        this.logMissingContractMonths(dto);

        // пустые номер и даты — короткие места под ручку
        const contractStart =
            (dto.contractStart && this.formatDocumentDate(dto.contractStart)) ||
            BLANK_DATE;
        const contractEnd =
            (dto.contractEnd && this.formatDocumentDate(dto.contractEnd)) ||
            BLANK_DATE;
        const contractNumber = dto.contractNumber?.trim() || BLANK_NUMBER;
        const contractCreateDate =
            (dto.contractCreateDate &&
                this.formatDocumentDate(dto.contractCreateDate)) ||
            BLANK_DATE;

        const headerText = this.headerService.getContractHeaderText(
            dto.contractType,
            dto.clientType,
            dto.bxrq,
            provider,
        );
        const rqs = this.rqService.getRqs(
            provider,
            dto.bxrq,
            dto.clientType,
            dto.contractType,
        );

        const variants = multiSpecificationVariants(dto.variants);
        const sources = variants
            ? variants.map(variant => this.variantSource(dto, variant))
            : [this.topSource(dto)];
        const scopes = sources.map((source, index) =>
            this.buildScope(dto, provider, source, index + 1),
        );
        const specifications = scopes.map((scope, index) =>
            this.buildSpecification(dto, sources[index], scope, index + 1),
        );
        const rootScope = variants
            ? this.mergeScopes(dto, provider, variants, scopes)
            : scopes[0];
        const garants = specifications.flatMap(
            (specification): ContractGarantItem[] => specification.garants,
        );

        return {
            ...rqs,
            // реквизиты столбиком, как в Laravel: массив docxtemplater печатает через запятую
            we_rq: rqs.we_rq.join('\n'),
            client_rq: rqs.client_rq.join('\n'),
            contract_number: contractNumber,
            contract_date: contractCreateDate,
            header: headerText,
            contract_start: contractStart,
            contract_end: contractEnd,
            // поля набора строк: у договора без вариантов — его единственной
            // спецификации, у вариантов — первого варианта с общими итогами
            ...rootScope,
            contract_city: blank(contractCityOf(provider.registredAdress)),
            contract_pay_date:
                (dto.firstPayDate &&
                    this.formatDocumentDate(dto.firstPayDate)) ||
                BLANK_DATE,
            // ответственный за справочник и email интернет-версии — поля сделки
            client_assigned_fio: blank(dto.garantClientAssignedName, BLANK),
            garant_client_email: blank(dto.garantClientEmail, BLANK),
            specifications,
            specifications_count: specifications.length,
            is_multi_specification: specifications.length >= 2,
            // Гаранты всех спецификаций подряд: шаблон с одним циклом
            // {#garants} без {#specifications} печатается и на запросе без вариантов
            ...garantKeysOf(garants),
        } as ContractGenerateTemplateProps;
    }

    /** Верхний уровень запроса как единственная спецификация договора. */
    private topSource(dto: ContractGenerateDto): SpecificationSource {
        return {
            title: '',
            contract: dto.contract,
            complect: dto.complect,
            regions: dto.regions,
            rows: dto.rows,
            total: dto.total,
            state: dto.contractSpecificationState,
            sections: dto.complects,
        };
    }

    /**
     * Вариант комплекта как спецификация договора. Нет спецификации варианта —
     * поля берутся из его наполнения, так же, как блок Гаранта. Нет регионов
     * варианта — регионы верхнего уровня запроса.
     */
    private variantSource(
        dto: ContractGenerateDto,
        variant: DocumentVariantDto,
    ): SpecificationSource {
        return {
            title: variant.title,
            contract: variant.contract,
            complect: variant.complect,
            regions: variant.regions ?? dto.regions,
            rows: variant.rows,
            total: variant.total,
            state:
                variant.contractSpecificationState ??
                this.derivedState(dto, variant),
            sections: variant.complects,
        };
    }

    /** Спецификация варианта без своей формы: строки из его наполнения. */
    private derivedState(
        dto: ContractGenerateDto,
        variant: DocumentVariantDto,
    ): { items: SpecificationLine[] } {
        const supply = variant.total.currentSupply ?? variant.supply;
        return {
            items: garantSpecificationLines({
                domain: dto.domain,
                complect: variant.complect,
                names: variant.complects?.length
                    ? variant.complects.map(section => section.title)
                    : [variant.total.name],
                rows: variant.rows,
                supply: supply
                    ? garantSupplyTexts(supply, dto.contractType)
                    : null,
            }),
        };
    }

    /**
     * Поля одного набора строк: плоская спецификация, строка главного товара,
     * строки товаров и итоги. Порядок обращений к сервисам расчёта тот же, что
     * был у договора без вариантов.
     */
    private buildScope(
        dto: ContractGenerateDto,
        provider: RqEntity,
        source: SpecificationSource,
        specificationNumber: number,
    ): ContractSpecificationScope {
        const contractData = this.getContractData(source.contract);
        const withTax = getWithTax(provider, dto.contractType);
        // итоги и строка товара — по главной строке (total), как в легаси PHP
        const totals = this.contractTotals(dto, provider, source.total);
        const [mainProduct] = this.documentProductRowService.getProducts(
            [source.total],
            contractData.contractProductName,
            dto.contractType !== CONTRACT_LTYPE.SERVICE,
            source.contract.prepayment,
            dto.clientType,
            withTax,
        );
        const products: ContractProductRow[] = this.documentProductRowService
            .getProducts(
                source.rows,
                contractData.contractProductName,
                dto.contractType !== CONTRACT_LTYPE.SERVICE,
                source.contract.prepayment,
                dto.clientType,
                withTax,
            )
            .map(product => ({
                ...product,
                specification_number: specificationNumber,
            }));
        const specificationData = this.specificationService.getSpecification(
            dto.domain,
            source.state,
        );
        const { infoblocksLeft, infoblocksRight } =
            this.documentInfoblockService.getInfoblocks(
                source.complect,
                source.regions,
            );

        return {
            complect_name: specificationData.complect_name,
            specification_pk: specificationData.specification_pk,
            specification_pk_comment:
                specificationData.specification_pk_comment,
            specification_dway: specificationData.specification_dway,
            specification_dway_comment:
                specificationData.specification_dway_comment,
            specification_email_comment:
                specificationData.specification_email_comment,
            specification_complect_name: specificationData.complect_name,
            specification_complect_name_comment: source.total.name,
            infoblocksLeft: infoblocksLeft,
            infoblocksRight: infoblocksRight,
            supply_contract: specificationData.supply_contract,
            supply_comment_1: specificationData.supply_comment_1,
            logins_quantity: specificationData.logins_quantity,
            // поля эталонов договора (Laravel getSpecificationCDatareate)
            infoblocks: specificationData.infoblocks,
            legal_techs: specificationData.legal_techs,
            specification_services: specificationData.specification_services,
            specification_pk_comment1:
                specificationData.specification_pk_comment1,
            specification_distributive:
                specificationData.specification_distributive,
            specification_distributive_comment:
                specificationData.specification_distributive_comment,
            lic_long: specificationData.lic_long,
            // email интернет-версии: поле сделки, нет — прочерк под ручку
            contract_internet_email: blank(
                dto.garantClientEmail,
                specificationData.contract_internet_email,
            ),
            ...totalKeysOf(totals),
            // строка товара главной строки — шаблон печатает её вне цикла
            productNumber: mainProduct
                ? String(mainProduct.productNumber)
                : '1',
            productName:
                mainProduct?.productName ?? contractData.contractProductName,
            productQuantity: mainProduct
                ? String(mainProduct.productQuantity)
                : BLANK,
            productMeasure: mainProduct?.productMeasure ?? BLANK,
            productPrice: mainProduct?.productPrice ?? BLANK,
            productSum: mainProduct?.productSum ?? BLANK,
            products,
            // количество товара, как в строке: речь о месяцах — строки не складываются
            total_quantity: mainProduct
                ? String(mainProduct.productQuantity)
                : BLANK,
        };
    }

    /** Итоги договора по одной строке «Итого»: своей у спецификации или общей у вариантов. */
    private contractTotals(
        dto: ContractGenerateDto,
        provider: RqEntity,
        total: ProductRowDto,
    ): IContractTotalData {
        return this.totalRowService.getContractData(
            total,
            dto.clientType,
            getWithTax(provider, dto.contractType),
            {
                contractType: dto.contractType,
                contractMonths: dto.contractMonths,
            },
        );
    }

    /** Спецификация договора: поля набора, номер, название варианта и блоки по Гарантам. */
    private buildSpecification(
        dto: ContractGenerateDto,
        source: SpecificationSource,
        scope: ContractSpecificationScope,
        specificationNumber: number,
    ): ContractSpecificationData {
        const garants = buildGarants({
            domain: dto.domain,
            contractType: dto.contractType,
            sections: source.sections,
            rows: source.rows,
            flat: scope,
        }).map(garant => ({
            ...garant,
            specification_number: specificationNumber,
        }));
        return {
            ...scope,
            specification_number: specificationNumber,
            specification_title: source.title,
            ...garantKeysOf(garants),
        };
    }

    /**
     * Поля корня при нескольких вариантах: тексты и строка главного товара —
     * первого варианта, общие итоги договора — по сумме вариантов, строки
     * товаров — всех вариантов подряд (у каждой есть номер спецификации).
     */
    private mergeScopes(
        dto: ContractGenerateDto,
        provider: RqEntity,
        variants: DocumentVariantDto[],
        scopes: ContractSpecificationScope[],
    ): ContractSpecificationScope {
        const totals = this.contractTotals(
            dto,
            provider,
            mergedVariantsTotal(variants),
        );
        return {
            ...scopes[0],
            ...totalKeysOf(totals),
            products: scopes.flatMap(scope => scope.products),
        };
    }

    // private getRecipientData(recipient: any) {
    //     return {
    //         recipientName: recipient.recipient,
    //         recipientNameCase: recipient.recipientCase,
    //         positionCase: recipient.positionCase,
    //         recipientCompanyName: recipient.companyName,
    //         recipientCompanyAdress: recipient.companyAdress,
    //         recipientInn: recipient.inn,
    //     };
    // }

    private getContractData(contract: ContractDto) {
        const generalContract = contract.contract;
        return {
            contractName: generalContract.name,
            contractCode: contract.code,
            contractNumber: contract.number,
            contractPrepayment: contract.prepayment,
            contractDiscount: contract.discount,
            // формулировка товара спецификации (Laravel: $generalContractModel->productName),
            // «Неисключительная лицензия на …»; без неё — имя договора
            contractProductName:
                generalContract.productName || generalContract.name,
        };
    }

    private getSupplyData(supply: SupplyDto) {
        return {
            supplyName: supply.name,
            supplyType: supply.type,
            supplyQuantity: supply.contractPropSuppliesQuantity,
            supplyComment: supply.contractPropComment,
            supplyEmail: supply.contractPropEmail,
        };
    }

    // private getTotalData(total: any) {
    //     const price = total.price;
    //     return {
    //         totalProductName: total.name,
    //         totalSupplyName: total.currentSupply.name,
    //         totalSupplyFullName: total.currentSupply.quantityForKp,
    //         totalSumMonth: Number((price.month / total.product.contractCoefficient).toFixed(2)),
    //         totalSum: Number((price.sum / total.product.contractCoefficient).toFixed(2)),
    //         totalQuantity: Number((price.quantity * total.product.contractCoefficient).toFixed(2)),
    //         totalMeasure: 'мес.',
    //     };
    // }

    // private getContractPeriod(contractStart: string, contractEnd: string) {
    //     const contractStartFormatted = contractStart ? dayjs(contractStart).format('D MMMM YYYY [г.]') : '___________________________________';
    //     const contractEndFormatted = contractEnd ? dayjs(contractEnd).format('D MMMM YYYY [г.]') : '___________________________________';
    //     return `c ${contractStartFormatted} по ${contractEndFormatted}`;
    // }
}
