import type { Portal } from 'generated/prisma';

/** Одно слово без точки — «etalon». Опечатка в настоящем адресе не подходит. */
const PLAIN_WORD = /^[\p{L}\d_-]+$/u;

/**
 * Строка-заготовка, а не портал: вместо адреса Битрикс24 — слово, и
 * приложение туда не ставили. Подключиться по ней никуда нельзя.
 */
export const isPlaceholderPortal = ({
    domain,
    member_id: memberId,
}: Pick<Portal, 'domain' | 'member_id'>): boolean =>
    !memberId && PLAIN_WORD.test(domain?.trim() ?? '');
