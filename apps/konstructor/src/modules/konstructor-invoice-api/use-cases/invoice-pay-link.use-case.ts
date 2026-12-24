import { Injectable, Logger } from '@nestjs/common';
import { EMAIL_RE, PAY_ITEM_LIMITS } from '@lib/april-connect';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { AlertThrottle } from '@lib/logger';
import {
    KonstructorInvoiceService,
    sameMoney,
} from '@app/konstructor/modules/konstructor-invoice';
import {
    checkPayLinkEligibility,
    describePayment,
    InvoicePayLinkProviders,
    InvoicePayLinkRepository,
    InvoicePayLinkSettingsService,
    InvoicePayLinkTimelineService,
    PAY_LINK_ERROR_CODES,
    PAY_LINK_ERROR_LOG_WINDOW_MS,
    PAY_LINK_MESSAGES,
    PAY_LINK_STATUS,
    PayLinkProviderError,
    toPayLinkView,
    type InvoicePayLink,
    type InvoicePayLinkResult,
    type PayLinkErrorCode,
} from '../../invoice-pay-link';
import {
    InvoicePayLinkCreateDto,
    InvoicePayLinkResponseDto,
} from '../dto/invoice-pay-link.dto';
import { positiveUserId } from '../lib/positive-user-id';

const REFUSALS: Readonly<Record<PayLinkErrorCode, string>> = {
    [PAY_LINK_ERROR_CODES.disabled]: PAY_LINK_MESSAGES.disabled,
    [PAY_LINK_ERROR_CODES.journalDisabled]: PAY_LINK_MESSAGES.journalDisabled,
    [PAY_LINK_ERROR_CODES.invoiceNotFound]: PAY_LINK_MESSAGES.invoiceNotFound,
    [PAY_LINK_ERROR_CODES.notIndividual]: PAY_LINK_MESSAGES.notIndividual,
    [PAY_LINK_ERROR_CODES.statusNotAllowed]: PAY_LINK_MESSAGES.statusNotAllowed,
    [PAY_LINK_ERROR_CODES.superseded]: PAY_LINK_MESSAGES.superseded,
    [PAY_LINK_ERROR_CODES.nothingToPay]: PAY_LINK_MESSAGES.nothingToPay,
    [PAY_LINK_ERROR_CODES.providerUnknown]: PAY_LINK_MESSAGES.providerUnknown,
    [PAY_LINK_ERROR_CODES.invalidEmail]: PAY_LINK_MESSAGES.invalidEmail,
    [PAY_LINK_ERROR_CODES.rejected]: PAY_LINK_MESSAGES.rejected,
    // текст у этого отказа свой, с суммами (см. amountChanged)
    [PAY_LINK_ERROR_CODES.amountChanged]: '',
    [PAY_LINK_ERROR_CODES.unavailable]: PAY_LINK_MESSAGES.unavailable,
    [PAY_LINK_ERROR_CODES.notConfigured]: PAY_LINK_MESSAGES.notConfigured,
};

const refusal = (
    code: PayLinkErrorCode,
    message: string = REFUSALS[code],
): UserInputException => new UserInputException(message, { code });

const sameEmail = (left: string, right: string): boolean =>
    left.trim().toLowerCase() === right.trim().toLowerCase();

const rubles = (value: number): string =>
    `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value)} ₽`;

/** «a***@домен»: локальная часть почты скрыта, чужой адрес целиком не показываем. */
export const maskEmail = (email: string): string => {
    const at = email.lastIndexOf('@');
    if (at <= 0) return '***';
    return `${email.slice(0, 1)}***${email.slice(at)}`;
};

/** Код и класс ошибки без текста: у ошибок базы в тексте бывают значения аргументов. */
const errorTag = (error: unknown): string => {
    if (typeof error === 'object' && error !== null) {
        const code: unknown = (error as { code?: unknown }).code;
        if (typeof code === 'string') return code;
        if (error instanceof Error) return error.name;
    }
    return 'unknown';
};

