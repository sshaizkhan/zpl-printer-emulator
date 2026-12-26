<?php

declare(strict_types=1);

namespace FoodLabels\Test;

use PHPUnit\Framework\Assert;

/** The parts of the emulator's HTTP API that the tests need, for a printer of their own. */
final class Emulator
{
    private const URL = 'http://localhost:4000/api/printers';

    public readonly int $port;
    private readonly string $id;

    public function __construct(string $name, array $settings)
    {
        $printer = $this->call('POST', '', ['name' => $name])['printer'];
        $this->id = "/{$printer['id']}";
        $this->port = (int) $printer['port'];
        $this->configure($settings);
        $this->start();
    }

    public function remove(): void
    {
        $this->call('DELETE', $this->id);
    }

    public function configure(array $settings): void
    {
        $this->call('POST', "$this->id/config", $settings);
    }

    public function start(): void
    {
        $this->call('POST', "$this->id/tcp/start");
    }

    public function stop(): void
    {
        $this->call('POST', "$this->id/tcp/stop");
    }

    public function clear(): void
    {
        $this->call('DELETE', "$this->id/labels");
    }

    /** The printed labels, oldest first. */
    public function labels(): array
    {
        return array_reverse($this->call('GET', "$this->id/labels"));
    }

    /** Waits up to 10 seconds. */
    public function waitForLabels(int $count): array
    {
        return array_reverse($this->call('GET', "$this->id/labels/wait?count=$count"));
    }

    /** What is wrong with the ZPL, such as a text that is cut off. */
    public function check(string $zpl): array
    {
        return array_column($this->call('POST', "$this->id/check", $zpl, 'text/plain')['problems'], 'message');
    }

    /** Compares with a reference image, or replaces it if UPDATE_LABELS is set. */
    public function assertLooksLike(array $label, string $file): void
    {
        $image = self::decode($label['image']);
        if (getenv('UPDATE_LABELS')) {
            file_put_contents($file, $image);
        }
        $path = "$this->id/labels/{$label['id']}/compare";
        $result = $this->call('POST', $path, file_get_contents($file), 'image/png');
        if (!$result['match']) {
            file_put_contents(str_replace('.png', '.actual.png', $file), $image);
            if ($result['diff']) {
                file_put_contents(str_replace('.png', '.diff.png', $file), self::decode($result['diff']));
            }
        }
        Assert::assertTrue($result['match'], "The label does not look like $file");
    }

    public static function texts(array $label): array
    {
        return array_column(array_filter($label['fields'], static fn ($field) => $field['type'] === 'text'), 'data');
    }

    private static function decode(string $dataUrl): string
    {
        return base64_decode(explode(',', $dataUrl)[1]);
    }

    private function call(string $method, string $path, array|string $body = '', string $type = 'application/json'): array
    {
        $options = [
            'method' => $method,
            'header' => "Content-Type: $type",
            'content' => is_array($body) ? json_encode($body) : $body,
            'ignore_errors' => true, // so that the answer tells what went wrong
        ];
        $answer = file_get_contents(self::URL . $path, false, stream_context_create(['http' => $options]));
        Assert::assertNotFalse($answer, 'The emulator does not run at localhost:4000');
        Assert::assertMatchesRegularExpression('/ 2\d\d /', $http_response_header[0], "$method $path: $answer");
        return json_decode($answer, true);
    }
}
