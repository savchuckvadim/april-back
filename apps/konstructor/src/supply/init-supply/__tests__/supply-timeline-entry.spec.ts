import {
    splitTimelineEntry,
    type SupplyTimelineEntry,
} from '../lib/supply-timeline-entry';
import { RPA_HEADER_PREFIX } from '../services/rpa-timeline-comment/lib/rpa-comment-helper.service';

const header = (title: string) => `${RPA_HEADER_PREFIX}${title}[/color][/b]`;
const section = (title: string, lines: number, line = '• Инфоблок') =>
    [header(title), ...Array.from({ length: lines }, () => line)].join('\n');

const entryOf = (description: string): SupplyTimelineEntry => ({
    key: 'v9001-c2',
    title: 'Поставка: Юрист',
    description,
});

describe('длинная запись ленты', () => {
    it('помещается в одну: остаётся как есть', () => {
        const entry = entryOf(section('Инфоблоки:', 3));

        expect(splitTimelineEntry(entry)).toEqual([entry]);
    });

    it('делится по разделам: ничего не теряется, у продолжений свои ключи и пометка', () => {
        const sections = [
            section('Комплект:', 2),
            section('Инфоблоки:', 4),
            section('Сервисы:', 4),
        ];

        const parts = splitTimelineEntry(entryOf(sections.join('\n\n')), 100);

        expect(parts.map(({ key, title }) => [key, title])).toEqual([
            ['v9001-c2', 'Поставка: Юрист'],
            ['v9001-c2-p2', 'Поставка: Юрист (продолжение)'],
            ['v9001-c2-p3', 'Поставка: Юрист (продолжение 2)'],
        ]);
        expect(parts.map(({ description }) => description)).toEqual(sections);
    });

    it('соседние короткие разделы остаются вместе', () => {
        const short = [section('А:', 1), section('Б:', 1), section('В:', 1)];
        const limit = short[0].length * 2 + 2;

        const parts = splitTimelineEntry(entryOf(short.join('\n\n')), limit);

        expect(parts.map(({ description }) => description)).toEqual([
            `${short[0]}\n\n${short[1]}`,
            short[2],
        ]);
    });

    it('раздел длиннее записи режется по строкам, заголовок повторяется', () => {
        const lines = Array.from({ length: 9 }, (_, i) => `• Инфоблок ${i}`);
        const description = [header('Инфоблоки:'), ...lines].join('\n');

        const parts = splitTimelineEntry(entryOf(description), 90);

        expect(parts.length).toBeGreaterThan(1);
        for (const part of parts) {
            expect(part.description.length).toBeLessThanOrEqual(90);
            expect(part.description.split('\n')[0]).toBe(header('Инфоблоки:'));
        }
        expect(
            parts.flatMap(({ description: text }) => text.split('\n').slice(1)),
        ).toEqual(lines);
    });
});