/**
 * Ссылка на оплату счёта физлица (`POST konstructor/invoices/:id/pay-link`).
 *
 * Ссылка отдельное действие менеджера: счёт и журнал от неё не зависят, а
 * сбой сервиса оплат не меняет ни счёт, ни строку журнала. Сервис оплат по
 * одному `external_id` возвращает ранее созданную ссылку и не обновляет ни
 * сумму, ни почту, поэтому:
 * - ссылка есть и сумма к оплате та же: сохранённая отдаётся без обращения к
 *   сервису (при другой почте с предупреждением, что чек уйдёт на прежнюю);
 * - сумма к оплате изменилась (оплата после выдачи): отказ
 *   `PAY_LINK_AMOUNT_CHANGED`, прежняя ссылка на прежнюю сумму продолжает
 *   работать, наружу и в базу запросов нет.
 * Строка ссылки только создаётся (уникальный ключ счёт + сервис): при двойном
 * нажатии комментарий в сделку пишет тот запрос, чей insert прошёл.
 */
@Injectable()
export class InvoicePayLinkUseCase {
    private readonly logger = new Logger(InvoicePayLinkUseCase.name);
    private readonly errorThrottle = new AlertThrottle(
        PAY_LINK_ERROR_LOG_WINDOW_MS,
    );

    constructor(
        private readonly invoices: KonstructorInvoiceService,
        private readonly settings: InvoicePayLinkSettingsService,
        private readonly providers: InvoicePayLinkProviders,
        private readonly links: InvoicePayLinkRepository,
        private readonly timeline: InvoicePayLinkTimelineService,
    ) {}

    async create(
        id: string,
        dto: InvoicePayLinkCreateDto,
        actorUserId: string | undefined,
    ): Promise<InvoicePayLinkResponseDto> {
        const settings = await this.settings.read(dto.domain);
        if (!settings.enabled) throw refusal(PAY_LINK_ERROR_CODES.disabled);
        if (!(await this.invoices.isEnabled(dto.domain))) {
            throw refusal(PAY_LINK_ERROR_CODES.journalDisabled);
        }

        const [invoice, portalId] = await Promise.all([
            this.invoices.findById(id),
            this.invoices.findPortalId(dto.domain),
        ]);
        if (
            !invoice ||
            !portalId ||
            invoice.portalId !== portalId ||
            invoice.dealId !== dto.dealId
        ) {
            throw refusal(PAY_LINK_ERROR_CODES.invoiceNotFound);
        }

        const verdict = checkPayLinkEligibility(
            invoice,
            settings.siteKeyOverrides,
        );
        if (!verdict.ok) throw refusal(verdict.code);

        const email = dto.email.trim();
        if (email.length > PAY_ITEM_LIMITS.emailMax || !EMAIL_RE.test(email)) {
            throw refusal(PAY_LINK_ERROR_CODES.invalidEmail);
        }

        const provider = this.providers.forPortal(dto.domain);
        const stored = await this.links.findByInvoice(id, provider.code);
        if (stored) return this.repeat(stored, verdict.amount, email);

        if (verdict.amount > PAY_ITEM_LIMITS.amountMax) {
            throw refusal(
                PAY_LINK_ERROR_CODES.rejected,
                PAY_LINK_MESSAGES.amountTooLarge,
            );
        }

        let issued: InvoicePayLinkResult;
        try {
            issued = await provider.create({
                externalId: invoice.id,
                siteKey: verdict.siteKey,
                invoiceNumber: invoice.number,
                amount: verdict.amount,
                customerEmail: email,
                description: describePayment(invoice),
                dealId: invoice.dealId,
            });
        } catch (error) {
            throw this.fail(dto.domain, id, error);
        }

        const userId = positiveUserId(actorUserId);
        const warnings: string[] = [];
        const written = await this.write(dto.domain, warnings, {
            portalId,
            invoiceId: id,
            provider: provider.code,
            siteKey: verdict.siteKey,
            externalId: issued.externalId,
            payUrl: issued.payUrl,
            qrUrl: issued.qrUrl,
            status: issued.status,
            customerEmail: email,
            amount: verdict.amount,
            createdByUserId: userId,
        });

        if (!written.created) {
            // параллельный запрос успел раньше: он и пишет комментарий
            return { ...toPayLinkView(written.link), warnings };
        }
        if (issued.status === PAY_LINK_STATUS.paid) {
            warnings.push(
                'Сервис оплат сообщает, что ссылка уже оплачена: проверьте поступление',
            );
        } else {
            if (issued.status === PAY_LINK_STATUS.unknown) {
                warnings.push('Сервис оплат вернул незнакомый статус ссылки');
            }
            const commented = await this.timeline.comment({
                domain: dto.domain,
                dealId: invoice.dealId,
                invoiceNumber: invoice.number,
                payUrl: issued.payUrl,
                userId,
            });
            if (!commented) {
                warnings.push(
                    'Ссылка создана, но комментарий в сделку не записан',
                );
            }
        }
        return { ...toPayLinkView(written.link), warnings };
    }

