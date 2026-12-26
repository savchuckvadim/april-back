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
    DeletionTargetRepository,
    PortalToDelete,
} from '../repositories/deletion-target.repository';
import { LinkedRowsService } from './linked-rows.service';

/**
 * Удаление портала. Удалить можно только пустой: ключи, приложение, люди,
 * документы и всё незнакомое удаление запрещают. Проверка повторяется в
 * момент удаления, домен вводят целиком.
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
        await this.targets.deletePortal(portal.id);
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
        const [keys, rows] = await Promise.all([
            this.keyItems(portal),
            this.linked.ofPortal(id, portal.domain),
        ]);
        const blockers = [...keys, ...rows.blockers];
        return {
            id,
            title: titleOf(portal),
            canDelete: blockers.length === 0,
            blockers,
            removable: rows.removable,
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
            item(
                'Ключи старого сайта',
                [
                    portal.C_REST_CLIENT_ID,
                    portal.C_REST_CLIENT_SECRET,
                    portal.C_REST_WEB_HOOK_URL,
                ].filter(Boolean).length,
                'С ними портал может работать через старый сайт.',
            ),
        ].filter(({ count }) => count > 0);
    }
}

const item = (title: string, count: number, hint: string): DeletionItem => ({
    title,
    count,
    more: false,
    hint,
});

const titleOf = (portal: PortalToDelete): string =>
    portal.domain?.trim() || `Портал № ${portal.id}`;
