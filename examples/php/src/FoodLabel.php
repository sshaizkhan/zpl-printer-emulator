<?php

declare(strict_types=1);

namespace FoodLabels;

use DateTimeImmutable;

/** Fills in labels/food-label.zpl. */
final class FoodLabel
{
    private const TEMPLATE = __DIR__ . '/../labels/food-label.zpl';

    /**
     * @param array{name: string, ingredients: string, days: int, price: string} $product
     *     See menu.json. Allergens are between two asterisks.
     */
    public static function create(array $product, DateTimeImmutable $made): string
    {
        $values = [
            'name' => $product['name'],
            // Allergens must stand out from the other ingredients
            'ingredients' => preg_replace_callback(
                '/\*([^*]+)\*/',
                static fn (array $match) => mb_strtoupper($match[1]),
                $product['ingredients'],
            ),
            'allergens' => self::describeAllergens($product['ingredients']),
            'useBy' => $made->modify("+{$product['days']} days")->format('d.m.Y'),
            'price' => $product['price'],
        ];
        return preg_replace_callback(
            '/\{\{(\w+)}}/',
            static fn (array $match) => self::escape($values[$match[1]]),
            file_get_contents(self::TEMPLATE),
        );
    }

    private static function describeAllergens(string $ingredients): string
    {
        preg_match_all('/\*([^*]+)\*/', $ingredients, $matches);
        $names = array_unique(array_map(mb_strtolower(...), $matches[1]));
        return $names ? 'Contains ' . implode(', ', $names) : 'No allergens';
    }

    /** ^ and ~ start a command, and _ starts a character code after ^FH. */
    private static function escape(string $text): string
    {
        return strtr($text, ['^' => '_5E', '~' => '_7E', '_' => '_5F']);
    }
}
