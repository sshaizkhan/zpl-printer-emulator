package main

import (
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"

	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var schema string

var (
	shipmentNumber = regexp.MustCompile(`^[A-Za-z0-9-]{1,30}$`)
	gtin           = regexp.MustCompile(`^\d{14}$`)
	batch          = regexp.MustCompile(`^[A-Za-z0-9./-]{1,20}$`) // what the barcode may hold

	errInvalid  = errors.New("invalid")
	errConflict = errors.New("conflict")
)

// Shipment is what the ERP releases. Its number identifies it, however often the ERP sends it.
type Shipment struct {
	Number  string   `json:"shipment"`
	Pallets []Pallet `json:"pallets"`
}

// Job is the label of one pallet.
type Job struct {
	ID       string `json:"id"`
	SSCC     string `json:"sscc"`
	Status   string `json:"status"`
	Reason   string `json:"reason"`
	Attempts int    `json:"attempts"`
	zpl      string
}

// Warehouse gives each pallet its SSCC, and knows what has become of its label.
type Warehouse struct {
	db     *sql.DB
	layout string
}

func openWarehouse(file, layout string) (*Warehouse, error) {
	db, err := sql.Open("sqlite", file)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // so that transactions wait for each other
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	return &Warehouse{db, layout}, nil
}

func (s Shipment) validate() error {
	if !shipmentNumber.MatchString(s.Number) {
		return fmt.Errorf("%w: shipment number %q", errInvalid, s.Number)
	}
	if len(s.Pallets) == 0 {
		return fmt.Errorf("%w: no pallets", errInvalid)
	}
	for i, pallet := range s.Pallets {
		switch {
		case !gtin.MatchString(pallet.GTIN) || checkDigit(pallet.GTIN[:13]) != pallet.GTIN[13:]:
			return fmt.Errorf("%w: GTIN %q of pallet %d", errInvalid, pallet.GTIN, i+1)
		case !batch.MatchString(pallet.Batch):
			return fmt.Errorf("%w: batch %q of pallet %d", errInvalid, pallet.Batch, i+1)
		case pallet.Cases < 1:
			return fmt.Errorf("%w: pallet %d has no cases", errInvalid, i+1)
		}
	}
	return nil
}

// Release makes a job for each pallet. Either all are saved with their SSCCs, or nothing is.
// A shipment that is already there gets no new jobs: isNew is false, and the jobs are those of the first time.
func (w *Warehouse) Release(shipment Shipment) (jobs []Job, isNew bool, err error) {
	if err := shipment.validate(); err != nil {
		return nil, false, err
	}
	request, err := json.Marshal(shipment)
	if err != nil {
		return nil, false, err
	}
	tx, err := w.db.Begin()
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback()

	var known string
	err = tx.QueryRow("SELECT request FROM shipments WHERE id = ?", shipment.Number).Scan(&known)
	switch {
	case err == nil && known != string(request):
		return nil, false, fmt.Errorf("%w: shipment %s was released with other pallets", errConflict, shipment.Number)
	case err == nil:
		jobs, err = readJobs(tx, "WHERE shipment = ?", shipment.Number)
		return jobs, false, err
	case !errors.Is(err, sql.ErrNoRows):
		return nil, false, err
	}

	if _, err := tx.Exec("INSERT INTO shipments (id, request) VALUES (?, ?)", shipment.Number, request); err != nil {
		return nil, false, err
	}
	for i, pallet := range shipment.Pallets {
		var serial int
		if err := tx.QueryRow("UPDATE serials SET next = next + 1 RETURNING next - 1").Scan(&serial); err != nil {
			return nil, false, err
		}
		sscc := createSSCC(serial)
		zpl, err := createLabel(w.layout, sscc, pallet)
		if err != nil {
			return nil, false, fmt.Errorf("%w: pallet %d: %w", errInvalid, i+1, err)
		}
		id := fmt.Sprintf("%s-%d", shipment.Number, i+1)
		if _, err := tx.Exec("INSERT INTO jobs (id, shipment, sscc, zpl) VALUES (?, ?, ?, ?)",
			id, shipment.Number, sscc, zpl); err != nil {
			return nil, false, err
		}
	}
	if jobs, err = readJobs(tx, "WHERE shipment = ?", shipment.Number); err != nil {
		return nil, false, err
	}
	return jobs, true, tx.Commit()
}

// Jobs returns all jobs in the order of printing.
func (w *Warehouse) Jobs() ([]Job, error) {
	return readJobs(w.db, "")
}

// first returns the oldest job with this status, or nil.
func (w *Warehouse) first(status string) (*Job, error) {
	jobs, err := readJobs(w.db, "WHERE status = ?", status)
	if err != nil || len(jobs) == 0 {
		return nil, err
	}
	return &jobs[0], nil
}

func readJobs(db interface {
	Query(query string, args ...any) (*sql.Rows, error)
}, where string, args ...any) ([]Job, error) {
	rows, err := db.Query("SELECT id, sscc, status, reason, attempts, zpl FROM jobs "+where+" ORDER BY number", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	jobs := []Job{}
	for rows.Next() {
		var job Job
		if err := rows.Scan(&job.ID, &job.SSCC, &job.Status, &job.Reason, &job.Attempts, &job.zpl); err != nil {
			return nil, err
		}
		jobs = append(jobs, job)
	}
	return jobs, rows.Err()
}

// move changes the status of a job, unless something else has changed it meanwhile.
func (w *Warehouse) move(job *Job, status, reason string) error {
	attempts := job.Attempts
	if status == "sending" {
		attempts++
	}
	result, err := w.db.Exec("UPDATE jobs SET status = ?, reason = ?, attempts = ? WHERE id = ? AND status = ?",
		status, reason, attempts, job.ID, job.Status)
	if err != nil {
		return err
	}
	if changed, err := result.RowsAffected(); err != nil {
		return err
	} else if changed == 0 {
		return fmt.Errorf("%w: job %s is not %s", errConflict, job.ID, job.Status)
	}
	job.Status, job.Reason, job.Attempts = status, reason, attempts
	return nil
}

// Resolve is for a person who has looked for the label of an uncertain job: it is there, or must be printed again.
func (w *Warehouse) Resolve(id string, isPrinted bool) error {
	job := &Job{ID: id, Status: "uncertain"}
	err := w.db.QueryRow("SELECT attempts FROM jobs WHERE id = ?", id).Scan(&job.Attempts)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: there is no job %s", errInvalid, id)
	} else if err != nil {
		return err
	}
	if isPrinted {
		return w.move(job, "printed", "found by a person")
	}
	return w.move(job, "new", "not found by a person")
}
