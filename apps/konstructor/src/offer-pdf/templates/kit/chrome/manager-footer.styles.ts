import { StyleSheet } from '@react-pdf/renderer';
import { A4 } from '../theme/offer-pdf-theme';
import { themedStyles } from '../theme/themed-styles';

/** Отступ строки менеджера от черты */
const LINE_GAP = 7;

export const managerFooterStyles = themedStyles(
    ({ colors, sizes, page, lineHeight, footer }) =>
        StyleSheet.create({
            footer: {
                fontSize: sizes.base,
                lineHeight,
                position: 'absolute',
                // своя черта стоит в подложке на месте: длинные контакты растут
                // от неё вниз, у остальных стилей подвал растёт вверх
                ...(footer?.ownLine
                    ? {
                          top:
                              A4.height -
                              page.edge -
                              sizes.base * lineHeight -
                              LINE_GAP,
                      }
                    : { bottom: page.edge }),
                left: page.paddingHorizontal,
                right: page.paddingHorizontal,
                minHeight: Math.ceil(sizes.xs * 1.5),
                paddingTop: LINE_GAP,
                // рамка — только у стиля, который её задал: у остальных вывод прежний
                ...(footer?.border
                    ? {
                          borderTopWidth: footer.border.width,
                          borderTopColor: footer.border.color,
                      }
                    : {}),
            },
            line: {
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: 1,
                backgroundColor: colors.accent,
            },
            manager: {
                fontSize: sizes.xs,
                color: colors.muted,
                maxWidth: '82%',
            },
            name: {
                fontWeight: 'bold',
                color: footer?.nameColor ?? colors.text,
            },
        }),
);
