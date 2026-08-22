package concurrency

import (
	"sort"
	"sync"
	"testing"
)

func TestSafeMapValues(t *testing.T) {
	m := NewSafeMap[string, int]()

	if got := m.Values(); len(got) != 0 {
		t.Fatalf("expected empty slice for empty map, got %v", got)
	}

	m.Set("a", 1)
	m.Set("b", 2)
	m.Set("c", 3)

	got := m.Values()
	sort.Ints(got)

	want := []int{1, 2, 3}
	if len(got) != len(want) {
		t.Fatalf("expected %d values, got %d", len(want), len(got))
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("index %d: expected %d, got %d", i, want[i], got[i])
		}
	}
}

func TestSafeMapValuesIsConcurrencySafe(t *testing.T) {
	m := NewSafeMap[int, int]()

	var wg sync.WaitGroup
	for i := range 100 {
		wg.Add(2)
		go func() { defer wg.Done(); m.Set(i, i) }()
		go func() { defer wg.Done(); _ = m.Values() }()
	}
	wg.Wait()

	if len(m.Values()) != 100 {
		t.Errorf("expected 100 values after concurrent writes, got %d", len(m.Values()))
	}
}
