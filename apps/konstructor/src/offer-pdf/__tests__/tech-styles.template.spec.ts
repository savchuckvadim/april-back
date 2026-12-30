jest.mock('@react-pdf/renderer', () =>
    jest
        .requireActual<
            typeof import('./helpers/react-pdf.mock')
        >('./helpers/react-pdf.mock')
        .createReactPdfMock(),
);

import type { ReactNode } from 'react';
import { CONSTELLATION_ASSETS } from '../templates/constellation/constellation.theme';
import { constellationTemplate } from '../templates/constellation/constellation.template';
import {
    facePaths,
    linksPath,
    netOf,
    SHEET_NODES,
    type NetNode,
} from '../templates/constellation/lib/constellation-net.util';
import { DIGIT_THEME } from '../templates/digit/digit.theme';
import { digitTemplate } from '../templates/digit/digit.template';
import {
    CIRCUIT_SEGMENTS,
    starPath,
} from '../templates/digit/lib/digit-print.util';
import { HALO_THEME } from '../templates/halo/halo.theme';
import { TECH_SLOGAN } from '../templates/kit/brand/tech-slogan';
import { managerFooterStyles } from '../templates/kit/chrome/manager-footer.styles';
import { GARANT_PROMO } from '../templates/kit/promo/garant-promo';
import { A4 } from '../templates/kit/theme/offer-pdf-theme';
import { OFFER_PDF_TEMPLATES } from '../templates/offer-pdf-template.registry';
import type { OfferPdfTemplate } from '../templates/offer-pdf-template.interface';
import {
    PULSE_AMBER,
    PULSE_ASSETS,
    PULSE_THEME,
} from '../templates/pulse/pulse.theme';
import { pulseTemplate } from '../templates/pulse/pulse.template';
import {
    PULSE_BOX,
    PULSE_LINE,
    PULSE_PATH,
} from '../templates/pulse/lib/pulse-line.util';
import { createOfferPdfModelFixture } from './fixtures/offer-pdf-model.fixture';
import {
    expandHost,
    flattenHost,
    hostText,
    type HostNode,
} from './helpers/host-tree';
import { collectTexts } from './helpers/react-pdf.mock';

const renderStyle = (template: OfferPdfTemplate): ReactNode =>
    template.render(
        createOfferPdfModelFixture({ templateCode: template.code }),
    );

const pagesOf = (template: OfferPdfTemplate): HostNode[] =>
    flattenHost(expandHost(renderStyle(template))).filter(
        ({ type }) => type === 'PAGE',
    );

/** Свойство стиля узла: сам объект или массив, где важнее последний */
const styleOf = (node: HostNode, name: string): unknown =>
    [node.props.style]
        .flat()
        .reduce<unknown>(
            (found, style) =>
                (style as Record<string, unknown> | undefined)?.[name] ?? found,
            undefined,
        );

describe.each([digitTemplate, constellationTemplate, pulseTemplate])(
    '«$name» — стиль на тему «Современные технологии»',
    template => {
        it('титульник с надписью темы, страница о системе, письмо и цена', () => {
            const text = collectTexts(renderStyle(template)).join('\n');
            expect(text.replace(/\n/g, ' ')).toContain(TECH_SLOGAN);
            expect(text).toContain('ИНН 3664098765');
            expect(text.indexOf(GARANT_PROMO.title)).toBeLessThan(
                text.indexOf('Здравствуйте, Иван Петрович!'),
            );
            expect(text).toContain('145 500,00');
        });
    },
);

describe('картинки стилей', () => {
    it('«Цифра» вся вектором, у «Созвездия» и «Импульса» по одной обложке', () => {
        expect(digitTemplate.assets ?? []).toEqual([]);
        expect(constellationTemplate.assets).toEqual([
            CONSTELLATION_ASSETS.cover,
        ]);
        expect(pulseTemplate.assets).toEqual([PULSE_ASSETS.cover]);
    });

    it('«Импульс» без картинки: лист всё равно тёмный, тёмного текста на нём нет', () => {
        const [cover] = pagesOf(pulseTemplate);
        const nodes = flattenHost(cover.children);
        expect(
            nodes.some(
                node =>
                    styleOf(node, 'backgroundColor') ===
                        PULSE_THEME.colors.coverPaper &&
                    styleOf(node, 'height') === A4.height,
            ),
        ).toBe(true);
        const colors = nodes
            .filter(node => node.type === 'TEXT' && hostText(node).trim())
            .map(node => styleOf(node, 'color'));
        expect(new Set(colors)).toEqual(new Set(['#FFFFFF', PULSE_AMBER]));
    });
});

