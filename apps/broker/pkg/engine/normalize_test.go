package engine

import (
	"math"
	"testing"
)

func TestNormalizeCost(t *testing.T) {
	tests := []struct {
		name            string
		value, min, max float64
		want            float64
	}{
		{"cheapest scores 1", 10, 10, 50, 1},
		{"priciest scores 0", 50, 10, 50, 0},
		{"midpoint scores 0.5", 30, 10, 50, 0.5},
		{"single candidate does not divide by zero", 42, 42, 42, 1},
		{"all tied does not divide by zero", 7, 7, 7, 1},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := normalizeCost(tt.value, tt.min, tt.max)
			if math.IsNaN(got) || math.IsInf(got, 0) {
				t.Fatalf("expected a finite score, got %v", got)
			}
			if math.Abs(got-tt.want) > 1e-9 {
				t.Errorf("expected %v, got %v", tt.want, got)
			}
		})
	}
}

func TestNormalizeBenefit(t *testing.T) {
	tests := []struct {
		name            string
		value, min, max float64
		want            float64
	}{
		{"highest scores 1", 50, 10, 50, 1},
		{"lowest scores 0", 10, 10, 50, 0},
		{"midpoint scores 0.5", 30, 10, 50, 0.5},
		{"single candidate does not divide by zero", 42, 42, 42, 1},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := normalizeBenefit(tt.value, tt.min, tt.max)
			if math.IsNaN(got) || math.IsInf(got, 0) {
				t.Fatalf("expected a finite score, got %v", got)
			}
			if math.Abs(got-tt.want) > 1e-9 {
				t.Errorf("expected %v, got %v", tt.want, got)
			}
		})
	}
}
