<?php

declare(strict_types=1);

namespace FoodLabels;

use RuntimeException;

/** Sends labels to a Zebra printer in the network. */
final class LabelPrinter
{
    private const TIMEOUT = 5; // seconds

    public function __construct(private readonly string $host, private readonly int $port)
    {
    }

    /** Print a number of copies, or none if the printer is not ready. */
    public function print(string $zpl, int $copies = 1): void
    {
        $socket = @stream_socket_client("tcp://{$this->host}:{$this->port}", $code, $message, self::TIMEOUT);
        if (!$socket) {
            throw new RuntimeException("Cannot reach the printer: $message");
        }
        try {
            stream_set_timeout($socket, self::TIMEOUT);
            fwrite($socket, '~HS');
            $problems = self::findProblems(self::readStatus($socket));
            if ($problems) {
                throw new RuntimeException('The printer is not ready: ' . implode(', ', $problems));
            }
            $job = str_replace('^XZ', "^PQ$copies^XZ", $zpl);
            while ($job !== '') {
                $length = fwrite($socket, $job);
                if (!$length) {
                    throw new RuntimeException('The connection to the printer broke');
                }
                $job = substr($job, $length);
            }
        } finally {
            fclose($socket);
        }
    }

    /**
     * The reply to ~HS has three lines, each between STX and ETX.
     *
     * @param resource $socket
     * @return list<list<string>>
     */
    private static function readStatus($socket): array
    {
        $lines = [];
        while (count($lines) < 3) {
            $line = stream_get_line($socket, 1000, "\x03");
            if ($line === false || $line === '') {
                throw new RuntimeException('The printer does not answer');
            }
            $lines[] = explode(',', trim($line, "\r\n\x02"));
        }
        return $lines;
    }

    /**
     * @param list<list<string>> $status
     * @return list<string>
     */
    private static function findProblems(array $status): array
    {
        $flags = [
            'no paper' => $status[0][1],
            'paused' => $status[0][2],
            'head open' => $status[1][2],
            'no ribbon' => $status[1][3],
        ];
        return array_keys($flags, '1', true);
    }
}
