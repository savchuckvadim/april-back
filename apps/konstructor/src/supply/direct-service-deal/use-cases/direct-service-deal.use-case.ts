import { Injectable, Logger } from '@nestjs/common';
import {
    bitrixErrorText,
    BitrixService,
    IBXCompany,
    IBXDeal,
    isBitrixNotFound,
} from '@lib/bitrix';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { PBXService } from '@lib/pbx';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { SupplyDealFlowService } from '../../init-deal/services/supply-deal-flow.service';
import { InitSupplyFlow } from '../../init-supply/dto/init-supply.dto';
import { toPositiveId } from '../../init-supply/lib/init-supply-contacts';
import { InitSupplyContactsService } from '../../init-supply/services/contacts/init-supply-contacts.service';
import {
    DirectServiceDealDto,
    DirectServiceDealPrepareDto,
    DirectServiceDealPrepareResponseDto,
    DirectServiceDealResponseDto,
} from '../dto/direct-service-deal.dto';
import { dealArmIds, normalizeArmIds } from '../lib/arm-deal-values';
import type { HandoverContext } from '../lib/handover-context';
import { handoverFingerprint } from '../lib/handover-fingerprint';
import { HandoverSteps } from '../lib/handover-steps';
import { HandoverOperationService } from '../services/handover-operation.service';
import { readDealOnlyLink } from '../services/read-deal-only-link';
import {
    ServiceDealFinderService,
    ServiceDealSearch,
} from '../services/service-deal-finder.service';
import { ServiceDealTransferService } from '../services/service-deal-transfer.service';
import { ServiceDealWriterService } from '../services/service-deal-writer.service';

/**
 * Облегчённая передача в отдел сервиса: сервисная сделка создаётся прямо из
 * конструктора, без заявки RPA. Включается настройкой портала
 * `supply_light_handover_enabled`.
 *
 * От пути через RPA отличается источником: поля берутся из формы «Поставка»,
 * окна передачи и исходной сделки. Сборка полей, стадия по концу договора,
 * перевод ответственных, перенос товаров, слепка и вариантов идут тем же
 * кодом, что у `InitDealUseCase`.
 *
 * ПОВТОР. От двойного нажатия и обрыва связи защищают замок на сделку,
 * сохранённый ответ и метка операции в самой сделке (см.
 * HandoverOperationService и ServiceDealWriterService). Осознанный повтор
 * (поправили данные) менеджер решает в окне: `prepare` находит уже созданную
 * сервисную сделку, он выбирает обновить её или создать новую.
 *
 * ЧЕГО ЗДЕСЬ НЕТ: задач ОРК («Поставка», «Первичное обучение»). Их ставит
 * джоба по элементу RPA, а заявки в этом пути нет.
 */
@Injectable()
export class DirectServiceDealUseCase {
    private readonly logger = new Logger(DirectServiceDealUseCase.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly appSettings: PortalAppSettingsService,
        private readonly contacts: InitSupplyContactsService,
        private readonly finder: ServiceDealFinderService,
        private readonly operations: HandoverOperationService,
        private readonly writer: ServiceDealWriterService,
        private readonly transfer: ServiceDealTransferService,
    ) {}

    /** Что показать в окне: компания, рег. лист, id комплектов, готовая сделка. */
    async prepare(
        dto: DirectServiceDealPrepareDto,
    ): Promise<DirectServiceDealPrepareResponseDto> {
        await this.assertEnabled(dto.domain);
        const { bitrix, PortalModel: portalModel } = await this.pbx.init(
            dto.domain,
        );
        const deal = await this.readDeal(bitrix, dto.sourceDealId);
        const companyId = toPositiveId(deal.COMPANY_ID);
        const [company, serviceDeal] = await Promise.all([
            this.readCompany(bitrix, companyId),
            this.lookForServiceDeal({
                bitrix,
                portalModel,
                sourceDealId: dto.sourceDealId,
                companyId,
            }),
        ]);
        return {
            companyId,
            companyTitle: company?.TITLE || null,
            currentRegistrationList: company?.UF_CRM_USER_CARDNUM || null,
            complectArmIds: dealArmIds(deal, portalModel),
            ...serviceDeal,
        };
    }

    /** `actorUserId` — сотрудник из сессии портала; тело автора не задаёт. */
    async execute(
        dto: DirectServiceDealDto,
        actorUserId: number | null,
    ): Promise<DirectServiceDealResponseDto> {
        await this.assertEnabled(dto.domain);
        if (dto.flow !== InitSupplyFlow.SUPPLY) {
            throw new UserInputException(
                'Без заявки передаётся только поставка; перезаключение оформляется заявкой',
            );
        }
        const sourceDealId = toPositiveId(dto.dealId);
        if (!sourceDealId) {
            throw new UserInputException(
                'Конструктор открыт без сделки: передавать нечего',
            );
        }
        const request = { ...dto, userId: actorUserId ?? dto.userId };
        return await this.operations.run(
            {
                domain: dto.domain,
                sourceDealId,
                operationId: dto.operationId,
                fingerprint: handoverFingerprint(request),
            },
            () => this.handOver(request, sourceDealId),
        );
    }

