/**
 * Дата из 1С: модуль бухгалтера шлёт `yyyy-MM-dd`. Колонка — `date`, время
 * не нужно, поэтому дата кладётся полночью UTC. Пусто или мусор — null.
 */
export const parseOnecDate = (
    value: string | null | undefined,
): Date | null => {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((value ?? '').trim());
    if (!match) {
        return null;
    }
    const date = new Date(
        Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
    );
    return Number.isNaN(date.getTime()) ? null : date;
};
