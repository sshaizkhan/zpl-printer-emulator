package main

import (
	"bufio"
	"fmt"
	"net"
	"strconv"
	"strings"
	"time"
)

// Printer is a Zebra printer in the network.
type Printer struct {
	Address string
	Timeout time.Duration
}

// Status is what the printer tells about itself.
type Status struct {
	Waiting int    // labels that it has received and not printed yet
	Problem string // why it does not print, or empty
}

// Connection is open until Close.
type Connection struct {
	net.Conn
	replies *bufio.Reader
	timeout time.Duration
}

// Open connects, and returns only if the printer answers. Nothing is printed if it fails.
func (p Printer) Open() (*Connection, Status, error) {
	conn, err := net.DialTimeout("tcp", p.Address, p.Timeout)
	if err != nil {
		return nil, Status{}, err
	}
	connection := &Connection{conn, bufio.NewReader(conn), p.Timeout}
	status, err := connection.send("~HS")
	if err != nil {
		conn.Close()
		return nil, Status{}, err
	}
	return connection, status, nil
}

// Print sends a label. The printer handles everything in order, so its reply to the ~HS after the label proves that
// it has the label. Without the reply, nobody knows: it can have all of the label, a part or nothing.
func (c *Connection) Print(zpl string) (Status, error) {
	return c.send(zpl + "~HS")
}

func (c *Connection) send(data string) (Status, error) {
	if err := c.SetDeadline(time.Now().Add(c.timeout)); err != nil {
		return Status{}, err
	}
	if _, err := c.Write([]byte(data)); err != nil {
		return Status{}, err
	}
	// The reply has three lines, each between STX and ETX
	var lines [3][]string
	for i := range lines {
		line, err := c.replies.ReadString('\x03')
		if err != nil {
			return Status{}, err
		}
		lines[i] = strings.Split(strings.Trim(line, "\r\n\x02\x03"), ",")
	}
	return parseStatus(lines[0], lines[1])
}

func parseStatus(first, second []string) (Status, error) {
	if len(first) < 5 || len(second) < 9 {
		return Status{}, fmt.Errorf("the reply to ~HS is too short: %q %q", first, second)
	}
	formats, err := strconv.Atoi(first[4])
	if err != nil {
		return Status{}, err
	}
	copies, err := strconv.Atoi(second[8]) // that are left of the label that is being printed
	if err != nil {
		return Status{}, err
	}
	status := Status{Waiting: formats + copies}
	switch {
	case first[1] == "1":
		status.Problem = "no paper"
	case first[2] == "1":
		status.Problem = "paused"
	case second[2] == "1":
		status.Problem = "head open"
	case second[3] == "1":
		status.Problem = "no ribbon"
	}
	return status, nil
}
