import type { FC } from 'react';
import { StyleSheet, Text } from '@react-pdf/renderer';
import { PictureLine } from './pictures';
import { hasPictureRun, parseRichTextParagraphs } from './rich-text';
import { richTextRunStyle } from './rich-text-run.styles';
import { PdfStyle } from './style.util';

interface RichTextProps {
    text: string;
    /** Стиль абзаца (размер, цвет, выравнивание) */
    style: PdfStyle;
    accentColor: string;
    dangerColor: string;
    paragraphGap?: number;
}

/** Текст с разметкой `<color>/<bold>/<red>` и картинками по тегам, абзацами. */
export const RichText: FC<RichTextProps> = ({
    text,
    style,
    accentColor,
    dangerColor,
    paragraphGap = 6,
}) => {
    const { paragraph } = StyleSheet.create({
        paragraph: { marginBottom: paragraphGap },
    });
    const runStyle = richTextRunStyle({
        accent: accentColor,
        danger: dangerColor,
    });
    return (
        <>
            {parseRichTextParagraphs(text).map((runs, index) =>
                hasPictureRun(runs) ? (
                    <PictureLine
                        key={index}
                        runs={runs}
                        style={{ ...style, ...paragraph }}
                        runStyle={runStyle}
                    />
                ) : (
                    <Text key={index} style={[style, paragraph]}>
                        {runs.map((run, runIndex) => (
                            <Text key={runIndex} style={runStyle(run)}>
                                {run.text}
                            </Text>
                        ))}
                    </Text>
                ),
            )}
        </>
    );
};
