import { Injectable } from '@nestjs/common';
import {
    BitrixServiceFactory,
    BxAuthType,
} from '@/modules/bitrix/bitrix-service.factory';

/** Чей вебхук: ответ `profile` (метод users.profile, scope basic). */
export interface BitrixWebhookOwner {
    id: number | null;
    name: string;
    isAdmin: boolean;
}

/** Сырое тело `profile`: объект пользователя или `[]` у неактивного. */
interface ProfileResponse {
    result?: {
        ID?: string | number;
        NAME?: string;
        LAST_NAME?: string;
        ADMIN?: boolean;
    };
}

/**
 * Пробный вызов `profile` вебхуком портала — проверка, что Битрикс24 его
 * принимает, и чей он. Инстанс Битрикса создаётся на вызов и не хранится.
 */
@Injectable()
export class BitrixWebhookProbe {
    constructor(private readonly bitrixFactory: BitrixServiceFactory) {}

    /** @throws если Битрикс24 не принял вебхук */
    async probe(domain: string, key: string): Promise<BitrixWebhookOwner> {
        const bitrix = await this.bitrixFactory.create(
            { domain, key },
            BxAuthType.HOOK,
        );
        const response = (await bitrix.api.call(
            'profile',
            {},
        )) as ProfileResponse;
        const user = response.result;
        if (!user || Array.isArray(user)) {
            throw new Error('пользователь вебхука неактивен');
        }
        const id = Number(user.ID);
        return {
            id: Number.isFinite(id) ? id : null,
            name: [user.NAME, user.LAST_NAME].filter(Boolean).join(' ').trim(),
            isAdmin: user.ADMIN === true,
        };
    }
}
