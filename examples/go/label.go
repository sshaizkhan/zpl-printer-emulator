package main

import (
	"fmt"
	"regexp"
	"strings"
	"time"
)

const (
	sender        = "Nordsee Foods GmbH, Bremen"
	companyPrefix = "4012345"
	layoutFile    = "../java/labels/pallet-label.zpl"
)

var (
	placeholder = regexp.MustCompile(`\{\{(\w+)}}`)
	// ^ and ~ start a command, and _ starts a character code after ^FH
	escaper = strings.NewReplacer("_", "_5F", "^", "_5E", "~", "_7E")
)

// Pallet holds cases of a single product.
type Pallet struct {
	GTIN       string `json:"gtin"`
	Product    string `json:"product"`
	Batch      string `json:"batch"`
	BestBefore string `json:"bestBefore"` // such as 2028-05-31
	Cases      int    `json:"cases"`
}

// checkDigit is the last digit of a GTIN or an SSCC. From the right, the digits count 3, 1, 3, 1, ...
func checkDigit(digits string) string {
	sum := 0
	for i := range digits {
		digit := int(digits[len(digits)-1-i] - '0')
		if i%2 == 0 {
			digit *= 3
		}
		sum += digit
	}
	return fmt.Sprint((10 - sum%10) % 10)
}

// createSSCC returns the code of one pallet: 17 digits and a check digit.
func createSSCC(serial int) string {
	digits := fmt.Sprintf("3%s%0*d", companyPrefix, 16-len(companyPrefix), serial)
	return digits + checkDigit(digits)
}

// createLabel fills in the layout of the Java example.
func createLabel(layout, sscc string, pallet Pallet) (string, error) {
	bestBefore, err := time.Parse(time.DateOnly, pallet.BestBefore)
	if err != nil {
		return "", fmt.Errorf("%q is not a date such as 2028-05-31", pallet.BestBefore)
	}
	cases := fmt.Sprint(pallet.Cases)
	casesCode := cases
	if len(cases)%2 == 1 {
		casesCode = "0" + cases // pairs of digits make a shorter barcode
	}
	values := map[string]string{
		"sender":         sender,
		"product":        pallet.Product,
		"sscc":           sscc,
		"gtin":           pallet.GTIN,
		"batch":          pallet.Batch,
		"bestBefore":     pallet.BestBefore,
		"bestBeforeCode": bestBefore.Format("060102"),
		"cases":          cases,
		"casesCode":      casesCode,
	}
	var missing string
	label := placeholder.ReplaceAllStringFunc(layout, func(match string) string {
		name := match[2 : len(match)-2]
		value, ok := values[name]
		if !ok {
			missing = name
		}
		return escaper.Replace(value)
	})
	if missing != "" {
		return "", fmt.Errorf("the layout needs %s", missing)
	}
	return label, nil
}
