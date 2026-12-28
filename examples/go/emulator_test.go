package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"testing"
)

// Emulator has the parts of the emulator's HTTP API that the tests need. Each has a printer of its own.
type Emulator struct {
	t       *testing.T
	url     string
	Address string // for labels
}

// Label is a label that was printed.
type Label struct {
	ID     string
	ZPL    string
	Image  string
	Fields []struct{ Type, Data string }
}

// startEmulator adds a printer, which is removed after the test.
func startEmulator(t *testing.T) *Emulator {
	t.Helper()
	api := os.Getenv("EMULATOR_URL")
	if api == "" {
		api = "http://127.0.0.1:4000"
	}
	e := &Emulator{t: t}
	var added struct {
		Printer struct {
			ID   string
			Port json.Number
		}
	}
	e.call("POST", api+"/api/printers", "application/json", []byte(`{"name":"Pallets"}`), &added)
	e.url = api + "/api/printers/" + added.Printer.ID
	e.Address = "127.0.0.1:" + added.Printer.Port.String()
	t.Cleanup(func() { e.call("DELETE", e.url, "", nil, nil) })
	e.Configure(map[string]any{"width": "4", "height": "6"})
	e.Start()
	return e
}

func (e *Emulator) Configure(settings map[string]any) {
	e.t.Helper()
	body, err := json.Marshal(settings)
	if err != nil {
		e.t.Fatal(err)
	}
	e.call("POST", e.url+"/config", "application/json", body, nil)
}

func (e *Emulator) Start() { e.call("POST", e.url+"/tcp/start", "", nil, nil) }
func (e *Emulator) Stop()  { e.call("POST", e.url+"/tcp/stop", "", nil, nil) }

// Waiting tells how many labels a fault holds.
func (e *Emulator) Waiting() int {
	e.t.Helper()
	var status struct{ Waiting int }
	e.call("GET", e.url+"/status", "", nil, &status)
	return status.Waiting
}

// Labels returns the printed labels, oldest first.
func (e *Emulator) Labels() []Label {
	e.t.Helper()
	var labels []Label
	e.call("GET", e.url+"/labels", "", nil, &labels)
	slices.Reverse(labels)
	return labels
}

// WaitForLabels waits up to 10 seconds for this many labels.
func (e *Emulator) WaitForLabels(count int) {
	e.t.Helper()
	e.call("GET", fmt.Sprintf("%s/labels/wait?count=%d", e.url, count), "", nil, nil)
}

// Check returns what is wrong with a label, such as a barcode that a scanner cannot read.
func (e *Emulator) Check(zpl string) []struct{ Message string } {
	e.t.Helper()
	var result struct{ Problems []struct{ Message string } }
	e.call("POST", e.url+"/check", "text/plain", []byte(zpl), &result)
	return result.Problems
}

// AssertLooksLike compares a label with a reference image, and saves it if it looks different.
func (e *Emulator) AssertLooksLike(label Label, file string) {
	e.t.Helper()
	reference, err := os.ReadFile(file)
	if err != nil {
		e.t.Fatal(err)
	}
	var result struct{ Match bool }
	e.call("POST", e.url+"/labels/"+label.ID+"/compare", "image/png", reference, &result)
	if result.Match {
		return
	}
	image, err := base64.StdEncoding.DecodeString(label.Image[strings.Index(label.Image, ",")+1:])
	if err != nil {
		e.t.Fatal(err)
	}
	if err := os.WriteFile("label.actual.png", image, 0o644); err != nil {
		e.t.Fatal(err)
	}
	e.t.Errorf("The label in label.actual.png does not look like %s", file)
}

func (e *Emulator) call(method, url, contentType string, body []byte, result any) {
	e.t.Helper()
	request, err := http.NewRequest(method, url, bytes.NewReader(body))
	if err != nil {
		e.t.Fatal(err)
	}
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		e.t.Fatalf("The emulator does not run: %v", err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		e.t.Fatal(err)
	}
	if response.StatusCode >= 400 {
		e.t.Fatalf("%s %s: %s", method, url, data)
	}
	if result != nil {
		if err := json.Unmarshal(data, result); err != nil {
			e.t.Fatal(err)
		}
	}
}
