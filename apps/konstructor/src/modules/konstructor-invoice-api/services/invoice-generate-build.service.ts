import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import dayjs from 'dayjs';
import type { InvoiceTemplate } from 'generated/prisma';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    ALLOCATED_NUMBER_SOURCE,
    DealNumberWrite,
    InvoiceJournalContext,
    InvoiceNumberDecision,
    InvoiceNumberGuardService,
} from '@app/konstructor/modules/invoice-number-guard';
import { InvoiceTemplateService } from '@app/konstructor/modules/invoice-template';
import type { IPreparedDocument } from '@app/konstructor/offer-word/interface/document.interface';
import {
    describeInvoiceNotBuilt,
    getErrorReason,
} from '@app/konstructor/offer-word/lib/invoice-not-built.util';
import {
    planInvoiceMetas,
    type PlannedInvoice,
} from '@app/konstructor/offer-word/lib/invoice-plan.util';
import { InvoiceDocumentsBuildService } from '@app/konstructor/offer-word/services/invoice-word-core/invoice-documents-build.service';
import type { InvoiceBuildRequest } from '@app/konstructor/offer-word/types/invoice-build-request.type';
import { InvoicePdfBuildService } from '@app/konstructor/offer-pdf/invoice/services/invoice-pdf-build.service';
import {
    INVOICE_GENERATE_FORMAT,
    type InvoiceGenerateFormat,
} from '../dto/invoice-generate.dto';

/** Как собирать счёт. */
export interface InvoiceGenerateBuildOptions {
    readonly format: InvoiceGenerateFormat;
    /** Печать и подписи в PDF-счёте. */
    readonly withStamps: boolean;
    /** Шаблон Word-счёта, подобранный в `prepare`: сборка не подбирает его заново. */
    readonly template?: InvoiceTemplate | null;
}

/** Что известно о счёте до номера и сборки. */
export interface InvoicePreparation {
    /** Шаблон Word-счёта (подобран один раз); у PDF не задан. */
    readonly template?: InvoiceTemplate | null;
    /** Счета, которые выпустит сборка: номер и набор каждого. */
    readonly planned: PlannedInvoice[];
}

/** Решение по номеру с признаком, что номер выдал сервер вместо пустого. */
export interface InvoiceNumbering extends InvoiceNumberDecision {
    /**
     * Менеджер номер не указал: сервер взял следующий у нумератора (без
     * нумератора — запасной номер).
     */
    readonly allocated: boolean;
}

const NOTHING_BUILT = 'по запросу нет ни одного счёта: проверьте флаги счёта';
const TEMPLATE_NOT_FOUND = 'Шаблон счёта не найден';
const NO_REQUISITES = 'Не найдены реквизиты поставщика: укажите номер счёта';
const NO_FREE_NUMBER =
    'Не удалось подобрать свободный номер счёта: укажите номер счёта';

/**
 * Шаблон, план, номер и сборка счёта для ручки «только счёт»: те же сервисы,
 * что у КП. PDF рисуется сразу (`InvoicePdfBuildService`), Word собирается по
 * шаблону счёта портала (`InvoiceDocumentsBuildService`), в PDF не
 * переводится.
 */
@Injectable()
export class InvoiceGenerateBuildService {
    private readonly logger = new Logger(InvoiceGenerateBuildService.name);

    constructor(
        private readonly pdf: InvoicePdfBuildService,
        private readonly word: InvoiceDocumentsBuildService,
        private readonly numberGuard: InvoiceNumberGuardService,
        private readonly templates: InvoiceTemplateService,
    ) {}

    /**
     * Шаблон (Word) и план счетов, один раз на запрос. Явный
     * `invoiceTemplateId` обязан быть шаблоном портала: чужой или
     * несуществующий даёт 400. Шаблона нет: план пуст, сборка ответит
     * причиной.
     */
    async prepare(
        request: InvoiceBuildRequest,
        format: InvoiceGenerateFormat,
        portalId: number | null,
    ): Promise<InvoicePreparation> {
        if (format !== INVOICE_GENERATE_FORMAT.word) {
            return { planned: planInvoiceMetas(request, 0) };
        }
        const template = await this.resolveWordTemplate(request, portalId);
        return {
            template,
            planned: await this.word.plan(request, 0, template),
        };
    }

