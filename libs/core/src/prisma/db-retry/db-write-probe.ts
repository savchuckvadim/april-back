/** Сырой запрос исходного клиента Prisma — мимо расширения с повторами. */
export type DbRawQuery = (query: TemplateStringsArray) => Promise<unknown>;

/** Узел сообщил, что стоит в режиме «только чтение» (ответ: [{ ro: 1 }]). */
function isReadOnlyAnswer(rows: unknown): boolean {
    const first: unknown = Array.isArray(rows) ? rows[0] : undefined;
    if (typeof first !== 'object' || first === null) return false;
    const value: unknown = Reflect.get(first, 'ro');
    return (
        (typeof value === 'number' || typeof value === 'bigint') &&
        Number(value) !== 0
    );
}

/**
 * База принимает запись: отвечает и не стоит в режиме «только чтение».
 *
 * Простого «база отвечает» мало. После смены главного узла бывший главный ещё
 * несколько секунд отвечает на чтение, а запись отклоняет (ошибка 1290). Записи,
 * отпущенные в этот момент, получили бы отказ.
 */
export async function isDbWritable(queryRaw: DbRawQuery): Promise<boolean> {
    const rows = await queryRaw`SELECT @@global.read_only AS ro`;
    return !isReadOnlyAnswer(rows);
}
