import { auditLayout } from '../dev/layout-audit';
import type { LayoutNode } from '../lib/pdf-layout';

/**
 * Аудит отличает шапку листа от шапки таблицы: обе помечены `fixed`, но вторая
 * лежит внутри содержимого и повторяется вместе с таблицей.
 */
const text = (value: string, top: number, height = 12): LayoutNode => ({
    type: 'TEXT',
    box: { top, left: 0, width: 400, height },
    lines: [
        {
            string: value,
            // у каждого символа свой глиф: строка напечатана целиком
            runs: [
                {
                    glyphs: [...value].map(char => ({
                        codePoints: [char.codePointAt(0) ?? 0],
                    })),
                },
            ],
        },
    ],
});

const block = (
    top: number,
    height: number,
    children: LayoutNode[],
    fixed = false,
): LayoutNode => ({
    type: 'VIEW',
    props: fixed ? { fixed: true } : {},
    box: { top, left: 44, width: 507, height },
    children,
});

const documentWith = (...children: LayoutNode[]): LayoutNode => ({
    type: 'DOCUMENT',
    children: [
        {
            type: 'PAGE',
            box: { top: 0, left: 0, width: 595, height: 842 },
            style: { paddingTop: 92, paddingBottom: 66 },
            children,
        },
    ],
});

const header = block(26, 40, [text('ООО «Поставщик»', 0)], true);

/** Таблица: повторённая шапка и строка под ней */
const tableAt = (top: number): LayoutNode =>
    block(top, 200, [
        block(0, 30, [text('Комплект Альфа', 4)], true),
        block(30, 20, [text('Законодательство России', 4)]),
    ]);

describe('аудит раскладки: повторённая шапка таблицы', () => {
    it('считается содержимым: шапка листа меряется без неё, наложений нет', () => {
        const { pages, issues } = auditLayout(
            documentWith(header, tableAt(92)),
        );

        expect(issues).toEqual([]);
        expect(pages[0].headerBottom).toBe(26 + 12);
        expect(pages[0].contentTop).toBe(92 + 4);
        expect(pages[0].firstText).toBe('Комплект Альфа');
    });

    it('заезжает под шапку листа — аудит это находит', () => {
        const { issues } = auditLayout(documentWith(header, tableAt(26)));

        expect(issues.map(({ kind }) => kind)).toContain('header-overlap');
    });
});
