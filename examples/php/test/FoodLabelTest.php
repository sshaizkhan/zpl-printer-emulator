<?php

declare(strict_types=1);

namespace FoodLabels\Test;

use DateTimeImmutable;
use FoodLabels\FoodLabel;
use FoodLabels\LabelPrinter;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use RuntimeException;

final class FoodLabelTest extends TestCase
{
    private static Emulator $emulator;
    private static LabelPrinter $printer;

    public static function setUpBeforeClass(): void
    {
        self::$emulator = new Emulator('Food', ['width' => 60, 'height' => 40, 'unit' => '3', 'density' => '8']);
        self::$printer = new LabelPrinter('localhost', self::$emulator->port);
    }

    public static function tearDownAfterClass(): void
    {
        self::$emulator->remove();
    }

    protected function setUp(): void
    {
        self::$emulator->configure(['zplPaperOut' => false]);
        self::$emulator->clear();
    }

    /** Every product on the menu, so that a new one is tested too. */
    public static function products(): iterable
    {
        foreach (json_decode(file_get_contents(__DIR__ . '/../menu.json'), true) as $product) {
            yield $product['id'] => [$product];
        }
    }

    private static function zpl(array $changes = []): string
    {
        [$product] = iterator_to_array(self::products())['chicken-pesto'];
        return FoodLabel::create([...$product, ...$changes], new DateTimeImmutable('2026-12-30'));
    }

    public function testTheLabelLooksAsDesigned(): void
    {
        self::$printer->print(self::zpl());
        [$label] = self::$emulator->waitForLabels(1);
        self::$emulator->assertLooksLike($label, __DIR__ . '/labels/food-label.png');
    }

    #[DataProvider('products')]
    public function testNothingIsCutOff(array $product): void
    {
        self::assertSame([], self::$emulator->check(FoodLabel::create($product, new DateTimeImmutable())));
    }

    public function testATextThatDoesNotFitIsFound(): void
    {
        $zpl = self::zpl(['ingredients' => str_repeat('Sugar, salt, vinegar, ', 20)]);
        self::assertStringContainsString('does not fit in the 6 lines', self::$emulator->check($zpl)[0]);
    }

    public function testAllergensStandOut(): void
    {
        self::$printer->print(self::zpl(['ingredients' => '*Milk*, cocoa, *hazelnuts*, more *milk*']));
        $texts = Emulator::texts(self::$emulator->waitForLabels(1)[0]);
        self::assertContains('Ingredients: MILK, cocoa, HAZELNUTS, more MILK', $texts);
        self::assertContains('Contains milk, hazelnuts', $texts);
    }

    public function testTheUseByDateCanBeInTheNextYear(): void
    {
        self::$printer->print(self::zpl());
        self::assertContains('01.01.2027', Emulator::texts(self::$emulator->waitForLabels(1)[0]));
    }

    public function testEachCopyIsPrinted(): void
    {
        self::$printer->print(self::zpl(), 3);
        self::assertCount(3, self::$emulator->waitForLabels(3));
    }

    public function testANameCannotBreakTheLabel(): void
    {
        self::$printer->print(self::zpl(['name' => 'Soup ^XZ ~JA_1']));
        self::assertContains('Soup ^XZ ~JA_1', Emulator::texts(self::$emulator->waitForLabels(1)[0]));
    }

    public function testNothingIsPrintedWithoutPaper(): void
    {
        self::$emulator->configure(['zplPaperOut' => true]);
        try {
            self::$printer->print(self::zpl());
            self::fail('It was printed');
        } catch (RuntimeException $error) {
            self::assertSame('The printer is not ready: no paper', $error->getMessage());
        }
        self::$emulator->configure(['zplPaperOut' => false]);
        self::assertSame([], self::$emulator->labels());
    }

    public function testAPrinterThatIsSwitchedOffIsReported(): void
    {
        self::$emulator->stop();
        try {
            $this->expectException(RuntimeException::class);
            $this->expectExceptionMessage('Cannot reach the printer');
            self::$printer->print(self::zpl());
        } finally {
            self::$emulator->start();
        }
    }
}
