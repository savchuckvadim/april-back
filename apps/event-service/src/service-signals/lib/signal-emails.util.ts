import { SIGNAL_EMAIL_LABELS } from '../consts/service-signals.const';
import { stripBbCodes } from './signal-text.util';

const EMAIL = /[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:".]{2,}/g;

/** Значение строки «подпись: значение»; `null` — подпись другая. */
const valueOf = (line: string, label: string): string | null => {
    const text = line.trim();
    if (!text.toLowerCase().startsWith(label.toLowerCase())) return null;
    const rest = text.slice(label.length).trimStart();
    return rest.startsWith(':') ? rest.slice(1) : null;
};

/**
 * Почта пользователя из описания задачи. Логином бывает и не почта —
 * берутся только похожие на адрес значения.
 */
export const extractEmails = (description: string): string[] => {
    const lines = stripBbCodes(description).split(/\r\n|\r|\n/);
    const found = SIGNAL_EMAIL_LABELS.flatMap(label =>
        lines.flatMap(line => valueOf(line, label)?.match(EMAIL) ?? []),
    );
    return [...new Set(found.map(email => email.toLowerCase()))];
};
