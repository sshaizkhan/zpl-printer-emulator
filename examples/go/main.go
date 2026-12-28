// Releases shipments of an ERP, gives each pallet an SSCC, and prints its label.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"time"
)

const pause = 500 * time.Millisecond // before the printer is asked again

func main() {
	listen := flag.String("listen", "127.0.0.1:3000", "address of the HTTP service")
	printer := flag.String("printer", "127.0.0.1:9100", "address of the printer")
	file := flag.String("db", "warehouse.db", "file of the database")
	flag.Parse()

	layout, err := os.ReadFile(layoutFile)
	if err != nil {
		log.Fatal(err)
	}
	warehouse, err := openWarehouse(*file, string(layout))
	if err != nil {
		log.Fatal(err)
	}
	service, err := startService(warehouse, Printer{*printer, 5 * time.Second})
	if err != nil {
		log.Fatal(err)
	}
	go run(service)
	log.Printf("The warehouse takes shipments on http://%s/shipments", *listen)
	log.Fatal(http.ListenAndServe(*listen, warehouse.handler()))
}

func run(service *Service) {
	var last Job
	for {
		job, err := service.Work()
		if err != nil {
			log.Print(err)
		}
		if job != nil && *job != last {
			log.Printf("%s %s: %s %s", job.ID, job.SSCC, job.Status, job.Reason)
			last = *job
		}
		if err != nil || job == nil || job.Status != "printed" {
			time.Sleep(pause)
		}
	}
}

func (w *Warehouse) handler() http.Handler {
	mux := http.NewServeMux()
	// From the ERP. The answer is 201 for a new shipment, and 200 for one that was already released.
	mux.HandleFunc("POST /shipments", func(response http.ResponseWriter, request *http.Request) {
		var shipment Shipment
		decoder := json.NewDecoder(request.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&shipment); err != nil {
			answer(response, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		jobs, isNew, err := w.Release(shipment)
		if err != nil {
			fail(response, err)
			return
		}
		status := http.StatusOK
		if isNew {
			status = http.StatusCreated
		}
		answer(response, status, jobs)
	})
	mux.HandleFunc("GET /jobs", func(response http.ResponseWriter, request *http.Request) {
		jobs, err := w.Jobs()
		if err != nil {
			fail(response, err)
			return
		}
		answer(response, http.StatusOK, jobs)
	})
	resolve := func(isPrinted bool) http.HandlerFunc {
		return func(response http.ResponseWriter, request *http.Request) {
			if err := w.Resolve(request.PathValue("id"), isPrinted); err != nil {
				fail(response, err)
				return
			}
			response.WriteHeader(http.StatusNoContent)
		}
	}
	mux.HandleFunc("POST /jobs/{id}/printed", resolve(true))
	mux.HandleFunc("POST /jobs/{id}/reprint", resolve(false))
	return mux
}

func fail(response http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	if errors.Is(err, errInvalid) {
		status = http.StatusBadRequest
	} else if errors.Is(err, errConflict) {
		status = http.StatusConflict
	}
	answer(response, status, map[string]string{"error": err.Error()})
}

func answer(response http.ResponseWriter, status int, body any) {
	response.Header().Set("Content-Type", "application/json")
	response.WriteHeader(status)
	json.NewEncoder(response).Encode(body)
}
