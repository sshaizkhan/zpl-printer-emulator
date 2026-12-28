package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

// site is a warehouse with its print service and printer. The test decides when the service does its next step.
type site struct {
	t         *testing.T
	emulator  *Emulator
	warehouse *Warehouse
	service   *Service
	url       string
}

func openSite(t *testing.T) *site {
	t.Helper()
	layout, err := os.ReadFile(layoutFile)
	if err != nil {
		t.Fatal(err)
	}
	s := &site{t: t, emulator: startEmulator(t)}
	if s.warehouse, err = openWarehouse(filepath.Join(t.TempDir(), "warehouse.db"), string(layout)); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.warehouse.db.Close() })
	s.startService()
	server := httptest.NewServer(s.warehouse.handler())
	t.Cleanup(server.Close)
	s.url = server.URL
	t.Cleanup(func() {
		if t.Failed() {
			t.Logf("Jobs: %+v", s.jobs())
			t.Logf("The printer holds %d labels, and has printed %v", s.emulator.Waiting(), s.printed())
		}
	})
	return s
}

func (s *site) startService() {
	s.t.Helper()
	var err error
	if s.service, err = startService(s.warehouse, Printer{s.emulator.Address, 10 * time.Second}); err != nil {
		s.t.Fatal(err)
	}
}

func readOrder(t *testing.T) string {
	t.Helper()
	order, err := os.ReadFile("order.json")
	if err != nil {
		t.Fatal(err)
	}
	return string(order)
}

func (s *site) post(path, body string) (int, []byte) {
	s.t.Helper()
	response, err := http.Post(s.url+path, "application/json", strings.NewReader(body))
	if err != nil {
		s.t.Fatal(err)
	}
	defer response.Body.Close()
	var answer bytes.Buffer
	if _, err := answer.ReadFrom(response.Body); err != nil {
		s.t.Fatal(err)
	}
	return response.StatusCode, answer.Bytes()
}

// release sends a shipment as the ERP does.
func (s *site) release(order string, wantStatus int) []Job {
	s.t.Helper()
	status, answer := s.post("/shipments", order)
	if status != wantStatus {
		s.t.Fatalf("The warehouse answered %d: %s", status, answer)
	}
	var jobs []Job
	if status < 400 {
		if err := json.Unmarshal(answer, &jobs); err != nil {
			s.t.Fatal(err)
		}
	}
	return jobs
}

// releaseOne releases a shipment with only the first pallet of the order.
func (s *site) releaseOne() Job {
	s.t.Helper()
	var shipment Shipment
	if err := json.Unmarshal([]byte(readOrder(s.t)), &shipment); err != nil {
		s.t.Fatal(err)
	}
	shipment.Pallets = shipment.Pallets[:1]
	jobs, _, err := s.warehouse.Release(shipment)
	if err != nil {
		s.t.Fatal(err)
	}
	return jobs[0]
}

func (s *site) jobs() []Job {
	s.t.Helper()
	jobs, err := s.warehouse.Jobs()
	if err != nil {
		s.t.Fatal(err)
	}
	return jobs
}

func (s *site) work() *Job {
	s.t.Helper()
	job, err := s.service.Work()
	if err != nil {
		s.t.Fatal(err)
	}
	return job
}

// workUntilPrinted works until this many jobs are printed.
func (s *site) workUntilPrinted(count int) {
	s.t.Helper()
	for end := time.Now().Add(20 * time.Second); time.Now().Before(end); s.work() {
		printed := 0
		for _, job := range s.jobs() {
			if job.Status == "printed" {
				printed++
			}
		}
		if printed == count {
			return
		}
	}
	s.t.Fatalf("Not all of %d jobs were printed", count)
}

func (s *site) assertJob(index int, status, reason string, attempts int) {
	s.t.Helper()
	job := s.jobs()[index]
	if job.Status != status || !strings.HasPrefix(job.Reason, reason) || job.Attempts != attempts {
		s.t.Fatalf("Job %s is %s (%q) after %d attempts, not %s (%q) after %d",
			job.ID, job.Status, job.Reason, job.Attempts, status, reason, attempts)
	}
}