describe('градиенты рисунков', () => {
    // react-pdf берёт из рисунка только первый набор Defs, прямо под <Svg>:
    // заливка из второго набора молча не печатается
    it.each(OFFER_PDF_TEMPLATES)(
        '«$name»: у каждой заливки url(#…) градиент в своём рисунке',
        template => {
            const drawings = pagesOf(template)
                .flatMap(page => flattenHost(page.children))
                .filter(({ type }) => type === 'SVG');
            for (const drawing of drawings) {
                const defs = drawing.children.find(
                    (child): child is HostNode =>
                        typeof child !== 'string' && child.type === 'DEFS',
                );
                const known = (defs?.children ?? []).flatMap(child =>
                    typeof child === 'string'
                        ? []
                        : [`url(#${String(child.props.id)})`],
                );
                const used = flattenHost(drawing.children).flatMap(
                    ({ props: { fill } }) =>
                        typeof fill === 'string' && fill.startsWith('url(')
                            ? [fill]
                            : [],
                );
                expect(known).toEqual(expect.arrayContaining(used));
            }
        },
    );
});

describe('шапка листа', () => {
    const headerText = (template: OfferPdfTemplate): HostNode | undefined => {
        // второй лист — страница о системе: первый с шапкой
        const [, sheet] = pagesOf(template);
        return flattenHost(sheet.children).find(
            node =>
                node.type === 'TEXT' &&
                hostText(node).includes('Гарант-Сервис Воронеж'),
        );
    };

    it('на тёмной капсуле «Импульса» название компании белое', () => {
        const company = headerText(pulseTemplate);
        expect(company && styleOf(company, 'color')).toBe('#FFFFFF');
    });

    it('у светлых стилей — цветом текста', () => {
        const company = headerText(digitTemplate);
        expect(company && styleOf(company, 'color')).toBe(
            DIGIT_THEME.colors.text,
        );
    });

    it.each([digitTemplate, constellationTemplate])(
        '«$name»: длинное название не заходит под украшение справа',
        template => {
            const [, sheet] = pagesOf(template);
            const widths = flattenHost(sheet.children)
                .map(node => styleOf(node, 'maxWidth'))
                .filter(value => value === '61%' || value === '64%');
            expect(widths).toHaveLength(1);
        },
    );
});

describe('подвал со своей чертой', () => {
    const footerOf = (theme: Parameters<typeof managerFooterStyles>[0]) =>
        managerFooterStyles(theme).footer as {
            top?: number;
            bottom?: number;
            paddingTop: number;
        };

    it.each([DIGIT_THEME, PULSE_THEME])(
        '$code: строка менеджера стоит под чертой и растёт от неё вниз',
        theme => {
            const { top, bottom, paddingTop } = footerOf(theme);
            expect(bottom).toBeUndefined();
            // черта «Импульса» и дорожка «Цифры» лежат на одной высоте
            expect((top ?? 0) + paddingTop).toBeGreaterThan(PULSE_LINE.y);
            expect((top ?? 0) + paddingTop).toBeLessThan(PULSE_LINE.y + 5);
        },
    );

    it('у остальных стилей подвал по-прежнему стоит на нижнем поле', () => {
        const { top, bottom } = footerOf(HALO_THEME);
        expect(top).toBeUndefined();
        expect(bottom).toBe(HALO_THEME.page.edge);
    });
});

describe('рисунки стилей', () => {
    it('сеть «Созвездия»: ближние узлы связаны один раз, все грани разложены по цветам', () => {
        const net = netOf(SHEET_NODES);
        const keys = net.links.map(link => [...link].sort().join('-'));
        expect(new Set(keys).size).toBe(net.links.length);
        for (const [from, to] of net.links) expect(from).not.toBe(to);
        // в связях участвует каждый узел: одиноких точек в углу листа нет
        expect(new Set(net.links.flat()).size).toBe(SHEET_NODES.length);
        const corners = facePaths(SHEET_NODES, net, 3).join(' ').match(/Z/g);
        expect(corners).toHaveLength(net.faces.length);
    });

    it('далёкие узлы не соединяются', () => {
        const nodes: NetNode[] = [
            [0, 0],
            [10, 0],
            [0, 10],
            [500, 500],
        ];
        const net = netOf(nodes);
        expect(net.links).toHaveLength(3);
        expect(net.faces).toHaveLength(1);
        expect(linksPath(nodes, net)).not.toContain('500');
    });

    it('линия импульса не выходит из своей полосы, полоса ниже текста листа', () => {
        const heights = [...PULSE_PATH.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map(
            ([, y]) => Number(y),
        );
        const half = PULSE_LINE.width / 2;
        expect(Math.min(...heights) - half).toBeGreaterThanOrEqual(
            PULSE_BOX.top,
        );
        expect(Math.max(...heights) + half).toBeLessThanOrEqual(
            PULSE_BOX.top + PULSE_BOX.height,
        );
        expect(PULSE_BOX.top).toBeGreaterThan(
            A4.height - PULSE_THEME.page.paddingBottom,
        );
    });

    it('дорожки «Цифры» красятся по отрезкам, звезда — замкнутый контур', () => {
        for (const { d, color } of CIRCUIT_SEGMENTS) {
            expect(d).toMatch(/^M\d+ \d+ L\d+ \d+$/);
            expect(color).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
        }
        expect(starPath({ x: 10, y: 10, r: 10 })).toMatch(
            /^M10 0 L12\.2 7\.8 .* Z$/,
        );
    });
});
