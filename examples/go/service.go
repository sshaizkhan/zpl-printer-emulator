package main

import "fmt"

// Service prints the jobs of the warehouse, one after the other. Only one may run for a printer.
type Service struct {
	warehouse *Warehouse
	printer   Printer
}

// startService takes over what an earlier one has left. If that stopped while it sent a label, nobody knows
// whether the printer has it.
func startService(warehouse *Warehouse, printer Printer) (*Service, error) {
	for {
		job, err := warehouse.first("sending")
		if err != nil {
			return nil, err
		}
		if job == nil {
			return &Service{warehouse, printer}, nil
		}
		if err := warehouse.move(job, "uncertain", "the service stopped while it sent the label"); err != nil {
			return nil, err
		}
	}
}

// Work does the next step, and returns the job that it was for, or nil if there is nothing to do.
// The printer gets a label only when the one before it is printed, so a fault affects one label at most.
func (s *Service) Work() (*Job, error) {
	job, err := s.warehouse.first("accepted")
	if err != nil {
		return nil, err
	}
	if job != nil {
		return job, s.follow(job)
	}
	if job, err = s.warehouse.first("new"); err != nil || job == nil {
		return nil, err
	}
	return job, s.print(job)
}

func (s *Service) print(job *Job) error {
	connection, _, err := s.printer.Open()
	if err != nil {
		// Nothing of the label was sent, so it is safe to try again
		return s.warehouse.move(job, "new", fmt.Sprintf("not sent: %v", err))
	}
	defer connection.Close()

	// Saved before the first byte leaves, so that also a crash cannot print it twice
	if err := s.warehouse.move(job, "sending", ""); err != nil {
		return err
	}
	status, err := connection.Print(job.zpl)
	if err != nil {
		return s.warehouse.move(job, "uncertain", fmt.Sprintf("no reply after the label was sent: %v", err))
	}
	return s.update(job, status)
}

// follow asks what has become of a label that the printer has.
func (s *Service) follow(job *Job) error {
	connection, status, err := s.printer.Open()
	if err != nil {
		// A printer that is switched off forgets the labels that it has not printed
		return s.warehouse.move(job, "uncertain", fmt.Sprintf("no reply while the printer had the label: %v", err))
	}
	defer connection.Close()
	return s.update(job, status)
}

func (s *Service) update(job *Job, status Status) error {
	if status.Waiting > 0 {
		return s.warehouse.move(job, "accepted", status.Problem)
	}
	return s.warehouse.move(job, "printed", "")
}
