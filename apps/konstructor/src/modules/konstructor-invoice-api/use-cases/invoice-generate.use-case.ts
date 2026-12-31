import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    ProviderService,
    type ProviderEntityWithRq,
} from '@lib/portal-lib/konstructor/provider';
import { SupplyPayloadEnricherService } from '@app/konstructor/document-generate/supply/supply-payload-enricher.service';
import { ComplectVariantOfferStageService } from '@app/konstructor/modules/complect-variant-lifecycle/services/complect-variant-offer-stage.service';
import { InvoiceIssuedPublisherService } from '@app/konstructor/modules/invoice-issue';
import type { InvoiceJournalContext } from '@app/konstructor/modules/invoice-number-guard';
import {
    KonstructorInvoiceService,
    type InvoiceProviderRefs,
    type IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import type { IPreparedDocument } from '@app/konstructor/offer-word/interface/document.interface';
import { getErrorReason } from '@app/konstructor/offer-word/lib/invoice-not-built.util';
import { withInvoiceNumber } from '@app/konstructor/offer-word/lib/with-invoice-number.util';
import type { InvoiceBuildRequest } from '@app/konstructor/offer-word/types/invoice-build-request.type';
import {
    INVOICE_GENERATE_FORMAT,
    type KonstructorInvoiceGenerateDto,
    type KonstructorInvoiceGenerateResponseDto,
} from '../dto/invoice-generate.dto';
import { cancelPreviousInvoices } from '../lib/cancel-previous-invoices';
import { invoiceSalesSources } from '../lib/invoice-sales-sources';
import { toGeneratedItems } from '../lib/journal-rows';
import { positiveUserId } from '../lib/positive-user-id';
import { toInvoiceBuildRequest } from '../lib/to-invoice-build-request';
import { InvoiceDealSaveService } from '../services/invoice-deal-save.service';
import {
    InvoiceGenerateBuildService,
    type InvoiceNumbering,
} from '../services/invoice-generate-build.service';
import { InvoiceOperationService } from '../services/invoice-operation.service';

const NO_AUTHOR = 'Не определён пользователь: войдите в портал заново';
const IN_PROGRESS = 'Счёт уже формируется';
const PROVIDER_NOT_FOUND = 'Поставщик не найден на портале';

/**
 * Что известно о запросе, пока он идёт: читается один раз и передаётся
 * дальше, чтобы одни и те же настройки и справочники не запрашивались
 * заново на каждом шаге.
 */
interface IssueContext {
    /** Портал по домену; null: в базе портала нет. */
    readonly portalId: number | null;
    /** Журнал и реквизиты поставщика (для сторожа номера и записи журнала). */
    readonly journal: InvoiceJournalContext;
    /** Вариант комплекта, проверенный на принадлежность сделке; иначе null. */
    readonly variantSmartId: number | null;
    /** Предупреждения, найденные при подготовке контекста. */
    readonly warnings: string[];
}

/** Итог шага после записи в сделку: его предупреждения и, у журнала, строки. */
interface StepResult {
    readonly warnings: string[];
    readonly rows?: IssuedInvoice[];
}

/**
 * Ручка «только счёт»: счёт без КП. Порядок: идемпотентность по
 * `operationId`, проверки (поставщик, шаблон, вариант), номер, сборка, Диск и
 * таймлайн сделки, затем независимые шаги параллельно: запись номера в поле
 * сделки, поток продаж, журнал с аннулированием прежних счетов, стадия
 * варианта.
 *
 * Сбой после записи в сделку счёт не отменяет: причина уходит в `warnings`.
 * Счёт не собран: 400, в сделку ничего не пишется.
 */
@Injectable()
export class KonstructorInvoiceGenerateUseCase {
    private readonly logger = new Logger(
        KonstructorInvoiceGenerateUseCase.name,
    );

    constructor(
        private readonly supplyEnricher: SupplyPayloadEnricherService,
        private readonly builder: InvoiceGenerateBuildService,
        private readonly dealSave: InvoiceDealSaveService,
        private readonly publisher: InvoiceIssuedPublisherService,
        private readonly journal: KonstructorInvoiceService,
        private readonly variantStage: ComplectVariantOfferStageService,
        private readonly providers: ProviderService,
        private readonly operations: InvoiceOperationService,
    ) {}

    /**
     * @param actorUserId автор: только из сессии портала, тело запроса его не
     *   задаёт (`requesterUserId` нужен guard'у для сверки).
     */
    async execute(
        dto: KonstructorInvoiceGenerateDto,
        actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceGenerateResponseDto> {
        const userId = positiveUserId(actorUserId);
        if (!userId) throw new UserInputException(NO_AUTHOR);
        const missingSet = (dto.alternativeIndexes ?? []).find(
            index => index >= (dto.sets.alternative ?? []).length,
        );
        if (missingSet !== undefined) {
            throw new UserInputException(
                `Набор для сравнения № ${missingSet + 1} не найден в запросе`,
            );
        }

        const key = {
            domain: dto.domain,
            dealId: dto.dealId,
            operationId: dto.operationId,
        };
        const start = await this.operations.begin(key);
        if (start.state === 'done') {
            this.logger.log(
                `${dto.domain}: повтор операции ${dto.operationId}, отдан сохранённый ответ`,
            );
            return start.response;
        }
        if (start.state === 'in-progress') {
            throw new ConflictException(IN_PROGRESS);
        }
        try {
            const response = await this.issue(dto, userId);
            await this.operations.complete(key, response);
            return response;
        } catch (error) {
            await this.operations.release(key);
            throw error;
        }
    }

    private async issue(
        dto: KonstructorInvoiceGenerateDto,
        userId: number,
    ): Promise<KonstructorInvoiceGenerateResponseDto> {
        const startedAt = Date.now();
        const format = dto.format ?? INVOICE_GENERATE_FORMAT.pdf;
        const context = await this.readContext(dto);
        const warnings = [...context.warnings];

        const request = await this.prepareRequest(dto, userId, context);
        const { template, planned } = await this.builder.prepare(
            request,
            format,
            context.portalId,
        );

        // один номер: один состав; пустой берётся у нумератора (до сборки)
        const numbering = await this.builder.decideNumber(
            dto.dealId,
            request,
            planned,
            context.journal,
        );
        if (numbering.warning) warnings.push(numbering.warning);
        const prepared = numbering.renumbered
            ? withInvoiceNumber(request, numbering.number)
            : request;
        if (!prepared.invoice?.invoiceNumber?.trim() && planned.length) {
            warnings.push('Счёт выдан без номера');
        }

        const documents = await this.builder.build(prepared, {
            format,
            withStamps: dto.withStamps === true,
            template,
        });
        const saved = await this.dealSave.save(
            {
                domain: dto.domain,
                companyId: dto.companyId,
                dealId: dto.dealId,
                userId,
            },
            documents,
        );
        warnings.push(...saved.warnings);

        let rows: IssuedInvoice[] = [];
        if (saved.attached) {
            const steps = await Promise.allSettled([
                this.writeDealNumber(dto, numbering),
                this.publishSalesFlow(dto, userId, prepared, documents),
                this.journalAndCancel(dto, userId, context, documents, saved),
                this.markStage(dto, context),
            ]);
            for (const step of steps) {
                if (step.status === 'fulfilled') {
                    warnings.push(...step.value.warnings);
                    rows = step.value.rows ?? rows;
                } else {
                    warnings.push(
                        `Шаг после выдачи не выполнен: ${getErrorReason(step.reason)}`,
                    );
                }
            }
        } else if (dto.cancelInvoiceIds?.length) {
            warnings.push(
                'Прежние счета не аннулированы: новый счёт не записан в сделку',
            );
        }

        const durationMs = Date.now() - startedAt;
        this.logger.log(
            `${dto.domain}: счёт ${format} по сделке ${dto.dealId}: ${documents.length} шт., журнал ${rows.length}, предупреждений ${warnings.length}, ${durationMs} мс`,
        );
        return {
            invoiceNumber: prepared.invoice?.invoiceNumber ?? null,
            savedToDeal: saved.savedToDeal,
            warnings,
            invoices: toGeneratedItems(
                documents.map((document, index) => ({
                    document,
                    bitrixLink: saved.bitrixLinks[index] ?? null,
                    fallbackNumber: prepared.invoice?.invoiceNumber ?? '',
                })),
                rows,
            ),
            durationMs,
        };
    }

    /**
     * Портал, журнал, поставщик и вариант: читаются параллельно один раз.
     * Поставщик обязан быть поставщиком портала, иначе 400.
     */
    private async readContext(
        dto: KonstructorInvoiceGenerateDto,
    ): Promise<IssueContext> {
        const [providers, portalId, enabled, variantOwned] = await Promise.all([
            this.providers.findByDomain(dto.domain).catch(() => null),
            this.journal.findPortalId(dto.domain),
            this.journal.isEnabled(dto.domain),
            dto.variantSmartId
                ? this.variantStage.belongsToDeal(
                      dto.domain,
                      dto.dealId,
                      dto.variantSmartId,
                  )
                : Promise.resolve(false),
        ]);
        const provider = providers?.find(
            item => Number(item.id) === dto.providerId,
        );
        if (!provider) throw new UserInputException(PROVIDER_NOT_FOUND);

        const warnings: string[] = [];
        if (dto.variantSmartId && !variantOwned) {
            warnings.push(
                'Вариант комплекта не относится к этой сделке или не найден: он не использован',
            );
        }
        return {
            portalId,
            journal: {
                enabled,
                refs: this.refsOf(portalId, provider),
            },
            variantSmartId: variantOwned ? (dto.variantSmartId ?? null) : null,
            warnings,
        };
    }

    private refsOf(
        portalId: number | null,
        provider: ProviderEntityWithRq,
    ): InvoiceProviderRefs | null {
        return portalId ? this.journal.refsOf(portalId, provider.rq) : null;
    }

    /** Подписи поставок с бэка по code, как у КП, затем узкий запрос счёта. */
    private async prepareRequest(
        dto: KonstructorInvoiceGenerateDto,
        userId: number,
        context: IssueContext,
    ): Promise<InvoiceBuildRequest> {
        const { supply, sets } = await this.supplyEnricher.enrichPayload({
            supply: dto.supply,
            sets: dto.sets,
        });
        return toInvoiceBuildRequest(
            { ...dto, supply, sets },
            userId,
            context.variantSmartId,
        );
    }

    /**
     * Номер, который сменили или взяли у нумератора, пишем в поле сделки. У
     * следующего периода отдела сервиса там номер действующего комплекта.
     */
    private async writeDealNumber(
        dto: KonstructorInvoiceGenerateDto,
        numbering: InvoiceNumbering,
    ): Promise<StepResult> {
        if (!numbering.renumbered || dto.isNextPeriod) return { warnings: [] };
        const result = await this.builder.writeDealNumber(
            dto.domain,
            dto.dealId,
            numbering.number,
        );
        return {
            warnings: result.written
                ? []
                : [
                      `Номер № ${numbering.number} не записан в поле сделки: ${result.reason}`,
                  ],
        };
    }

    /**
     * Счёт в поток продаж: только по `salesFlow`, вид документа «счёт»,
     * номер события равен `operationId` (event-sales узнаёт повтор). Состав
     * берётся из подготовленного запроса и только по собранным счетам.
     */
    private async publishSalesFlow(
        dto: KonstructorInvoiceGenerateDto,
        userId: number,
        prepared: InvoiceBuildRequest,
        documents: readonly IPreparedDocument[],
    ): Promise<StepResult> {
        try {
            await this.publisher.publishSalesFlow(
                {
                    salesFlow: dto.salesFlow,
                    eventId: dto.operationId,
                    domain: dto.domain,
                    userId,
                    companyId: dto.companyId,
                    dealId: dto.dealId,
                    presentation: dto.presentation,
                    sources: invoiceSalesSources(prepared, documents),
                },
                { withOffer: false, withInvoice: true },
            );
            return { warnings: [] };
        } catch (error) {
            this.logger.warn(
                `${dto.domain}: счёт не передан в поток продаж: ${getErrorReason(error)}`,
            );
            return { warnings: ['Счёт не передан в поток продаж'] };
        }
    }

    /** Стадия «Счёт» варианту, проверенному на принадлежность сделке. */
    private async markStage(
        dto: KonstructorInvoiceGenerateDto,
        context: IssueContext,
    ): Promise<StepResult> {
        if (!context.variantSmartId) return { warnings: [] };
        await this.variantStage.markInvoice(dto.domain, [
            { variantSmartId: context.variantSmartId },
        ]);
        return { warnings: [] };
    }

    /**
     * Журнал, затем аннулирование прежних счетов: цепочка, потому что
     * аннулировать можно, только когда новый счёт записан в журнал целиком.
     */
    private async journalAndCancel(
        dto: KonstructorInvoiceGenerateDto,
        userId: number,
        context: IssueContext,
        documents: readonly IPreparedDocument[],
        saved: { links: string[]; diskFileIds: Array<number | null> },
    ): Promise<StepResult> {
        const warnings: string[] = [];
        const rows = await this.writeJournal(
            dto,
            userId,
            context,
            documents,
            saved,
            warnings,
        );
        if (dto.cancelInvoiceIds?.length) {
            await this.cancelPrevious(
                dto,
                userId,
                context,
                documents,
                rows,
                warnings,
            );
        }
        return { warnings, rows };
    }

    /**
     * Строки журнала записываются сразу: в ответе нужны их id, поэтому
     * событие приложения здесь не подходит. Журнал выключен: пусто, счёт выдан как обычно. Включён, но
     * строки нет: предупреждение с причиной (нет номера, нет реквизитов
     * поставщика, сбой записи).
     */
    private async writeJournal(
        dto: KonstructorInvoiceGenerateDto,
        userId: number,
        context: IssueContext,
        documents: readonly IPreparedDocument[],
        saved: { links: string[]; diskFileIds: Array<number | null> },
        warnings: string[],
    ): Promise<IssuedInvoice[]> {
        if (!context.journal.enabled) return [];
        const numbered = documents.filter(document =>
            document.invoice?.number.trim(),
        );
        if (numbered.length < documents.length) {
            warnings.push(
                'Счёт без номера не записан в журнал: оплата опознаёт счёт по номеру',
            );
        }
        const { refs } = context.journal;
        if (!refs) {
            warnings.push(
                'Счета не записаны в журнал: не найдены реквизиты поставщика',
            );
            return [];
        }
        if (!numbered.length) return [];
        try {
            const event = this.publisher.buildEvent(
                {
                    domain: dto.domain,
                    dealId: dto.dealId,
                    userId,
                    // чьё имя в счёте (ответственный сделки): менеджер для 1С
                    managerUserId: dto.managerUserId,
                    providerId: dto.providerId,
                    variants: context.variantSmartId
                        ? [{ variantSmartId: context.variantSmartId }]
                        : [],
                },
                documents,
                saved,
            );
            const rows = event
                ? await this.journal.registerIssuedWithRefs(event, refs)
                : [];
            if (rows.length < numbered.length) {
                warnings.push(
                    'Часть счетов не записана в журнал счетов: сбой записи',
                );
            }
            return rows;
        } catch (error) {
            this.logger.warn(
                `${dto.domain}: журнал счетов не записан: ${getErrorReason(error)}`,
            );
            warnings.push('Счета не записаны в журнал счетов: сбой записи');
            return [];
        }
    }

    /**
     * Прежние счета аннулируются, только если все выданные сейчас счета
     * записаны в журнал: иначе выдача могла бы закончиться без единого
     * действующего счёта.
     */
    private async cancelPrevious(
        dto: KonstructorInvoiceGenerateDto,
        userId: number,
        context: IssueContext,
        documents: readonly IPreparedDocument[],
        rows: readonly IssuedInvoice[],
        warnings: string[],
    ): Promise<void> {
        if (!context.journal.enabled) {
            warnings.push(
                'Прежние счета не аннулированы: журнал счетов на портале выключен',
            );
            return;
        }
        const complete =
            rows.length === documents.length && rows.every(row => row.id);
        if (!complete || !context.portalId) {
            warnings.push(
                'Прежние счета не аннулированы: новый счёт не записан в журнал',
            );
            return;
        }
        try {
            warnings.push(
                ...(await cancelPreviousInvoices(
                    this.journal,
                    dto.cancelInvoiceIds ?? [],
                    {
                        portalId: context.portalId,
                        dealId: dto.dealId,
                        actorUserId: userId,
                        issuedIds: new Set(rows.map(row => row.id)),
                    },
                )),
            );
        } catch (error) {
            this.logger.warn(
                `${dto.domain}: прежние счета не аннулированы: ${getErrorReason(error)}`,
            );
            warnings.push(
                `Прежние счета не аннулированы: ${getErrorReason(error)}`,
            );
        }
    }
}
