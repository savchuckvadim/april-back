import type {
    PAY_LINK_STATUSES,
    PAY_SITE_KEYS,
} from './april-connect.constants';
import type { PayLinkContractStatus, PaySiteKey } from './pay.types';

/**
 * Сверка рантайм-констант с контрактом: разойдутся — ошибка компиляции здесь,
 * а не в потребителе. Только для компилятора и тестов, в index.ts не
 * экспортируется.
 */
type AssertSame<A, B> = [A] extends [B]
    ? [B] extends [A]
        ? true
        : never
    : never;
export const PAY_SITE_KEYS_MATCH_CONTRACT: AssertSame<
    (typeof PAY_SITE_KEYS)[number],
    PaySiteKey
> = true;
export const PAY_LINK_STATUSES_MATCH_CONTRACT: AssertSame<
    (typeof PAY_LINK_STATUSES)[number],
    PayLinkContractStatus
> = true;