    private async handOver(
        dto: DirectServiceDealDto,
        sourceDealId: number,
    ): Promise<DirectServiceDealResponseDto> {
        const context = await this.readContext(dto, sourceDealId);
        const target = await this.writer.write(context);
        const variantsCopied = await this.transfer.run(context, target);

        const { warnings } = context.steps;
        this.logger.log(
            `${dto.domain}: сделка ${sourceDealId} передана в сервис → ${target.dealId} (${target.action}), вариантов ${variantsCopied}, замечаний ${warnings.length}`,
        );
        return {
            dealId: target.dealId,
            action: target.action,
            variantsCopied,
            warnings,
        };
    }

    private async readContext(
        request: DirectServiceDealDto,
        sourceDealId: number,
    ): Promise<HandoverContext> {
        const { bitrix, PortalModel: portalModel } = await this.pbx.init(
            request.domain,
        );
        const steps = new HandoverSteps(
            this.logger,
            `${request.domain}, сделка ${sourceDealId}`,
        );
        const sourceDeal = await this.readDeal(bitrix, sourceDealId);
        const companyId = toPositiveId(sourceDeal.COMPANY_ID);
        // отчёт составлен на компанию из конструктора: передать его вместе с
        // клиентом, на которого сделку сменили позже, нельзя
        if (request.companyId && request.companyId !== companyId) {
            throw new UserInputException(
                'В сделке сменилась компания. Обновите страницу и сформируйте отчёт заново',
            );
        }
        const dto = { ...request, companyId };
        const [contacts, isDealOnlyLink] = await Promise.all([
            // недостающие контакты компании привязываются к исходной сделке
            this.contacts.sync(dto, bitrix),
            readDealOnlyLink(bitrix, portalModel),
        ]);
        contacts.warnings.forEach(text => steps.note(`Контакты: ${text}`));
        return {
            dto,
            bitrix,
            portalModel,
            supplyFlow: new SupplyDealFlowService(bitrix, portalModel),
            sourceDealId,
            sourceDeal,
            companyId,
            contactIds: contacts.contactIds,
            registrationList: dto.clientArmId.trim(),
            armIds: normalizeArmIds(dto.complectArmIds),
            isDealOnlyLink,
            steps,
        };
    }

    /**
     * Сбой поиска окно не закрывает: менеджер видит, что проверить не удалось,
     * а перед созданием сделки сервер ищет ещё раз.
     */
    private async lookForServiceDeal(
        search: ServiceDealSearch,
    ): Promise<
        Pick<
            DirectServiceDealPrepareResponseDto,
            'existingServiceDeal' | 'isServiceDealCheckFailed'
        >
    > {
        try {
            return {
                existingServiceDeal: await this.finder.find(search),
                isServiceDealCheckFailed: false,
            };
        } catch (error) {
            this.logger.warn(
                `Поиск сервисной сделки по ${search.sourceDealId} не удался: ${bitrixErrorText(error)}`,
            );
            return {
                existingServiceDeal: null,
                isServiceDealCheckFailed: true,
            };
        }
    }

    private async assertEnabled(domain: string): Promise<void> {
        const settings = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.konstructor,
        );
        if (!settings.supplyLightHandoverEnabled) {
            throw new UserInputException(
                'Передача в сервис без заявки выключена в настройках портала. Обновите страницу',
            );
        }
    }

    private async readDeal(
        bitrix: BitrixService,
        dealId: number,
    ): Promise<IBXDeal> {
        const deal = await bitrix.deal
            .get(dealId)
            .then(response => response?.result as IBXDeal | undefined)
            .catch((error: unknown) => {
                if (isBitrixNotFound(error)) return undefined;
                throw error;
            });
        if (!deal) {
            throw new UserInputException(`Сделка ${dealId} не найдена`);
        }
        return deal;
    }

    /** Название и рег. лист: подсказка в окне, без них передача работает. */
    private async readCompany(
        bitrix: BitrixService,
        companyId: number | null,
    ): Promise<IBXCompany | null> {
        if (!companyId) return null;
        try {
            const response = await bitrix.company.get(companyId);
            return (response?.result as IBXCompany | undefined) ?? null;
        } catch (error) {
            this.logger.warn(
                `Компания ${companyId} не прочитана: ${bitrixErrorText(error)}`,
            );
            return null;
        }
    }
}