    /**
     * Номер до сборки.
     *
     * - Номер указан: занятый счётом с другим составом сторож меняет на
     *   следующий. Сбой плана номер не трогает: счёт важнее сверки.
     * - Номер пуст, журнал включён: следующий номер нумератора реквизитов
     *   поставщика; нумератора нет — запасной номер, сверенный с журналом
     *   (правило КП, в поле 1С вместе с «-1», «-2»…). Свободного запасного
     *   номера не нашлось или нет реквизитов поставщика: 400.
     * - Номер пуст, журнал выключен: как у КП, счёт без номера.
     *
     * В поле сделки номер здесь не пишется: см. `writeDealNumber`.
     */
    async decideNumber(
        dealId: number,
        request: InvoiceBuildRequest,
        planned: readonly PlannedInvoice[],
        journal: InvoiceJournalContext,
    ): Promise<InvoiceNumbering> {
        const base = (request.invoice?.invoiceNumber ?? '').trim();
        if (!base && planned.length && journal.enabled) {
            return this.allocate(request.domain, dealId, planned, journal);
        }
        try {
            const decision = await this.numberGuard.decide({
                domain: request.domain,
                dealId,
                providerId: Number(request.providerId),
                baseNumber: base,
                planned,
                journal,
            });
            return { ...decision, allocated: false };
        } catch (error) {
            this.logger.warn(
                `${request.domain}: номер ${base} не сверен: ${getErrorReason(error)}`,
            );
            return {
                number: base,
                renumbered: false,
                previousNumber: null,
                warning: null,
                allocated: false,
            };
        }
    }

    /** Номер — в поле сделки; звать после записи счёта в сделку. */
    async writeDealNumber(
        domain: string,
        dealId: number,
        number: string,
    ): Promise<DealNumberWrite> {
        return this.numberGuard.writeDealNumber(domain, dealId, number);
    }

    /**
     * Документы счетов. Не собрано ни одного (нет шаблона, не найдены
     * реквизиты поставщика, флаги выключены): 400 с причиной для менеджера,
     * в сделку ничего не пишется.
     */
    async build(
        request: InvoiceBuildRequest,
        { format, withStamps, template }: InvoiceGenerateBuildOptions,
    ): Promise<IPreparedDocument[]> {
        const year = dayjs().format('YYYY');
        const result =
            format === INVOICE_GENERATE_FORMAT.word
                ? await this.word.build(request, {
                      year,
                      isPdf: false,
                      ...(template !== undefined ? { template } : {}),
                  })
                : await this.pdf.build(request, { year, withStamps });
        if (!result.documents.length) {
            throw new UserInputException(
                describeInvoiceNotBuilt(result.notBuiltReason ?? NOTHING_BUILT),
            );
        }
        return result.documents;
    }

    /**
     * Номер вместо пустого: у нумератора счетов, без нумератора — запасной
     * (сверен с журналом портала). Ссылок журнала (`journal.refs`) нет, только
     * если портал не найден в базе; ручка «только счёт» в этом случае отвечает
     * 400 «Поставщик не найден на портале» ещё при чтении поставщика. Без
     * портала запасной номер нечем сверить с журналом, поэтому здесь 400 с
     * просьбой указать номер.
     */
    private async allocate(
        domain: string,
        dealId: number,
        planned: readonly PlannedInvoice[],
        journal: InvoiceJournalContext,
    ): Promise<InvoiceNumbering> {
        if (!journal.refs) {
            throw new UserInputException(NO_REQUISITES);
        }
        const allocated = await this.numberGuard.allocate(journal.refs, {
            domain,
            dealId,
            planned,
        });
        if (!allocated) {
            throw new UserInputException(NO_FREE_NUMBER);
        }
        const { number } = allocated;
        return {
            number,
            renumbered: true,
            previousNumber: null,
            warning:
                allocated.source === ALLOCATED_NUMBER_SOURCE.counter
                    ? `Номер счёта не указан: взят следующий номер нумератора № ${number}`
                    : `Номер счёта не указан, нумератор счетов у поставщика не настроен: выдан запасной номер № ${number}`,
            allocated: true,
        };
    }

    /**
     * Шаблон Word. Без явного id подбор как у КП: портал, поставщик, тип
     * клиента и поставка, при отсутствии своего берётся общий. Явный id
     * допускается по тем же правилам: шаблон этого портала или общий
     * (`portal_id` пуст); шаблон другого портала и несуществующий: 400.
     */
    private async resolveWordTemplate(
        request: InvoiceBuildRequest,
        portalId: number | null,
    ): Promise<InvoiceTemplate | null> {
        const explicitId = request.invoiceTemplateId?.trim();
        if (!explicitId) {
            return this.word.resolveTemplate(request);
        }
        let template: InvoiceTemplate;
        try {
            template = await this.templates.innerFindById(explicitId);
        } catch (error) {
            if (error instanceof NotFoundException) {
                throw new UserInputException(TEMPLATE_NOT_FOUND);
            }
            throw error;
        }
        const isCommon =
            template.portal_id === null || template.portal_id === undefined;
        const isOwn =
            portalId !== null && Number(template.portal_id) === portalId;
        if (!isCommon && !isOwn) {
            throw new UserInputException(TEMPLATE_NOT_FOUND);
        }
        return template;
    }
}