// printed returns the SSCC on each printed label. The emulator reads it from the ZPL, not from the bars.
func (s *site) printed() []string {
	s.t.Helper()
	ssccs := []string{}
	for _, label := range s.emulator.Labels() {
		for _, field := range label.Fields {
			if sscc, ok := strings.CutPrefix(field.Data, "(00)"); ok && field.Type == "code128" {
				ssccs = append(ssccs, sscc)
			}
		}
	}
	return ssccs
}

func (s *site) assertPrinted(jobs ...Job) {
	s.t.Helper()
	want := []string{}
	for _, job := range jobs {
		want = append(want, job.SSCC)
	}
	if printed := s.printed(); !reflect.DeepEqual(printed, want) {
		s.t.Fatalf("The labels have the SSCCs %v, not %v", printed, want)
	}
}

func TestEveryPalletGetsALabelWithItsSSCC(t *testing.T) {
	s := openSite(t)
	jobs := s.release(readOrder(t), http.StatusCreated)
	if len(jobs) != 3 || jobs[0].ID != "SHP-1001-1" || jobs[0].SSCC != "340123450000050012" {
		t.Fatalf("Other jobs than expected: %+v", jobs)
	}

	s.workUntilPrinted(3)
	s.assertPrinted(jobs...)
	labels := s.emulator.Labels()
	for _, label := range labels {
		if problems := s.emulator.Check(label.ZPL); len(problems) > 0 {
			t.Errorf("The label has problems: %v", problems)
		}
	}
	// The same pallet as in the test of the Java example
	s.emulator.AssertLooksLike(labels[0], "../java/src/test/labels/pallet-label.png")
}

func TestAHeldLabelIsPrintedOnceAfterTheRefill(t *testing.T) {
	s := openSite(t)
	jobs := s.release(readOrder(t), http.StatusCreated)
	s.workUntilPrinted(1)

	s.emulator.Configure(map[string]any{"zplPaperOut": true})
	s.work()
	s.work() // only asks again
	s.assertJob(1, "accepted", "no paper", 1)
	s.assertJob(2, "new", "", 0) // the printer has nothing of it
	if waiting := s.emulator.Waiting(); waiting != 1 {
		t.Fatalf("The printer holds %d labels", waiting)
	}
	s.assertPrinted(jobs[0])

	// The ERP repeats itself while the label is held
	again := s.release(readOrder(t), http.StatusOK)
	for i := range jobs {
		if again[i].ID != jobs[i].ID || again[i].SSCC != jobs[i].SSCC {
			t.Fatalf("The repeated shipment has other jobs: %+v", again)
		}
	}

	s.emulator.Configure(map[string]any{"zplPaperOut": false})
	s.workUntilPrinted(3)
	s.release(readOrder(t), http.StatusOK)
	if job := s.work(); job != nil {
		t.Fatalf("There is still work: %+v", job)
	}
	s.assertPrinted(jobs...)
}

func TestShipmentsThatArriveAtTheSameTimeAreReleasedOnce(t *testing.T) {
	s := openSite(t)
	var shipment Shipment
	if err := json.Unmarshal([]byte(readOrder(t)), &shipment); err != nil {
		t.Fatal(err)
	}
	var group sync.WaitGroup
	news := make(chan bool, 10)
	for range cap(news) {
		group.Go(func() {
			_, isNew, err := s.warehouse.Release(shipment)
			if err != nil {
				t.Error(err)
			}
			news <- isNew
		})
	}
	group.Wait()
	close(news)
	count := 0
	for isNew := range news {
		if isNew {
			count++
		}
	}
	if count != 1 || len(s.jobs()) != 3 {
		t.Fatalf("%d releases were new, and there are %d jobs", count, len(s.jobs()))
	}
}

