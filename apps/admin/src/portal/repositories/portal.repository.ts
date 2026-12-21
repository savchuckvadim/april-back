import { Portal } from 'generated/prisma';
import { AdminPortalRow } from '../type/admin-portal.type';

export abstract class AdminPortalRepository {
    abstract create(portal: Partial<Portal>): Promise<Portal | null>;
    /** Одна строка портала для карточки, без связанных таблиц. */
    abstract findById(id: number): Promise<AdminPortalRow | null>;
    /** Есть ли портал — для проверок перед изменением и удалением. */
    abstract exists(id: number): Promise<boolean>;
    abstract findMany(): Promise<Portal[] | null>;
    abstract findByDomain(domain: string): Promise<Portal | null>;
    abstract findByClientId(clientId: number): Promise<Portal[] | null>;
    abstract update(
        id: number,
        portal: Partial<Portal>,
    ): Promise<Portal | null>;
    abstract delete(id: number): Promise<boolean>;
}
