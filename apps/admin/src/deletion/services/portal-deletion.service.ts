import {
    ConflictException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { LocalAppConnectionService } from '@lib/marketplace-core';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import { PortalOnlineCacheService } from '@lib/portal-lib/store/portal-online-cache.service';
import { DeletionCheck, DeletionItem, DeletionResult } from '../deletion.types';
import { deletionItemsText } from '../lib/deletion-items.util';
import {
    PLACEHOLDER_PORTAL_TABLE_RULES,
    PORTAL_TABLE_RULES,
} from '../lib/linked-tables.registry';
import { isPlaceholderPortal } from '../lib/placeholder-portal.util';
import {
    DeletionTargetRepository,
    PortalToDelete,
} from '../repositories/deletion-target.repository';
import { LinkedRowsService } from './linked-rows.service';

/**
 * Удаление портала. Удалить можно только пустой: ключи, приложение, люди,
 * документы и всё незнакомое удаление запрещают. У строки-заготовки (слово
 * вместо адреса) не мешают поставщик и ключи старого сайта. Проверка
 * повторяется в момент удаления, домен вводят целиком.
 */
@Injectable()
export class PortalDeletionService {
    private readonly logger = new Logger(PortalDeletionService.name);

    constructor(
        private readonly targets: DeletionTargetRepository,
        private readonly linked: LinkedRowsService,
        private readonly keys: PortalKeysService,
        private readonly localApp: LocalAppConnectionService,
        private readonly cache: PortalOnlineCacheService,
    ) {}

    /** @throws NotFoundException — портала нет */
    async check(id: number): Promise<DeletionCheck> {
        return this.checkOf(await this.requirePortal(id));
    }

    /**
     * @throws NotFoundException — портала нет
     * @throws UserInputException — домен введён не целиком
     * @throws ConflictException — портал не пустой
     */
    async delete(
        id: number,
        domain: string,
        deletedBy: string | null,
    ): Promise<DeletionResult> {
        const portal = await this.requirePortal(id);
        const title = titleOf(portal);
        if (domain.trim() !== title) {
            throw new UserInputException(
                `Для удаления введите домен портала целиком: ${title}`,
            );
        }
        const check = await this.checkOf(portal);
        if (!check.canDelete) {
            throw new ConflictException(
                `Портал ${title} не пустой, удалять нельзя: ${deletionItemsText(check.blockers)}`,
            );
        }
        if (isPlaceholderPortal(portal)) {
            await this.targets.deletePlaceholderPortal(portal.id);
        } else {
            await this.targets.deletePortal(portal.id);
        }
        if (portal.domain) await this.cache.invalidate(portal.domain);
        this.logger.warn(
            `Удалён портал ${title} (id ${id}), кто: ${deletedBy ?? 'неизвестно'}; ` +
                `вместе с ним: ${deletionItemsText(check.removable) || 'ничего'}`,
        );
        return { id, title, removed: check.removable };
    }

    private async requirePortal(id: number): Promise<PortalToDelete> {
        const portal = await this.targets.findPortal(id);
        if (!portal) throw new NotFoundException(`Портала № ${id} нет`);
        return portal;
    }

    private async checkOf(portal: PortalToDelete): Promise<DeletionCheck> {
        const id = Number(portal.id);
        const placeholder = isPlaceholderPortal(portal);
        const [keys, rows] = await Promise.all([
            this.keyItems(portal),
            this.linked.ofPortal(
                id,
                portal.domain,
                placeholder
                    ? PLACEHOLDER_PORTAL_TABLE_RULES
                    : PORTAL_TABLE_RULES,
            ),
        ]);
        const oldKeys = oldSiteKeyItems(portal, placeholder);
        const blockers = [
            ...keys,
            ...(placeholder ? [] : oldKeys),
            ...rows.blockers,
        ];
        return {
            id,
            title: titleOf(portal),
            canDelete: blockers.length === 0,
            blockers,
            removable: [...rows.removable, ...(placeholder ? oldKeys : [])],
        };
    }

    /** Ключи лежат не в связанных таблицах, поэтому смотрим их отдельно. */
    private async keyItems(portal: PortalToDelete): Promise<DeletionItem[]> {
        const [stored, [app]] = await Promise.all([
            this.keys.getAll(Number(portal.id)),
            this.localApp.summaries([
                { domain: portal.domain, memberId: portal.member_id },
            ]),
        ]);
        return [
            item(
                'Ключи портала',
                Object.values(stored).filter(Boolean).length,
                'Уберите их в разделе портала «Ключи».',
            ),
            item(
                'Ключи локального приложения',
                app.keys.set ? 1 : 0,
                'Уберите их в шаге подключения «Ключи приложения».',
            ),
        ].filter(({ count }) => count > 0);
    }
}

function oldSiteKeyItems(
    portal: PortalToDelete,
    placeholder: boolean,
): DeletionItem[] {
    const count = [
        portal.C_REST_CLIENT_ID,
        portal.C_REST_CLIENT_SECRET,
        portal.C_REST_WEB_HOOK_URL,
    ].filter(Boolean).length;
    if (!count) return [];
    const hint = placeholder
        ? 'Адреса Битрикс24 у строки нет — подключаться ими некуда.'
        : 'С ними портал может работать через старый сайт.';
    return [item('Ключи старого сайта', count, hint)];
}

const item = (title: string, count: number, hint: string): DeletionItem => ({
    title,
    count,
    more: false,
    hint,
});

const titleOf = (portal: PortalToDelete): string =>
    portal.domain?.trim() || `Портал № ${portal.id}`;
