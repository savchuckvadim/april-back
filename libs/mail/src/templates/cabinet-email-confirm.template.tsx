import React from 'react';

import {
    Body,
    Button,
    Container,
    Head,
    Heading,
    Html,
    Preview,
    Section,
    Tailwind,
    Text,
} from '@react-email/components';

export interface CabinetEmailConfirmTemplateProps {
    name: string;
    url: string;
    /** Срок ссылки по-русски: «до 14 ноября, 18:00 (МСК)». */
    expiresLabel: string;
}

const TITLE = 'Подтвердите почту';

/**
 * Письмо кабинета клиента April: ссылка подтверждения почты. Ведёт на
 * страницу сайта кабинета, подтверждает кнопка на ней; ссылка одноразовая,
 * срок — в тексте.
 */
export function CabinetEmailConfirmTemplate({
    name,
    url,
    expiresLabel,
}: CabinetEmailConfirmTemplateProps) {
    return (
        <Tailwind>
            <Html>
                <Head />
                <Body className="bg-gray-50 font-sans">
                    <Preview>{TITLE}</Preview>
                    <Container className="mx-auto my-10 max-w-[520px] rounded-lg bg-white p-8">
                        <Heading className="text-xl font-semibold text-gray-900">
                            {TITLE}
                        </Heading>
                        <Text className="text-gray-700">
                            {name ? `${name}, здравствуйте!` : 'Здравствуйте!'}
                        </Text>
                        <Text className="text-gray-700">
                            Этот адрес указан в кабинете April вашей
                            организации. Подтвердите, что он ваш: на него будут
                            приходить письма от April.
                        </Text>
                        <Section className="my-6 text-center">
                            <Button
                                href={url}
                                className="rounded-md bg-blue-600 px-6 py-3 text-sm font-medium text-white"
                            >
                                Подтвердить почту
                            </Button>
                        </Section>
                        <Text className="text-sm text-gray-500">
                            Ссылка одноразовая и действует {expiresLabel}. Если
                            кнопка не открывается, скопируйте адрес в браузер:
                            <br />
                            {url}
                        </Text>
                        <Text className="text-sm text-gray-500">
                            Если вы не ждали этого письма, просто не открывайте
                            ссылку.
                        </Text>
                        <Text className="mt-6 text-xs text-gray-400">
                            © {new Date().getFullYear()} April
                        </Text>
                    </Container>
                </Body>
            </Html>
        </Tailwind>
    );
}
