<?php

// Usage: php bin/print.php <product> [copies] [host] [port]

declare(strict_types=1);

use FoodLabels\FoodLabel;
use FoodLabels\LabelPrinter;

require __DIR__ . '/../vendor/autoload.php';

[, $id, $copies, $host, $port] = $argv + [1 => '', 2 => '1', 3 => 'localhost', 4 => '9100'];
$menu = array_column(json_decode(file_get_contents(__DIR__ . '/../menu.json'), true), null, 'id');
if (!isset($menu[$id])) {
    fwrite(STDERR, 'Choose a product: ' . implode(', ', array_keys($menu)) . "\n");
    exit(1);
}
try {
    $zpl = FoodLabel::create($menu[$id], new DateTimeImmutable());
    (new LabelPrinter($host, (int) $port))->print($zpl, (int) $copies);
    echo "$copies labels sent\n";
} catch (RuntimeException $error) {
    fwrite(STDERR, "Nothing was printed: {$error->getMessage()}\n");
    exit(1);
}
