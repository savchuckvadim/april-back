import type { FC } from 'react';
import { Text, View } from '@react-pdf/renderer';
import { BrandLogo } from '../brand/BrandLogo';
import type { OfferPdfChromeProps } from '../document/offer-pdf-chrome';
import { strongAccent } from '../theme/theme-colors.util';
import { brandHeaderStyles } from './brand-header.styles';

export interface BrandHeaderProps extends OfferPdfChromeProps {
    /** Цвет логотипа Гаранта; по умолчанию — насыщенный акцент гаммы */
    logoColor?: string;
    /** Рядом — логотип Искры в своём цвете */
    iscraColor?: string;
    /** Дата справа; стиль, у которого справа картинка, её прячет */
    withDate?: boolean;
    /** Цвет компании и даты, когда под шапкой тёмная полоса */
    textColor?: string;
    /** Доля ряда под логотип и компанию, когда справа стоит украшение стиля */
    brandMaxWidth?: string;
}

/**
 * Шапка листа: логотип Гаранта (и Искры), наша компания, дата. Fixed —
 * повторяется на каждом листе; фон под ней рисует подложка стиля.
 */
export const BrandHeader: FC<BrandHeaderProps> = ({
    model,
    theme,
    logoColor,
    iscraColor,
    withDate = true,
    textColor,
    brandMaxWidth,
}) => {
    const styles = brandHeaderStyles(theme);
    const tint = textColor ? { color: textColor } : undefined;
    const logos = model.assets?.logos;
    const company = model.data.MyCompanyName || model.data.MyCompanyFullName;
    return (
        <View fixed style={styles.row}>
            <View
                style={
                    brandMaxWidth
                        ? [styles.brand, { maxWidth: brandMaxWidth }]
                        : styles.brand
                }
            >
                <BrandLogo
                    logo={logos?.garant}
                    color={logoColor ?? strongAccent(theme)}
                    height={18}
                />
                {iscraColor ? <View style={styles.logoGap} /> : null}
                {iscraColor ? (
                    <BrandLogo
                        logo={logos?.iscra}
                        color={iscraColor}
                        height={14}
                    />
                ) : null}
                {company ? (
                    <Text
                        style={tint ? [styles.company, tint] : styles.company}
                    >
                        {company}
                    </Text>
                ) : null}
            </View>
            {withDate ? (
                <Text style={tint ? [styles.date, tint] : styles.date}>
                    {model.meta.date}
                </Text>
            ) : null}
        </View>
    );
};