    /** Ссылка уже выдана: сервис не спрашиваем, база не меняется. */
    private repeat(
        stored: InvoicePayLink,
        amount: number,
        email: string,
    ): InvoicePayLinkResponseDto {
        if (!sameMoney(stored.amount, amount)) {
            throw refusal(
                PAY_LINK_ERROR_CODES.amountChanged,
                `После выдачи ссылки по счёту прошла оплата: прежняя ссылка на ${rubles(stored.amount)} ещё действует. Ссылку на остаток ${rubles(amount)} выдать нельзя, сообщите клиенту сумму вручную.`,
            );
        }
        const warnings = sameEmail(stored.customerEmail, email)
            ? []
            : [
                  `Ссылка уже выдана, чек придёт на почту, указанную при первой выдаче: ${maskEmail(stored.customerEmail)}`,
              ];
        return { ...toPayLinkView(stored), warnings };
    }

    /**
     * Ссылка уже выдана сервисом, поэтому сбой записи в базу её не отменяет:
     * менеджер получает ссылку, а повтор запросит её заново (сервис вернёт ту
     * же). В лог идёт только код ошибки: в тексте ошибок базы бывают значения.
     */
    private async write(
        domain: string,
        warnings: string[],
        input: Parameters<InvoicePayLinkRepository['create']>[0],
    ): Promise<{ link: InvoicePayLink; created: boolean }> {
        try {
            return await this.links.create(input);
        } catch (error) {
            this.logger.warn(
                `${domain}: ссылка на оплату счёта ${input.invoiceId} выдана, но не сохранена: ${errorTag(error)}`,
            );
            warnings.push(
                'Ссылка выдана, но не сохранилась: при следующем нажатии будет запрошена заново',
            );
            const now = new Date();
            return {
                link: { id: '', ...input, createdAt: now, updatedAt: now },
                created: true,
            };
        }
    }

    /**
     * Сбой сервиса оплат в ответ менеджеру. Любой сбой отдаётся как
     * UserInputException (400 с кодом): фильтр приложения не шлёт тревогу, а
     * сам сбой виден в логе одной строкой, уровнем error не чаще раза в
     * полчаса на вид сбоя. Чужая ошибка (баг кода) пробрасывается как есть.
     */
    private fail(domain: string, invoiceId: string, error: unknown): unknown {
        if (!(error instanceof PayLinkProviderError)) return error;
        const line = `${domain}: ссылка на оплату счёта ${invoiceId}: ${error.origin}: ${error.message}`;
        const incident = error.kind !== 'rejected';
        if (incident && this.errorThrottle.allow(error.origin, Date.now())) {
            this.logger.error(line);
        } else {
            this.logger.warn(line);
        }
        switch (error.kind) {
            case 'not_configured':
                return refusal(PAY_LINK_ERROR_CODES.notConfigured);
            case 'rejected':
                return refusal(PAY_LINK_ERROR_CODES.rejected);
            default:
                return refusal(PAY_LINK_ERROR_CODES.unavailable);
        }
    }
}
