import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    cabinetActorLabel,
    CabinetPortalService,
    type CabinetContext,
} from '@lib/cabinet';
import {
    KnowledgeContentService,
    KnowledgeStorageService,
    KNOWN_KNOWLEDGE_KINDS,
    KnowledgeKindInfo,
} from '@lib/ai-rag';
import { CallTypeRegistry, CallTypeRegistryService } from '@lib/call-lib';
import {
    AiSettingsDocumentContentDto,
    AiSettingsDocumentDto,
    AiSettingsPortalDto,
    AiSettingsUpsertDto,
} from '../dto/ai-settings.dto';

/**
 * Клиентское управление СВОИМИ AI-материалами (кабинет клиента): документы
 * клиентского слоя базы знаний по домену портала. Общие материалы April
 * видны только на чтение — редактирует их админка.
 *
 * Изоляция: портал берётся только из контекста кабинета — его проверил гард
 * (`@CabinetAccess('owner')` на ручках с `:portalId`), домен в запросе не
 * передаётся. После правок сбрасываются связанные in-memory кэши (реестр
 * типов).
 */
@Injectable()
export class AiSettingsService {
    private readonly logger = new Logger(AiSettingsService.name);

    constructor(
        private readonly portals: CabinetPortalService,
        private readonly knowledgeStorage: KnowledgeStorageService,
        private readonly knowledgeContent: KnowledgeContentService,
        private readonly callTypeRegistry: CallTypeRegistryService,
    ) {}

    /** Порталы, где пришедший — действующий владелец (для выбора в UI). */
    async getPortals(ctx: CabinetContext): Promise<AiSettingsPortalDto[]> {
        const portals = await this.portals.myPortals(ctx);
        return portals.flatMap(({ portalId, domain, role }) =>
            role === 'owner' && domain ? [{ id: portalId, domain }] : [],
        );
    }

    /**
     * Разделы базы знаний, доступные клиенту. Виды с clientEditable=false
     * ведёт April: эталонные разборы правит не та сторона, которую по ним
     * оценивают.
     */
    kinds(): readonly KnowledgeKindInfo[] {
        return KNOWN_KNOWLEDGE_KINDS.filter(kind => kind.clientEditable);
    }

    /** Раздел закрыт для клиентской правки — 403, а не молчаливая запись. */
    private assertKindEditable(kind: string): void {
        const known = KNOWN_KNOWLEDGE_KINDS.find(item => item.kind === kind);
        if (known && !known.clientEditable) {
            throw new ForbiddenException(
                `Раздел «${known.title}» ведёт April — редактирование недоступно`,
            );
        }
    }

    /**
     * Документы раздела для портала: клиентские (editable) + общие материалы
     * April (только чтение) — клиент видит полную картину того, что реально
     * попадёт в анализ.
     */
    async listDocuments(
        ctx: CabinetContext,
        kind: string,
    ): Promise<AiSettingsDocumentDto[]> {
        const domain = domainOf(ctx);
        // Оба слоя явно: клиентская база замещающая, а показать надо всё.
        const shared = await this.knowledgeStorage.listDocuments(
            undefined,
            kind,
        );
        const client = (
            await this.knowledgeStorage.listDocuments(domain, kind)
        ).filter(doc => doc.source === domain);
        return [
            ...client.map(doc => ({
                fileName: doc.fileName,
                kind: doc.kind,
                source: doc.source,
                editable: true,
            })),
            ...shared.map(doc => ({
                fileName: doc.fileName,
                kind: doc.kind,
                source: doc.source,
                editable: false,
            })),
        ];
    }

    /** Текст документа (клиентского или общего — общий только читается). */
    async readDocument(
        ctx: CabinetContext,
        kind: string,
        fileName: string,
    ): Promise<AiSettingsDocumentContentDto> {
        const domain = domainOf(ctx);
        // Сначала ищем в клиентской базе, затем в общей.
        const clientDoc = await this.knowledgeStorage.findDocument(
            domain,
            kind,
            fileName,
        );
        const useClient = clientDoc?.source === domain;
        const content = await this.knowledgeContent.readDocument(
            useClient ? domain : undefined,
            kind,
            fileName,
        );
        return {
            fileName: content.fileName,
            kind: content.kind,
            source: content.source,
            editable: content.source === domain,
            text: content.text,
        };
    }

    /** Сохранение клиентского документа (upsert текста). */
    async upsertDocument(
        ctx: CabinetContext,
        { kind, fileName, content }: AiSettingsUpsertDto,
    ): Promise<void> {
        const domain = domainOf(ctx);
        this.assertKindEditable(kind);
        await this.knowledgeStorage.saveTextDocument(
            kind,
            fileName,
            content,
            domain,
        );
        this.invalidateCaches(domain, kind);
        this.logChange(ctx, `сохранил ${domain}/${kind}/${fileName}`);
    }

    /** Удаление СТРОГО клиентского документа (общие клиент не трогает). */
    async deleteDocument(
        ctx: CabinetContext,
        kind: string,
        fileName: string,
    ): Promise<void> {
        const domain = domainOf(ctx);
        await this.knowledgeStorage.deleteDocument(domain, kind, fileName);
        this.invalidateCaches(domain, kind);
        this.logChange(ctx, `удалил ${domain}/${kind}/${fileName}`);
    }

    /** Итоговый реестр типов звонков портала (встроенные+общие+клиентские). */
    async getCallTypes(ctx: CabinetContext): Promise<CallTypeRegistry> {
        return this.callTypeRegistry.resolve(domainOf(ctx));
    }

    /** Правка материалов инвалидирует связанные in-memory кэши. */
    private invalidateCaches(domain: string, kind: string): void {
        if (kind === 'call-type-registry') {
            this.callTypeRegistry.invalidate(domain);
        }
    }

    private logChange(ctx: CabinetContext, action: string): void {
        this.logger.log(
            `Материалы AI: ${cabinetActorLabel(ctx.subject)} ${action}`,
        );
    }
}

/** Домен портала из контекста: по нему лежат материалы клиента. */
function domainOf(ctx: CabinetContext): string {
    if (!ctx.portal) {
        throw new ForbiddenException('Портал не определён');
    }
    if (!ctx.portal.domain) {
        // Текст доходит до владельца как есть: обычный 400 фильтр обезличивает.
        throw new UserInputException('У портала не указан домен Битрикс24');
    }
    return ctx.portal.domain;
}