func TestOrdersThatCannotBeReleasedLeaveNothingBehind(t *testing.T) {
	s := openSite(t)
	order := readOrder(t)
	for _, change := range [][2]string{
		{"04012345678901", "04012345678902"}, // the check digit of the last pallet
		{`"0007"`, `"^XZ"`},
		{"2028-01-31", "2028-02-31"},
		{`"cases": 7`, `"cases": 0`},
		{`"cases": 7`, `"boxes": 7`},
		{"SHP-1001", ""},
	} {
		s.release(strings.Replace(order, change[0], change[1], 1), http.StatusBadRequest)
	}
	if jobs := s.jobs(); len(jobs) > 0 {
		t.Fatalf("There are jobs: %+v", jobs)
	}

	jobs := s.release(order, http.StatusCreated)
	if jobs[0].SSCC != "340123450000050012" {
		t.Errorf("A refused order has used up numbers: %s", jobs[0].SSCC)
	}
	s.release(strings.Replace(order, `"cases": 7`, `"cases": 8`, 1), http.StatusConflict)
}

func TestAJobIsTriedAgainIfNothingOfItWasSent(t *testing.T) {
	s := openSite(t)
	job := s.releaseOne()

	s.emulator.Stop()
	s.work()
	s.assertJob(0, "new", "not sent", 0)
	s.emulator.Start()

	s.emulator.Configure(map[string]any{"tcpNoReply": true})
	s.service.printer.Timeout = 200 * time.Millisecond
	s.work()
	s.assertJob(0, "new", "not sent", 0)
	s.emulator.Configure(map[string]any{"tcpNoReply": false})

	s.startService() // with its usual timeout
	s.workUntilPrinted(1)
	s.assertJob(0, "printed", "", 1)
	s.assertPrinted(job)
}

// The connection breaks twice. The service sees the same both times, but only one label was printed.
func TestWithoutAReplyNobodyKnowsWhetherTheLabelWasPrinted(t *testing.T) {
	for name, test := range map[string]struct {
		arrives   func(zpl string) int // bytes of the label
		isPrinted bool
		decision  string
	}{
		"only the reply is lost":    {func(zpl string) int { return len(zpl) }, true, "printed"},
		"half of the label is lost": {func(zpl string) int { return len(zpl) / 2 }, false, "reprint"},
	} {
		t.Run(name, func(t *testing.T) {
			s := openSite(t)
			s.releaseOne()
			job := s.jobs()[0]
			s.emulator.Configure(map[string]any{"tcpDropAfter": len("~HS") + test.arrives(job.zpl)})
			s.work()
			s.assertJob(0, "uncertain", "no reply after the label was sent", 1)
			s.emulator.Configure(map[string]any{"tcpDropAfter": 0})

			// It is not sent again by itself, also not when the ERP repeats the shipment
			s.releaseOne()
			if next := s.work(); next != nil {
				t.Fatalf("The service goes on with %+v", next)
			}
			if test.isPrinted {
				s.emulator.WaitForLabels(1)
				s.assertPrinted(job)
			} else {
				s.assertPrinted()
			}

			// A person has looked at the pallet
			if status, answer := s.post("/jobs/"+job.ID+"/"+test.decision, ""); status != http.StatusNoContent {
				t.Fatalf("The warehouse answered %d: %s", status, answer)
			}
			s.workUntilPrinted(1)
			s.assertPrinted(job)
			if status, _ := s.post("/jobs/"+job.ID+"/reprint", ""); status != http.StatusConflict {
				t.Errorf("A printed label can be printed again: %d", status)
			}
		})
	}
}

func TestALabelIsUncertainIfThePrinterIsSwitchedOffWithIt(t *testing.T) {
	s := openSite(t)
	s.releaseOne()
	s.emulator.Configure(map[string]any{"zplPaperOut": true})
	s.work()
	s.assertJob(0, "accepted", "no paper", 1)

	s.emulator.Stop()
	s.work()
	s.assertJob(0, "uncertain", "no reply while the printer had the label", 1)
}

func TestALabelIsUncertainIfTheServiceStopsWhileItSends(t *testing.T) {
	s := openSite(t)
	s.releaseOne()
	job := s.jobs()[0]
	if err := s.warehouse.move(&job, "sending", ""); err != nil { // the last thing that it did
		t.Fatal(err)
	}

	s.startService()
	s.assertJob(0, "uncertain", "the service stopped", 1)
	if next := s.work(); next != nil {
		t.Fatalf("The service goes on with %+v", next)
	}
}
