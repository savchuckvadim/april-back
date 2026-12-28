import { ClientAccount, DeletionItem } from '../deletion.types';
import { SplitItems } from './deletion-items.util';

/** Столько людей называется поимённо, остальные — числом. */
const MAX_NAMED = 5;

/**
 * Учётки организации: с доступом к порталам мешают удалению, без него
 * исчезнут вместе с клиентом. В обоих случаях видно, чьи они.
 */
export function splitClientAccounts(
    accounts: readonly ClientAccount[],
): SplitItems {
    const inUse = accounts.filter(account => account.inUse);
    const idle = accounts.filter(account => !account.inUse);
    return {
        blockers: accountItems(
            'Учётки людей',
            inUse,
            'Сначала снимите доступ и отвяжите Telegram в разделе «Сотрудники» портала.',
        ),
        removable: accountItems('Учётки без доступа к порталам', idle),
    };
}

function accountItems(
    title: string,
    accounts: readonly ClientAccount[],
    advice?: string,
): DeletionItem[] {
    if (!accounts.length) return [];
    const named = accounts.slice(0, MAX_NAMED).map(accountLabel).join('; ');
    const rest = accounts.length - MAX_NAMED;
    const people = rest > 0 ? `${named} и ещё ${rest}` : named;
    return [
        {
            title,
            count: accounts.length,
            more: false,
            hint: advice ? `${people}. ${advice}` : people,
        },
    ];
}

/** «Иванов Пётр, ivanov@company.ru»; пусто — номер учётки. */
function accountLabel({ id, name, surname, email }: ClientAccount): string {
    const person = [surname, name].filter(Boolean).join(' ').trim();
    return [person, email].filter(Boolean).join(', ') || `учётка № ${id}`;
}
